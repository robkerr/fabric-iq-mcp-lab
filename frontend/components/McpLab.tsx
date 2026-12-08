"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "@/lib/api";
import {
  isType,
  TABLE_NAMES_QUERY,
  parseArgs,
  parseTableNames,
  readColumns,
  toolDocs,
  type Args,
  type CallResult,
  type Catalog,
  type Item,
  type ModelTable,
  type Tool,
} from "@/lib/lab";
import { useRuns } from "@/lib/useRuns";
import { ArgField, Field } from "./LabFields";
import { LabOutcome } from "./LabOutcome";
import { LAB_FLOW, TracePanel } from "./TracePanel";

const ASK = "Ask";

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** Starts each tool with its required arguments, so the JSON shows what needs filling in. */
function defaults(tool: Tool): Args {
  const { required = [], properties = {} } = tool.inputSchema;
  return Object.fromEntries(required.map((name) => [name, isType(properties[name], "array") ? [] : ""]));
}

type Props = { user: User; onOpenDesk: () => void; onSignOut: () => void };

export function McpLab({ user, onOpenDesk, onSignOut }: Props) {
  const { turns, run, stop, clear } = useRuns();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [tables, setTables] = useState<ModelTable[]>([]);
  const [tableError, setTableError] = useState<string | null>(null);
  const [columnError, setColumnError] = useState<{ table: string; message: string } | null>(null);
  const [columnsLoading, setColumnsLoading] = useState(false);
  const [workspace, setWorkspace] = useState("");
  const [model, setModel] = useState("");
  const [report, setReport] = useState("");
  const [tab, setTab] = useState(ASK);
  const [question, setQuestion] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({}); // each tool's arguments, as JSON text
  const [latest, setLatest] = useState<Record<string, number>>({}); // each tab's most recent turn
  const started = useRef(false);
  const schemaVersion = useRef(0);

  const busy = columnsLoading || turns.some((t) => t.running);
  const models = items.filter((i) => i.type === "SemanticModel");
  const reports = items.filter((i) => i.type === "Report");
  const tool = tools.find((t) => t.name === tab);
  const turn = turns.find((t) => t.id === latest[tab]);
  const draft = drafts[tab] ?? "{}";
  const args = parseArgs(draft);
  const notLoaded = !busy && (!catalog || !tools.length);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load();
  }, []);

  // One request at a time, so the trace reads from top to bottom.
  async function load() {
    const listed = (await run("List the MCP server's tools", "/api/lab/tools")).result as Tool[] | undefined;
    if (listed) {
      setTools(listed);
      setDrafts(Object.fromEntries(listed.map((t) => [t.name, json(defaults(t))])));
    }
    const found = (await run("List workspaces", "/api/lab/workspaces")).result as Catalog | undefined;
    if (!found) return;
    setCatalog(found);
    const start = found.workspaces.find((w) => w.name === found.defaultWorkspace);
    if (start) await pickWorkspace(start.id, found);
  }

  async function pickWorkspace(id: string, from = catalog) {
    setWorkspace(id);
    setItems([]);
    pickReport("");
    await pickModel("");
    if (!id || !from) return;
    let found = from.items?.filter((i) => i.workspace === id);
    if (!found) {
      const name = from.workspaces.find((w) => w.id === id)?.name ?? id;
      const listed = await run(`List models and reports in ${name}`, `/api/lab/workspaces/${id}/items`);
      found = (listed.result as Item[] | undefined) ?? [];
    }
    setItems(found);
    pickReport(found.find((i) => i.type === "Report")?.id ?? "");
    const candidates = found.filter((i) => i.type === "SemanticModel");
    const first = candidates.find((i) => i.name === from.defaultModel) ?? candidates[0];
    if (first) await pickModel(first.id, first.name);
  }

  async function pickModel(id: string, name = id) {
    const version = ++schemaVersion.current;
    setModel(id);
    setTables([]);
    setTableError(null);
    setColumnError(null);
    setColumnsLoading(false);
    patchAll((a) => {
      const next = { ...a };
      if ("artifactId" in a) next.artifactId = id;
      if ("fabricItemId" in a) next.fabricItemId = id;
      // Queries and table names written for another model would only fail here.
      if ("daxQueries" in a) next.daxQueries = [];
      delete next.scope;
      return next;
    });
    if (!id) return;
    try {
      const text = await querySchema(id, `Read the tables in ${name}`, TABLE_NAMES_QUERY);
      const found = parseTableNames(text);
      if (schemaVersion.current === version) setTables(found);
    } catch (error) {
      if (schemaVersion.current === version) {
        setTableError(error instanceof Error ? error.message : String(error));
      }
    }
  }

  async function querySchema(id: string, label: string, query: string): Promise<string> {
    const done = await run(label, "/api/lab/call", {
      tool: "GetSemanticModelSchema",
      arguments: { artifactId: id, queries: [query] },
    });
    const result = done.result as CallResult | undefined;
    if (done.error) throw new Error(done.error);
    if (!result || result.isError) throw new Error(result?.text || "Fabric did not return a schema response.");
    return result.text;
  }

  async function loadTableColumns(table: string) {
    setColumnError(null);
    if (columnsLoading || !model || !tables.some((t) => t.Name === table && t.Columns === null)) return;
    const version = schemaVersion.current;
    setColumnsLoading(true);
    try {
      const columns = await readColumns(table, (query) =>
        querySchema(model, `Read the columns in ${table}`, query),
      );
      if (schemaVersion.current === version) {
        setTables((all) => all.map((t) => (t.Name === table ? { ...t, Columns: columns } : t)));
      }
    } catch (error) {
      if (schemaVersion.current === version) {
        setColumnError({ table, message: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      if (schemaVersion.current === version) setColumnsLoading(false);
    }
  }

  function loadScopeColumns(value: unknown) {
    const scope: unknown = Array.isArray(value) ? value[0] : undefined;
    const table =
      scope && typeof scope === "object" && "tableName" in scope && typeof scope.tableName === "string"
        ? scope.tableName
        : "";
    void loadTableColumns(table);
  }

  function pickReport(id: string) {
    setReport(id);
    patchAll((a) => ("reportObjectId" in a ? { ...a, reportObjectId: id } : a));
  }

  /** Changes every tool's arguments, except any that aren't valid JSON right now. */
  function patchAll(change: (args: Args) => Args) {
    setDrafts((all) =>
      Object.fromEntries(
        Object.entries(all).map(([name, text]) => {
          const current = parseArgs(text);
          return [name, current ? json(change(current)) : text];
        }),
      ),
    );
  }

  const setArgs = (name: string, next: Args) => setDrafts((all) => ({ ...all, [name]: json(next) }));

  async function send(label: string, path: string, body: unknown) {
    const done = await run(label, path, body);
    setLatest((all) => ({ ...all, [tab]: done.id }));
  }

  function submit() {
    if (busy) return;
    if (tool && args) {
      const terms = Array.isArray(args.searchTerms) ? `: ${args.searchTerms.join(", ")}` : "";
      send(tool.name + terms, "/api/lab/call", { tool: tool.name, arguments: args });
    } else if (tab === ASK && model && question.trim()) {
      const name = models.find((m) => m.id === model)?.name ?? "";
      send(question.trim(), "/api/lab/ask", { artifact_id: model, model_name: name, question: question.trim() });
    }
  }

  return (
    <>
      <section className="desk">
        <header className="desk-head">
          <div>
            <strong>MCP Lab</strong>
            <span>Fabric IQ</span>
          </div>
          <div className="account">
            <span title={user.email}>{user.name}</span>
            <button onClick={onOpenDesk}>Chat App</button>
            {turns.length > 0 && !busy && <button onClick={clear}>Clear</button>}
            <button onClick={onSignOut}>Sign out</button>
          </div>
        </header>

        <div className="lab-pick">
          <Picker
            label="Workspace"
            value={workspace}
            options={catalog?.workspaces ?? []}
            disabled={busy}
            onPick={(id) => pickWorkspace(id)}
          />
          <Picker label="Semantic model" value={model} options={models} disabled={busy} onPick={pickModel} />
          <Picker label="Report" value={report} options={reports} disabled={busy} onPick={pickReport} />
        </div>

        <nav className="lab-tabs" aria-label="MCP tools">
          {[ASK, ...tools.map((t) => t.name)].map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </nav>

        <div className="lab-body">
          {notLoaded && turns.length > 0 && (
            <p className="notice">
              Couldn’t load everything from Fabric. {turns.findLast((t) => t.error)?.error}{" "}
              <button onClick={load}>Try again</button>
            </p>
          )}
          {catalog?.items && (
            <p className="notice">
              Fabric’s REST API refused to list workspaces, so these come from DiscoverArtifacts, which returns at most
              50 items. For the full list, grant the Entra app <b>Workspace.Read.All</b> and sign in again.
            </p>
          )}
          {tableError && (
            <p className="notice" role="alert">
              Could not load table names. {tableError}{" "}
              <button disabled={busy} onClick={() => pickModel(model, models.find((m) => m.id === model)?.name)}>
                Try again
              </button>
            </p>
          )}
          {columnError && (
            <p className="notice" role="alert">
              Could not load columns for {columnError.table}. {columnError.message}{" "}
              <button disabled={busy} onClick={() => loadTableColumns(columnError.table)}>
                Try again
              </button>
            </p>
          )}

          <form
            key={tab}
            className="lab-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {tab === ASK && (
              <>
                <p className="lab-about">
                  An LLM agent answers from the selected model and chooses the MCP calls itself. The other tabs call one
                  tool directly, with no LLM.
                </p>
                <Field label="Question">
                  <input value={question} maxLength={8000} onChange={(e) => setQuestion(e.target.value)} />
                </Field>
              </>
            )}
            {tool && (
              <>
                <p className="lab-docs">
                  Docs:
                  {toolDocs(tool.name).map(({ label, url }) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      {label} ↗
                    </a>
                  ))}
                </p>
                <details>
                  <summary>What the server tells LLMs about this tool</summary>
                  <p className="lab-about">{tool.description}</p>
                </details>
                {args &&
                  Object.entries(tool.inputSchema.properties ?? {}).map(([name, schema]) => (
                    <ArgField
                      key={name}
                      name={name}
                      schema={schema}
                      required={tool.inputSchema.required?.includes(name) ?? false}
                      value={args[name]}
                      tables={tables}
                      columnsLoading={columnsLoading}
                      onChange={(value) => {
                        const next = { ...args, [name]: value };
                        if (value === undefined) delete next[name];
                        setArgs(tool.name, next);
                        if (name === "scope") loadScopeColumns(value);
                      }}
                    />
                  ))}
                <details>
                  <summary>Edit the arguments as JSON</summary>
                  <Field label="Sent exactly as shown">
                    <textarea
                      rows={10}
                      spellCheck={false}
                      value={draft}
                      onChange={(e) => {
                        const text = e.target.value;
                        setDrafts((all) => ({ ...all, [tool.name]: text }));
                        const next = parseArgs(text);
                        if (next && tool.inputSchema.properties?.scope) loadScopeColumns(next.scope);
                      }}
                    />
                  </Field>
                </details>
                {!args && <p className="notice">The arguments must be a valid JSON object.</p>}
              </>
            )}
            <div className="lab-actions">
              <button
                type="submit"
                className="primary"
                disabled={busy || (tab === ASK ? !model || !question.trim() : !args)}
              >
                {busy ? "Working…" : tool ? `Run ${tool.name}` : "Ask"}
              </button>
              {busy && (
                <button type="button" onClick={stop}>
                  Stop
                </button>
              )}
            </div>
          </form>

          {turn && (
            <LabOutcome
              key={turn.id}
              turn={turn}
              tool={tool?.name}
              tables={tables}
              onCheckData={(dax) => {
                setArgs("ExecuteQuery", { artifactId: model, daxQueries: [dax] });
                setTab("ExecuteQuery");
              }}
            />
          )}
        </div>
      </section>
      <TracePanel
        turns={turns}
        user={user}
        flow={LAB_FLOW}
        empty="Run a tool to see its MCP messages. Click a row for the full request and response."
      />
    </>
  );
}

type PickerProps = {
  label: string;
  value: string;
  options: { id: string; name: string }[];
  disabled: boolean;
  onPick: (id: string, name?: string) => void;
};

function Picker({ label, value, options, disabled, onPick }: PickerProps) {
  return (
    <Field label={label}>
      <select
        value={value}
        disabled={disabled || !options.length}
        onChange={(e) => onPick(e.target.value, options.find((o) => o.id === e.target.value)?.name)}
      >
        <option value="">{options.length ? "Choose one" : disabled ? "Loading…" : "None"}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
