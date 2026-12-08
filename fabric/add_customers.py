"""Adds dim_customer (100 synthetic customers) and gives every fact_sales row a customer.

Only customer_key is added to fact_sales, so every existing total stays the same.
Repeatable: the same seed always produces the same data. Dry run unless --write is passed.

    docker run --rm -e ONELAKE_TOKEN -v ./fabric:/f python:3.13-slim \
        sh -c "pip install -q deltalake==1.6.6 pyarrow numpy && python /f/add_customers.py [--write]"

ONELAKE_TOKEN: az account get-access-token --resource https://storage.azure.com --query accessToken -o tsv
"""

import os
import sys

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
from deltalake import DeltaTable, write_deltalake

TABLES = (
    "abfss://2b93fe54-33b7-4b04-ae76-6c908ab9ed92@onelake.dfs.fabric.microsoft.com"
    "/8dae9a69-c960-4764-86a0-8705fc870e7f/Tables/dbo"
)
OPTIONS = {"bearer_token": os.environ["ONELAKE_TOKEN"], "use_fabric_endpoint": "true"}
SEED = 20261206

# Microsoft's fictitious company names, stored the way an ERP system would. Roughly biggest first.
KNOWN = {
    "West": ["CONTOSO LTD", "ADVENTURE WORKS CYCLES INC", "ALPINE SKI HOUSE LLC", "COHO WINERY INC",
             "TREY RESEARCH INC", "RELECLOUD INC", "SOUTHRIDGE VIDEO LLC", "LITWARE INC"],
    "East": ["FABRIKAM INC", "WOODGROVE BANK NA", "MARGIES TRAVEL LLC", "LUCERNE PUBLISHING CO",
             "FOURTH COFFEE CORP", "BELLOWS COLLEGE", "PROSEWARE INC", "CONSOLIDATED MESSENGER CORP"],
    "Central": ["WIDE WORLD IMPORTERS INC", "VANARSDEL LTD", "TAILSPIN TOYS INC", "CITY POWER & LIGHT CO",
                "HUMONGOUS INSURANCE CO", "FIRST UP CONSULTANTS LLC", "LAMNA HEALTHCARE CO", "NOD PUBLISHERS INC"],
    "South": ["WINGTIP TOYS LLC", "BLUE YONDER AIRLINES INC", "BEST FOR YOU ORGANICS CO", "MUNSONS PICKLES & PRESERVES",
              "GRAPHIC DESIGN INSTITUTE", "SCHOOL OF FINE ART", "THE PHONE COMPANY INC", "LIBERTYS DELIGHTFUL BAKERY"],
}
# 17 invented outdoor businesses per region complete the 100.
PLACES = {
    "West": "CEDAR HOLLOW,GRANITE PASS,SILVER FIR,REDWOOD BEND,OBSIDIAN RIDGE,TIDEWATCH,SAGE CANYON,HIGH CASCADE,"
            "JUNIPER FLAT,MISTY FJORD,GOLDEN POPPY,LAVA BUTTE,SEQUOIA GATE,COPPER MESA,OTTER COVE,WINDGAP,THUNDER BASIN",
    "East": "HARBOR PINE,STONE WALL,MAPLE NOTCH,COVERED BRIDGE,LOON LAKE,GRANITE QUARRY,CRANBERRY BOG,LIGHTHOUSE POINT,"
            "HUDSON BLUFF,BIRCH HILL,OLD MILL RUN,FOXGLOVE,TIDAL MARSH,IRON KETTLE,WHITE BIRCH,SALT POND,BEACON RIDGE",
    "Central": "PRAIRIE WIND,NORTH SHORE,TALLGRASS,WALLEYE BAY,BLUESTEM,RIVER BEND,LIMESTONE CREEK,WHEATLAND,TIMBER WOLF,"
               "BADGER HOLLOW,DRIFTLESS,SANDHILL CRANE,GREAT ELM,IRON RANGE,SUNFLOWER,OXBOW LAKE,COTTONWOOD",
    "South": "MAGNOLIA BEND,CYPRESS KNEE,PECAN GROVE,BAYOU BLUE,LONE MESQUITE,SMOKY GAP,PALMETTO,DOGWOOD TRAIL,GULF BREEZE,"
             "HICKORY HOLLOW,SPANISH MOSS,LIVE OAK,RED CLAY,BLUEBONNET,HERON CREEK,SWEETGUM,CUMBERLAND FORK",
}
KINDS = [  # suffix, segment
    ("OUTFITTERS LLC", "Independent Retailer"),
    ("SPORTING GOODS INC", "Regional Chain"),
    ("LODGE & RESORT LLC", "Lodge & Resort"),
    ("GUIDE SERVICE LLC", "Guide & Outfitter"),
    ("TRADING CO", "Independent Retailer"),
]
CITIES = {
    "West": ["Seattle, WA", "Portland, OR", "San Francisco, CA", "San Diego, CA", "Denver, CO", "Boise, ID", "Reno, NV", "Salt Lake City, UT"],
    "East": ["Boston, MA", "New York, NY", "Philadelphia, PA", "Burlington, VT", "Portland, ME", "Hartford, CT", "Albany, NY", "Manchester, NH"],
    "Central": ["Chicago, IL", "Minneapolis, MN", "Milwaukee, WI", "Kansas City, MO", "Omaha, NE", "Detroit, MI", "Columbus, OH", "Des Moines, IA"],
    "South": ["Atlanta, GA", "Austin, TX", "Nashville, TN", "Charlotte, NC", "Tampa, FL", "New Orleans, LA", "Birmingham, AL", "Dallas, TX"],
}

