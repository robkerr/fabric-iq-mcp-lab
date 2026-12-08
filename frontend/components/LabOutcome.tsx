"use client";

import { useState } from "react";
import Markdown from "react-markdown";
import {
  containsDax,
  pretty,
  rawRequest,
  valueMatches,
  type Args,
  type CallResult,
  type ModelTable,
  type Scope,
} from "@/lib/lab";
import type { Table, Turn } from "@/lib/types";
import { ResultView } from "./ResultView";
import { duration } from "./TracePanel";

type Props = { turn: Turn; tool?: string; tables: ModelTable[]; onCheckData: (dax: string) => void };

/** What the last run in a tab returned. `tool` is not set for the Ask tab. */
export function LabOutcome({ turn, tool, tables, onCheckData }: Props) {
  const result = tool ? (turn.result as CallResult | undefined) : undefined;
  const failed = !!turn.error || !!result?.isError;
  const total = Math.max(0, ...turn.spans.map((s) => s.start + (s.ms ?? 0)));
  const found = tool === "ValueSearch" && result && !result.isError ? valueMatches(result.text) : null;
  const missing = found?.filter((f) => !f.matches.length).map((f) => f.term) ?? [];
  // Read the scope from the call that ran, not from the form, which may have changed since.
  const sent = turn.spans.find((s) => s.kind === "mcp" && s.name === "ValueSearch")?.attrs.arguments as Args | undefined;
  const check = missing.length ? containsDax(tables, (sent?.scope as Scope[] | undefined)?.[0], missing) : null;
  const request = tool ? rawRequest(turn.spans) : null;

  return (
    <>
      <p className="lab-status">
        <b className={failed ? "bad" : undefined}>{failed ? "Failed" : "Succeeded"}</b> in {duration(total)}
      </p>
      {turn.error && <p className="notice">{turn.error}</p>}
      {turn.tables.map((table, i) => (
        <ResultView key={i} table={table} />
      ))}
      {turn.answer && (
        <div className="answer">
          <Markdown>{turn.answer}</Markdown>
        </div>
      )}
      {found && (
        <Grid
          columns={["Search term", "Table", "Column", "Value", "Score"]}
          rows={found.flatMap(({ term, matches }) =>
            matches.length
              ? matches.map((m) => [term, m.Table, m.Column, m.Value, m.Score])
              : [[term, "No match", "", "", ""]],
          )}
        />
      )}
      {missing.length > 0 && (
        <p className="notice">
          ValueSearch reads an index, not the live data, so “no match” doesn’t prove the value is missing.{" "}
          {check ? (
            <button onClick={() => onCheckData(check)}>Check the data with DAX</button>
          ) : (
            "Choose a table with text columns and search again to get a DAX query that checks the data."
          )}
        </p>
      )}
      {result?.tables.map((table, i) => (
        <Grid key={i} columns={table.columns} rows={table.rows} />
      ))}
      {request && (
        <details open>
          <summary>Raw MCP request</summary>
          <p className="lab-about">
            An MCP tool call is a JSON-RPC message sent by HTTP POST. The client connects first; the trace shows those
            messages too. <CopyButton text={request} />
          </p>
          <pre className="raw">{request}</pre>
        </details>
      )}
      {result && (
        <details open={!found && !result.tables.length}>
          <summary>Raw result ({result.text.length.toLocaleString("en-US")} characters)</summary>
          <pre className="raw">{pretty(result.text) || "(empty)"}</pre>
        </details>
      )}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [label, setLabel] = useState("Copy");
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setLabel("Copied"),
          () => setLabel("Couldn’t copy"),
        )
      }
    >
      {label}
    </button>
  );
}

/** Shows values exactly as returned, unlike ResultView, which sorts and charts them. */
function Grid({ columns, rows }: Table) {
  return (
    <div className="card">
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i}>{cell === null ? "(blank)" : String(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
