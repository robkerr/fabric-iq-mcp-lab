"use client";

import { useState, type ReactNode } from "react";
import { isType, itemsOf, sampleDax, type JsonSchema, type ModelTable, type Scope } from "@/lib/lab";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

type Props = {
  name: string;
  schema: JsonSchema;
  required: boolean;
  value: unknown;
  tables: ModelTable[];
  columnsLoading: boolean;
  onChange: (value: unknown) => void;
};

/** An input for the common argument types. Anything else can be edited in the JSON. */
export function ArgField({ name, schema, required, value, tables, columnsLoading, onChange }: Props) {
  const label = required ? name : `${name} (optional)`;
  if (name === "scope") {
    return <ScopeField value={value} tables={tables} columnsLoading={columnsLoading} onChange={onChange} />;
  }
  if (name === "daxQueries") return <DaxField value={value} tables={tables} onChange={onChange} />;

  if (isType(schema, "array")) {
    if (!isType(itemsOf(schema), "string")) return null;
    return <LinesField label={`${label}, one per line`} required={required} value={value} onChange={onChange} />;
  }
  if (isType(schema, "integer") || isType(schema, "number")) {
    return (
      <Field label={label}>
        <input
          type="number"
          step={isType(schema, "number") ? "any" : 1}
          value={typeof value === "number" ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      </Field>
    );
  }
  if (isType(schema, "string")) {
    return (
      <Field label={label}>
        <input
          spellCheck={false}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value === "" && !required ? undefined : e.target.value)}
        />
      </Field>
    );
  }
  return null;
}

type LinesProps = { label: string; required: boolean; value: unknown; onChange: (value: unknown) => void };

const toLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

function LinesField({ label, required, value, onChange }: LinesProps) {
  const [text, setText] = useState("");
  const current = Array.isArray(value) ? value.map(String) : [];
  // Keep what was typed, including blank lines, unless the JSON was changed somewhere else.
  const shown = JSON.stringify(toLines(text)) === JSON.stringify(current) ? text : current.join("\n");
  return (
    <Field label={label}>
      <textarea
        rows={2}
        spellCheck={false}
        value={shown}
        onChange={(e) => {
          setText(e.target.value);
          const next = toLines(e.target.value);
          onChange(next.length || required ? next : undefined);
        }}
      />
    </Field>
  );
}

type ModelProps = Pick<Props, "value" | "tables" | "onChange">;

function DaxField({ value, tables, onChange }: ModelProps) {
  const queries = Array.isArray(value) ? value : [];
  return (
    <>
      {tables.length > 0 && (
        <Field label="Start from a table">
          <select value="" onChange={(e) => e.target.value && onChange([sampleDax(e.target.value)])}>
            <option value="">Choose a table to preview 10 rows</option>
            {tables.map((t) => (
              <option key={t.Name} value={t.Name}>
                {t.Name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="DAX query" hint={queries.length > 1 ? `Plus ${queries.length - 1} more in the JSON.` : undefined}>
        <textarea
          rows={8}
          spellCheck={false}
          value={String(queries[0] ?? "")}
          onChange={(e) => onChange([e.target.value, ...queries.slice(1)])}
        />
      </Field>
    </>
  );
}

function ScopeField({ value, tables, columnsLoading, onChange }: ModelProps & Pick<Props, "columnsLoading">) {
  const scope: Scope = (Array.isArray(value) && value[0]) || {};
  const table = tables.find((t) => t.Name === scope.tableName);
  const columns = table?.Columns ?? [];
  return (
    <div className="lab-scope">
      <Field label="Table (optional)">
        <select
          value={scope.tableName ?? ""}
          disabled={columnsLoading || !tables.length}
          onChange={(e) => onChange(e.target.value ? [{ tableName: e.target.value }] : undefined)}
        >
          <option value="">Whole model</option>
          {tables.map((t) => (
            <option key={t.Name} value={t.Name}>
              {t.Name}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label="Column (optional)"
        hint={
          columnsLoading
            ? "Loading columns..."
            : table?.Columns?.length === 0
              ? "This table has no columns."
              : undefined
        }
      >
        <select
          value={scope.columnNames?.[0] ?? ""}
          disabled={columnsLoading || !columns.length}
          onChange={(e) => {
            const column = e.target.value;
            onChange([{ tableName: scope.tableName, ...(column ? { columnNames: [column] } : {}) }]);
          }}
        >
          <option value="">All columns</option>
          {columns.map((c) => (
            <option key={c.Name} value={c.Name}>
              {c.Name}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}
