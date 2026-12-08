/** Types and pure helpers for the MCP Lab. */

import type { Span, Table } from "./types";

export type Workspace = { id: string; name: string };
export type Item = { id: string; name: string; type: string; workspace: string };
export type Catalog = { workspaces: Workspace[]; items: Item[] | null; defaultWorkspace: string; defaultModel: string };
export type ModelTable = { Name: string; Columns: { Name: string; Type: string }[] | null };
export type Args = Record<string, unknown>;
export type JsonSchema = {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
};
export type Tool = { name: string; description: string; inputSchema: JsonSchema };
export type CallResult = { isError: boolean; text: string; tables: Table[] };
export type Scope = { tableName?: string; columnNames?: string[] };
export type Match = { Table: string; Column: string; Value: string; Score: number };

/** A compact outline, because the server cuts the full schema of a big model down to an overview. */
export const OUTLINE_QUERY = "schema.Tables[].{Name: Name, Columns: Columns[].{Name: Name, Type: Type}}";

/** Query results arrive as a "--- Query 1: … ---" line followed by JSON. */
export function parseOutline(text: string): ModelTable[] {
  try {
    const tables = JSON.parse(text.replace(/^\s*---.*---\s*\n/, ""));
    return Array.isArray(tables) ? tables.filter((t) => typeof t?.Name === "string") : [];
  } catch {
    return [];
  }
}

export function parseArgs(text: string): Args | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export const isType = (schema: JsonSchema | undefined, type: string): boolean =>
  !!schema &&
  ([schema.type].flat().includes(type) || (schema.anyOf?.some((option) => isType(option, type)) ?? false));

export const itemsOf = (schema: JsonSchema): JsonSchema | undefined =>
  schema.items ?? schema.anyOf?.find((option) => option.items)?.items;

const tableRef = (name: string) => `'${name.replaceAll("'", "''")}'`;

export const sampleDax = (table: string) => `EVALUATE TOPN(10, ${tableRef(table)})`;

/** Looks for the terms in the data itself, to tell a missing value from a missing index entry. */
export function containsDax(tables: ModelTable[], scope: Scope | undefined, terms: string[]): string | null {
  const table = tables.find((t) => t.Name === scope?.tableName);
  const columns = (table?.Columns ?? []).filter(
    (c) => c.Type === "Text" && (!scope?.columnNames?.length || scope.columnNames.includes(c.Name)),
  );
  if (!table || !columns.length || !terms.length) return null;
  const tests = columns.flatMap((c) =>
    terms.map(
      (term) =>
        `CONTAINSSTRING(${tableRef(table.Name)}[${c.Name.replaceAll("]", "]]")}], "${term.replaceAll('"', '""')}")`,
    ),
  );
  return `EVALUATE\nTOPN(20,\n  FILTER(${tableRef(table.Name)},\n    ${tests.join("\n    || ")}\n  )\n)`;
}

/** What ValueSearch found for each term, or null when the result isn't in the expected shape. */
export function valueMatches(text: string): { term: string; matches: Match[] }[] | null {
  const results = parseArgs(text)?.Results;
  if (!results || typeof results !== "object") return null;
  return Object.entries(results).map(([term, matches]) => ({ term, matches: Array.isArray(matches) ? matches : [] }));
}

/** The HTTP request that carried a tool call, as the backend sent it but with the token left out. */
export function rawRequest(spans: Span[]): string | null {
  const sent = spans.find((s) => s.kind === "http" && s.name === "tools/call")?.attrs;
  if (!sent) return null;
  const headers = Object.entries((sent.request_headers as Record<string, string> | undefined) ?? {})
    // The body is indented below, so its original length would be wrong.
    .filter(([name]) => name !== "content-length")
    .map(([name, value]) => `${name}: ${value}`);
  const body = JSON.stringify(sent.body, null, 2);
  return [sent.request, "authorization: Bearer <access token>", ...headers, "", body].join("\n");
}

const LEARN = "https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp#available-tools";
const SKILL = "https://github.com/microsoft/skills-for-fabric/blob/main/skills/fabriciq/SKILL.md";

/** The section of Microsoft's Fabric IQ skill that says most about each tool. Learn has one line per tool. */
const GUIDE: Record<string, string> = {
  DiscoverArtifacts: "available-tools",
  ResolveFabricItem: "available-tools",
  GetReportMetadata: "for-getreportmetadata",
  GetSemanticModelSchema: "for-getsemanticmodelschema",
  ValueSearch: "value-lookup",
  ExecuteQuery: "dax-rules",
};

export const toolDocs = (tool: string): { label: string; url: string }[] => [
  ...(GUIDE[tool] ? [{ label: `How to use ${tool}`, url: `${SKILL}#${GUIDE[tool]}` }] : []),
  { label: "Microsoft Learn", url: LEARN },
];

export function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