rng = np.random.default_rng(SEED)
table = lambda name: DeltaTable(f"{TABLES}/{name}", storage_options=OPTIONS)
sales = table("fact_sales").to_pyarrow_table()
regions = {r["sales_region"]: r["region_key"] for r in table("dim_region").to_pyarrow_table().to_pylist()}
if "customer_key" in sales.column_names:
    sales = sales.drop_columns(["customer_key"])

# ---- 100 customers ----
customers = []
for region in ("West", "East", "Central", "South"):
    names = [(name, "Corporate Account") for name in KNOWN[region]]
    names += [(f"{place} {KINDS[i % 5][0]}", KINDS[i % 5][1]) for i, place in enumerate(PLACES[region].split(","))]
    for i, (name, segment) in enumerate(names):
        city, state = CITIES[region][i % 8].split(", ")
        customers.append({
            "customer_key": len(customers) + 1, "customer_name": name, "customer_segment": segment,
            "customer_city": city, "customer_state": state, "region_key": regions[region],
        })
assert len(customers) == 100 == len({c["customer_name"] for c in customers})
dim = pa.Table.from_pylist(customers)

# ---- One customer per sales row, from the row's own region ----
region_of = sales["region_key"].to_numpy()
product_of = sales["product_key"].to_numpy()
days = sales["sales_date"].to_numpy().astype("datetime64[D]").astype(int)
years = (days - days.min()) / 365.25
customer_of = np.zeros(sales.num_rows, dtype="int64")
for key in regions.values():
    group = np.array([c["customer_key"] for c in customers if c["region_key"] == key])
    size = 1 / (np.arange(len(group)) + 3) ** 0.8  # a few big customers and a long tail
    growth = rng.normal(0, 0.25, len(group))  # some customers grow, some shrink
    taste = rng.lognormal(0, 0.35, (len(group), product_of.max() + 1))  # product preferences
    rows = np.flatnonzero(region_of == key)
    weight = size[:, None] * np.exp(growth[:, None] * years[rows]) * taste[:, product_of[rows]]
    cumulative = np.cumsum(weight / weight.sum(axis=0), axis=0)
    pick = (rng.random(len(rows)) > cumulative).sum(axis=0).clip(max=len(group) - 1)
    customer_of[rows] = group[pick]
updated = sales.append_column("customer_key", pa.array(customer_of))

# ---- Checks ----
assert updated.drop_columns(["customer_key"]).equals(sales)
assert len(np.unique(customer_of)) == 100
by_customer = updated.group_by("customer_key").aggregate([("net_sales", "sum"), ("net_sales", "count")])
ranked = by_customer.join(dim, "customer_key").sort_by([("net_sales_sum", "descending")]).to_pylist()
for c in ranked[:6] + ranked[-3:]:
    print(f"{c['customer_name']:32} {c['customer_city']:14} {c['net_sales_count']:6,} rows  ${c['net_sales_sum']:>14,.2f}")
print(f"{updated.num_rows:,} rows, net sales ${pc.sum(updated['net_sales']).as_py():,.2f}, {len(ranked)} customers")
print(updated.schema)

if "--write" in sys.argv:
    write_deltalake(f"{TABLES}/dim_customer", dim, mode="overwrite", storage_options=OPTIONS)
    write_deltalake(f"{TABLES}/fact_sales", updated, mode="overwrite", schema_mode="overwrite", storage_options=OPTIONS)
    stored = table("fact_sales")
    assert pc.sum(stored.to_pyarrow_table()["net_sales"]).as_py() == pc.sum(sales["net_sales"]).as_py()
    print("Written. fact_sales is now version", stored.version(), stored.schema().to_json()[:900])
    print("protocol", stored.protocol())
else:
    print("Dry run: nothing was written.")
