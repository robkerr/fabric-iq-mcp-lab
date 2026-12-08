"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "@/lib/api";
import type { Span, SpanKind, Turn } from "@/lib/types";

const BADGE: Record<SpanKind, string> = {
  api: "API",
  auth: "Entra",
  agent: "Agent",
  llm: "LLM",
  mcp: "MCP",
  http: "HTTP",
  rest: "REST",
};

type Flow = { kind: SpanKind; label: string }[];

const FLOW: Flow = [
  { kind: "api", label: "FastAPI" },
  { kind: "agent", label: "Agents" },
  { kind: "llm", label: "LLM" },
  { kind: "mcp", label: "Fabric IQ MCP" },
];

export const LAB_FLOW: Flow = [
  { kind: "api", label: "FastAPI" },
  { kind: "rest", label: "Fabric REST" },
  { kind: "llm", label: "LLM" },
  { kind: "mcp", label: "Fabric IQ MCP" },
];

export const duration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

type Props = { turns: Turn[]; user: User | null | undefined; flow?: Flow; empty?: string };

export function TracePanel({
  turns,
  user,
  flow = FLOW,
  empty = "Ask a question to watch the API, agent, LLM and MCP calls happen here.",
}: Props) {
  const [view, setView] = useState<"trace" | "log">("trace");
  const [now, setNow] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const latest = turns.at(-1);
  const running = latest?.running ?? false;

  useEffect(() => {
    if (!running) return;
    follow.current = true;
    const timer = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(timer);
  }, [running, latest?.id]);

  // Keep the newest activity in view, unless the presenter has scrolled up to look at something.
  useEffect(() => {
    if (follow.current && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [latest?.spans, view]);

  return (
    <section className="trace">
      <header className="trace-head">
        <h1>Under the hood</h1>
        {user && (
          <span className="identity">
            Queries run as <b>{user.email}</b>
          </span>
        )}
        <div className="tabs">
          <button aria-pressed={view === "trace"} onClick={() => setView("trace")}>
            Trace
          </button>
          <button aria-pressed={view === "log"} onClick={() => setView("log")}>
            Log
          </button>
        </div>
      </header>

      <ol className="flow" aria-label="Components working right now">
        <li className={`k-browser ${running ? "on" : ""}`}>Next.js app</li>
        {flow.map(({ kind, label }) => {
          const on = latest?.spans.some((s) => s.kind === kind && s.status === "running");
          return (
            <li key={kind} className={`k-${kind} ${on ? "on" : ""}`}>
              {label}
            </li>
          );
        })}
      </ol>

      <div
        className="trace-body"
        ref={body}
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {turns.length === 0 && <p className="empty">{empty}</p>}
        {turns.map((turn) => {
          const lastEvent = Math.max(1, ...turn.spans.map((s) => s.start + (s.ms ?? 0)));
          const elapsed = turn.running ? Math.max(now - turn.startedAt, lastEvent) : lastEvent;
          return (
            <div key={turn.id} className="run">
              <h2>
                <span>{turn.question}</span>
                <time>{duration(elapsed)}</time>
              </h2>
              {view === "log" ? (
                <Log spans={turn.spans} />
              ) : (
                turn.spans
                  .filter((s) => !s.parent)
                  .map((s) => <SpanRow key={s.id} span={s} all={turn.spans} depth={0} elapsed={elapsed} />)
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

type RowProps = { span: Span; all: Span[]; depth: number; elapsed: number };

function SpanRow({ span, all, depth, elapsed }: RowProps) {
  const [open, setOpen] = useState(false);
  const ms = span.ms ?? Math.max(elapsed - span.start, 0);
  const note = summary(span);
  const { dax, ...attrs } = span.attrs;
  const indent = 10 + depth * 20;
  return (
    <div className={`span k-${span.kind} ${span.status}`}>
      <button className="row" aria-expanded={open} onClick={() => setOpen(!open)} style={{ paddingLeft: indent }}>
        <span className="badge">{BADGE[span.kind]}</span>
        <span className="name">
          {span.name}
          {note && <small>{note}</small>}
        </span>
        <span className="bar" aria-hidden>
          <i
            style={{
              left: `${Math.min((span.start / elapsed) * 100, 98)}%`,
              width: `${Math.min((ms / elapsed) * 100, 100)}%`,
            }}
          />
        </span>
        <time>{duration(ms)}</time>
      </button>
      {/* The query is the point of the demo, so it is always visible. */}
      {typeof dax === "string" && (
        <pre className="dax" style={{ marginLeft: indent + 20 }}>
          {formatDax(dax)}
        </pre>
      )}
      {open && (
        <dl style={{ marginLeft: indent + 20 }}>
          {Object.entries(attrs).map(([key, value]) => (
            <div key={key}>
              <dt>{key.replaceAll("_", " ")}</dt>
              <dd>{pretty(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {all
        .filter((s) => s.parent === span.id)
        .map((s) => (
          <SpanRow key={s.id} span={s} all={all} depth={depth + 1} elapsed={elapsed} />
        ))}
    </div>
  );
}

function Log({ spans }: { spans: Span[] }) {
  const lines = spans
    .flatMap((span) => [
      { at: span.start, span, end: false },
      ...(span.ms === undefined ? [] : [{ at: span.start + span.ms, span, end: true }]),
    ])
    .sort((a, b) => a.at - b.at);
  return (
    <div className="log">
      {lines.map(({ at, span, end }) => (
        <div key={`${span.id}-${end}`} className={`k-${span.kind} ${end ? span.status : ""}`}>
          <time>{(at / 1000).toFixed(3)}</time>
          <span className="badge">{BADGE[span.kind]}</span>
          <span>
            {!end ? "start" : span.status === "error" ? "failed" : "done"} {span.name}
            {end && <small>{summary(span)}</small>}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The one-line gist shown next to a span's name. */
function summary({ kind, attrs, status }: Span): string {
  if (status === "error") return String(attrs.error ?? "stopped");
  if (kind === "llm") return attrs.decision ? `→ ${attrs.decision}` : "thinking…";
  if (attrs.tool_error) return "→ the tool returned an error";
  if (attrs.rows) return `→ ${attrs.rows} ${attrs.rows === 1 ? "row" : "rows"}`;
  if (Array.isArray(attrs.tools)) return `→ ${attrs.tools.length} tools`;
  if (attrs.http_status) return `→ ${attrs.http_status}`;
  const terms = (attrs.arguments as { searchTerms?: string[] } | undefined)?.searchTerms;
  return terms ? `“${terms.join("”, “")}”${matches(attrs.result)}` : "";
}

/** For ValueSearch: what the user's words resolved to. */
function matches(result: unknown): string {
  if (typeof result !== "string") return "";
  const found = [...result.matchAll(/\\?"Value\\?":\s*\\?"([^"\\]+)/g)].map((m) => m[1]);
  return found.length ? ` → ${[...new Set(found)].slice(0, 3).join(", ")}` : " → no match";
}

function pretty(value: unknown): string {
  if (typeof value !== "string") return JSON.stringify(value, null, 2);
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === "object" ? JSON.stringify(parsed, null, 2) : value;
  } catch {
    return value;
  }
}

/** Puts each argument of the outermost function on its own line. */
function formatDax(dax: string): string {
  if (dax.includes("\n")) return dax;
  const indent = "\n    ";
  let depth = 0;
  let quote = "";
  let out = "";
  for (const ch of dax) {
    if (quote) {
      if (ch === quote) quote = "";
      out += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
    } else if (ch === "(" || ch === "{") {
      depth++;
      out += depth === 1 ? ch + indent : ch;
    } else if (ch === ")" || ch === "}") {
      depth--;
      out += depth === 0 ? "\n" + ch : ch;
    } else if (ch === "," && depth === 1) {
      // Keep "Label", [Measure] pairs together.
      out += out.endsWith('"') ? ch : ch + indent;
    } else if (ch !== " " || !out.endsWith(indent)) {
      out += ch;
    }
  }
  return out.replace(/^EVALUATE\s+/, "EVALUATE\n").replace(/\s+ORDER BY/, "\nORDER BY");
}
