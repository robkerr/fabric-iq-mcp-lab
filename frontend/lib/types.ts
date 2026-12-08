export type Table = { columns: string[]; rows: (string | number | null)[][] };

export type SpanKind = "api" | "auth" | "agent" | "llm" | "mcp" | "http" | "rest";

export type Span = {
  id: string;
  parent: string | null;
  kind: SpanKind;
  name: string;
  start: number;
  ms?: number;
  status: "running" | "ok" | "error";
  attrs: Record<string, unknown>;
};

export type Turn = {
  id: number;
  question: string;
  answer: string;
  tables: Table[];
  source?: string;
  /** What an MCP Lab request returned. */
  result?: unknown;
  error?: string;
  running: boolean;
  startedAt: number;
  spans: Span[];
};

export type ServerEvent =
  | { type: "span.start"; at: number; id: string; parent: string | null; kind: SpanKind; name: string; attrs: Record<string, unknown> }
  | { type: "span.end"; at: number; id: string; status: "ok" | "error"; ms: number; attrs: Record<string, unknown> }
  | { type: "text"; delta: string }
  | { type: "data"; source: string; tables: Table[] }
  | { type: "result"; value: unknown }
  | { type: "error"; message: string }
  | { type: "done" };
