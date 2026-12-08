"use client";

import { useState } from "react";
import type { Table } from "@/lib/types";

type Cell = string | number | null;
type Point = { label: string; value: number; text: string };

/** Fabric returns formatted text such as "$1,204.50", "(3.10%)" or "0.04 pp". */
function parse(cell: Cell): number | null {
  if (typeof cell === "number") return cell;
  const match = cell?.trim().match(/^(\()?(-)?\$?(-)?([\d,]+(?:\.\d+)?)\s*(?:%|pp)?\)?$/);
  if (!match) return null;
  const value = Number(match[4].replaceAll(",", ""));
  return match[1] || match[2] || match[3] ? -value : value;
}

const blank = (cell: Cell) => cell === null || cell === "";
const show = (cell: Cell) => (blank(cell) ? "–" : typeof cell === "number" ? cell.toLocaleString("en-US") : cell);

/** "Region Sales Region" becomes "Sales Region": Fabric prefixes some columns with their table name. */
const title = (name: string) => name.replace(/^(Region|Product|Channel|Customer|Date) (?=(Sales|Product|Customer|Calendar) )/, "");

const isTime = (name: string) => /\b(year|quarter|month|date)$/i.test(name) && !/\b(prior|last) /i.test(name);

function timeKey(cell: Cell): number {
  const text = String(cell);
  const quarter = text.match(/^(\d{4}) Q(\d)$/);
  if (quarter) return Number(quarter[1]) * 10 + Number(quarter[2]);
  if (/^\d{4}$/.test(text)) return Number(text);
  return Date.parse(/^[A-Za-z]+ \d{4}$/.test(text) ? `1 ${text}` : text);
}

export function ResultView({ table }: { table: Table }) {
  const names = table.columns.map(title);
  const measures = names
    .map((_, i) => i)
    .filter((i) => !isTime(names[i]) && table.rows.every((row) => blank(row[i]) || parse(row[i]) !== null));
  const labels = names.map((_, i) => i).filter((i) => !measures.includes(i));
  const time = labels.length === 1 && isTime(names[labels[0]]);
  // Month names come back in no particular order, so sort time here.
  const rows = time ? [...table.rows].sort((a, b) => timeKey(a[labels[0]]) - timeKey(b[labels[0]])) : table.rows;

  if (rows.length === 1 && measures.length > 0) {
    const scope = labels.map((i) => String(rows[0][i])).join(", ");
    return (
      <div className="card tiles">
        {measures.map((m) => (
          <div key={m}>
            <span>{scope ? `${names[m]}, ${scope}` : names[m]}</span>
            <strong>{show(rows[0][m])}</strong>
          </div>
        ))}
      </div>
    );
  }

  const align = (i: number) => (measures.includes(i) ? "num" : undefined);
  const grid = (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {names.map((name, i) => (
              <th key={i} className={align(i)}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => (
                <td key={i} className={align(i)}>
                  {measures.includes(i) ? show(cell) : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const chartable = labels.length === 1 && measures.length > 0 && rows.length > 1 && rows.length <= 40;
  if (!chartable) return <div className="card">{grid}</div>;

  return (
    <div className="card">
      {measures.map((m) => {
        const points = rows.flatMap((row): Point[] => {
          const value = parse(row[m]);
          return value === null ? [] : [{ label: String(row[labels[0]]), value, text: String(show(row[m])) }];
        });
        if (points.length === 0) return null;
        return (
          <figure key={m}>
            <figcaption>{names[m]}</figcaption>
            {time && points.length > 2 ? <Line points={points} /> : <Bars points={points} sort={!time} />}
          </figure>
        );
      })}
      <details>
        <summary>View table</summary>
        {grid}
      </details>
    </div>
  );
}

function Bars({ points, sort }: { points: Point[]; sort: boolean }) {
  const ordered = sort ? [...points].sort((a, b) => b.value - a.value) : points;
  const min = Math.min(0, ...points.map((p) => p.value));
  const span = Math.max(0, ...points.map((p) => p.value)) - min || 1;
  return (
    <div className="bars">
      {ordered.map((p) => (
        <div key={p.label} title={`${p.label}: ${p.text}`}>
          <span>{p.label}</span>
          <div className="track">
            <i
              className={p.value < 0 ? "negative" : undefined}
              style={{
                left: `${((Math.min(p.value, 0) - min) / span) * 100}%`,
                width: `${(Math.abs(p.value) / span) * 100}%`,
              }}
            />
          </div>
          <b>{p.text}</b>
        </div>
      ))}
    </div>
  );
}

const W = 600;
const H = 140;
const PAD = { left: 52, right: 14, top: 10, bottom: 24 };

function niceMax(value: number) {
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 1.6, 2, 3, 4, 5, 6, 8].map((n) => n * unit).find((n) => n >= value) ?? 10 * unit;
}

function Line({ points }: { points: Point[] }) {
  const [hover, setHover] = useState<number | null>(null);
  // The axis includes zero, so a steady margin looks steady.
  const peak = Math.max(...points.map((p) => p.value));
  const low = Math.min(...points.map((p) => p.value));
  const max = peak > 0 ? niceMax(peak) : 0;
  const min = low < 0 ? -niceMax(-low) : 0;
  const ticks = [...new Set([min, min < 0 && max > 0 ? 0 : (min + max) / 2, max])];
  const plot = W - PAD.left - PAD.right;
  const x = (i: number) => PAD.left + (i / (points.length - 1)) * plot;
  const y = (v: number) => PAD.top + ((max - v) / (max - min || 1)) * (H - PAD.top - PAD.bottom);

  const sample = points[0].text;
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const tick = (v: number) =>
    `${v < 0 ? "-" : ""}${sample.includes("$") ? "$" : ""}${compact.format(Math.abs(v))}${sample.includes("%") ? "%" : ""}`;
  const oneYear = new Set(points.map((p) => p.label.match(/\d{4}/)?.[0])).size === 1;
  const short = (label: string) =>
    label.replace(/^([A-Z][a-z]{2})[a-z]* (\d\d)(\d\d)$/, (_, month, _century, year) => (oneYear ? month : `${month} ’${year}`));
  const step = Math.ceil(points.length / (oneYear ? 12 : 8));
  const active = hover === null ? undefined : points[hover];

  return (
    <div className="line" onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={points.map((p) => `${p.label}: ${p.text}`).join("; ")}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const at = (((event.clientX - box.left) / box.width) * W - PAD.left) / plot;
          setHover(Math.max(0, Math.min(points.length - 1, Math.round(at * (points.length - 1)))));
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="grid" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end">
              {tick(v)}
            </text>
          </g>
        ))}
        {points.map(
          (p, i) =>
            i % step === 0 && (
              <text key={p.label} x={x(i)} y={H - 6} textAnchor="middle">
                {short(p.label)}
              </text>
            ),
        )}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} />
        {hover !== null && active && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} className="cross" />
            <circle cx={x(hover)} cy={y(active.value)} r={5} />
          </>
        )}
      </svg>
      {hover !== null && active && (
        <div className="tip" style={{ left: `${Math.max(16, Math.min(84, (x(hover) / W) * 100))}%` }}>
          <strong>{active.text}</strong> {active.label}
        </div>
      )}
    </div>
  );
}
