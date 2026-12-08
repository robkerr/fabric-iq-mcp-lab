import assert from "node:assert/strict";
import test from "node:test";
import { parseTableNames, readColumns, TABLE_NAMES_QUERY } from "../lib/lab.ts";

const response = (query, value) => `--- Query 1: ${query} ---\n${JSON.stringify(value)}`;

test("table discovery requests only names and leaves columns unloaded", () => {
  assert.equal(TABLE_NAMES_QUERY, "schema.Tables[].Name");
  assert.deepEqual(parseTableNames(response(TABLE_NAMES_QUERY, ["Calculations", "Player"])), [
    { Name: "Calculations", Columns: null },
    { Name: "Player", Columns: null },
  ]);
});

test("a wide table loads all its columns in bounded pages", async () => {
  const expected = Array.from({ length: 125 }, (_, i) => ({ Name: `Column ${i}`, Type: "Text" }));
  const queries = [];
  const columns = await readColumns("Player", async (query) => {
    queries.push(query);
    const [, start, end] = query.match(/\| \[(\d+):(\d+)\]/);
    assert.ok(Number(end) - Number(start) <= 50);
    return response(query, expected.slice(Number(start), Number(end)));
  });
  assert.deepEqual(columns, expected);
  assert.ok(queries.length > 1);
  assert.ok(queries.every((query) => query.includes('Name == `"Player"`')));
});

test("measure-only tables return an empty column list", async () => {
  assert.deepEqual(await readColumns("Calculations", async (query) => response(query, [])), []);
});

test("table names are quoted as JMESPath JSON literals", async () => {
  await readColumns("Player's `Stats`\\History", async (query) => {
    assert.ok(query.includes('Name == `"Player\'s \\`Stats\\`\\\\History"`'));
    return response(query, []);
  });
});

test("truncated or unexpected schemas produce errors instead of empty dropdown data", async () => {
  const truncated = '--- Query 1: schema.Tables[].Name ---\n["Player",\n... (truncated. Use more specific queries to reduce size.)';
  assert.throws(() => parseTableNames(truncated), /incomplete or invalid/);
  assert.throws(() => parseTableNames('{"Tables":[]}'), /schema list/);
  assert.throws(() => parseTableNames('[{"Name":"Player"}]'), /invalid table name/);
  await assert.rejects(readColumns("Player", async () => truncated), /incomplete or invalid/);
  await assert.rejects(readColumns("Player", async () => '[{"Name":"Full Name"}]'), /invalid column definition/);
});
