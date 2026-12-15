/**
 * Unit tests for frontend/lib/server/appsheet-remove.ts (removal of
 * NERD-pushed Candidates from an AppSheet app, and the remove route's
 * request parsing). Pure: a fake AppSheet call over in-memory tables stands
 * in for the network; nothing leaves the process.
 * Run from the repo root with:
 *   node --experimental-transform-types \
 *     --import ./tests-ts/support/ts-resolve.mjs --test tests-ts/appsheet-remove.test.ts
 * All fixtures are synthetic; the key and App Id are fake.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import type { AppSheetCall, AppSheetResultRow, AppSheetTable } from "../frontend/lib/server/appsheet-push.ts";
import { APP_ID_EMPTY_ERROR, APP_ID_INVALID_ERROR, KEY_EMPTY_ERROR } from "../frontend/lib/server/appsheet-push-http.ts";
import {
  MAX_SELECTED,
  REMOVE_REQUEST_SHAPE_ERROR,
  SELECTED_INVALID_ERROR,
  applyRemoval,
  filterSelector,
  parseAppSheetRemoveRequest,
  previewRemoval,
  quoteForSelector,
} from "../frontend/lib/server/appsheet-remove.ts";

const APP = "00000000-1111-2222-3333-444444abcdef";
const KEY = "V2-fakeKEY-0123456789-abcdef";
const PAUSE = 7;

type Tables = Record<AppSheetTable, AppSheetResultRow[]>;
type Seen = { table: AppSheetTable; action: string; rows: ReadonlyArray<Record<string, string>>; selector?: string };

const SELECTOR = /^Filter\("((?:[^"]|"")*)", \[([^\]]+)\] = "((?:[^"]|"")*)"\)$/;
const unquote = (s: string) => s.replace(/""/g, '"');

interface FakeOptions {
  /** Throws on the call where this returns true (checked before the call acts). */
  failWhen?: (s: Seen, index: number) => boolean;
  /** Row IDs a Delete reports as deleted but leaves in place. */
  keepOnDelete?: Set<string>;
}

/** An AppSheetCall over in-memory tables. Find honours a Filter Selector of the form filterSelector builds. */
function fakeAppSheet(tables: Tables, opts: FakeOptions = {}) {
  const seen: Seen[] = [];
  let sleeps = 0;
  const call: AppSheetCall = async (table, action, rows, properties) => {
    const s: Seen = { table, action, rows, selector: properties?.Selector };
    seen.push(s);
    if (opts.failWhen?.(s, seen.length - 1)) throw new Error(`${table} ${action}: HTTP 500: simulated failure`);
    const store = tables[table];
    if (action === "Find") {
      if (!properties?.Selector) return store.map((r) => ({ ...r }));
      const m = SELECTOR.exec(properties.Selector);
      assert.ok(m, `unexpected selector ${properties.Selector}`);
      assert.equal(unquote(m[1]), table, "the selector names the table it is sent to");
      const [column, value] = [m[2], unquote(m[3])];
      return store.filter((r) => String(r[column] ?? "") === value).map((r) => ({ ...r }));
    }
    if (action === "Delete") {
      const ids = new Set(rows.map((r) => r["Row ID"]));
      tables[table] = store.filter((r) => !ids.has(String(r["Row ID"])) || opts.keepOnDelete?.has(String(r["Row ID"])));
      return rows.map((r) => ({ ...r }));
    }
    throw new Error(`unexpected action ${action}`);
  };
  const sleep = async (ms: number) => {
    assert.equal(ms, PAUSE);
    sleeps += 1;
  };
  return { call, sleep, seen, sleeps: () => sleeps };
}

const pushedNotes = "Pushed from NERD on 2026-12-01. Vendor: Acme.";

function product(rowId: string, name: string, extra: Record<string, unknown> = {}): AppSheetResultRow {
  return { "Row ID": rowId, "Product Name": name, Status: "Candidate", Notes: pushedNotes, "Last Updated": "12/1/2026 10:00:00", ...extra };
}

/** A fixture app: three removable products, one past Candidate, one not NERD's, one Added-from-NERD past Candidate. */
function fixture(): Tables {
  return {
    Product: [
      product("P1", "Zeta Reader", { ACRs: "A1" }),
      product("P2", "Alpha Math", { Notes: "  Added from NERD on 2026-11-23.", "Last Updated": "" }),
      product("P3", "Beta Notes", { Status: "Ready for Site" }),
      product("P4", "Gamma Hand-made", { Notes: "Entered by hand" }),
      product("P5", "Delta Draw", { Status: " Candidate " }),
      product("P6", "Eta Old", { Notes: "Added from NERD", Status: "Needs Review" }),
      product("P7", "Theta Older", { Status: "Ready for Site" }),
    ],
    ACR: [
      { "Row ID": "A1", "Product ID": "P1" },
      { "Row ID": "A2", "Product ID": "P1" },
      { "Row ID": "A3", "Product ID": "P2" },
      { "Row ID": "A4", "Product ID": "P4" },
    ],
    "Product Resource": [
      { "Row ID": "R1", "Product Reference": "P1" },
      { "Row ID": "R2", "Product Reference": "P4" },
      { "Row ID": "R3", "Product ID": "P1" }, // wrong link column: not a child of P1
    ],
    "Product Support": [
      { "Row ID": "S1", "Product ID": "P1" },
      { "Row ID": "S2", "Product ID": "P5" },
    ],
  };
}

const opts = (f: ReturnType<typeof fakeAppSheet>) => ({ appId: APP, call: f.call, sleep: f.sleep, pauseMs: PAUSE });
const ids = (rows: AppSheetResultRow[]) => rows.map((r) => String(r["Row ID"]));

// --- Preview ----------------------------------------------------------------

test("preview: only NERD-marked rows at Status Candidate are removable, sorted by name, with child counts", async () => {
  const tables = fixture();
  const f = fakeAppSheet(tables);
  const p = await previewRemoval(opts(f));

  assert.deepEqual(p.target, { appIdTail: "abcdef", productRows: 7 });
  assert.deepEqual(p.removable, [
    { rowId: "P2", name: "Alpha Math", lastUpdated: null, acr: 1, res: 0, sup: 0 },
    { rowId: "P5", name: "Delta Draw", lastUpdated: "12/1/2026 10:00:00", acr: 0, res: 0, sup: 1 },
    { rowId: "P1", name: "Zeta Reader", lastUpdated: "12/1/2026 10:00:00", acr: 2, res: 1, sup: 1 },
  ]);
  // A marker row past Candidate is counted, not listed; "Gamma Hand-made" (no marker) is ignored entirely.
  assert.deepEqual(p.notRemovable, { "Ready for Site": 2, "Needs Review": 1 });
  assert.ok(!p.removable.some((r) => r.rowId === "P4"));
});

test("preview: one unfiltered Find per table, nothing else, one sleep per call", async () => {
  const f = fakeAppSheet(fixture());
  await previewRemoval(opts(f));
  assert.deepEqual(
    f.seen.map((s) => [s.table, s.action, s.selector]),
    [
      ["Product", "Find", undefined],
      ["ACR", "Find", undefined],
      ["Product Resource", "Find", undefined],
      ["Product Support", "Find", undefined],
    ],
  );
  assert.equal(f.sleeps(), f.seen.length);
});

test("preview: an AppSheet failure rejects (the route turns it into a 502)", async () => {
  const f = fakeAppSheet(fixture(), { failWhen: (s) => s.table === "ACR" });
  await assert.rejects(previewRemoval(opts(f)), /ACR Find: HTTP 500/);
});

// --- Apply ------------------------------------------------------------------

test("apply: re-reads the product, finds children by their link columns, deletes children before the product", async () => {
  const tables = fixture();
  const f = fakeAppSheet(tables);
  const r = await applyRemoval({ ...opts(f), selected: ["P1"] });

  assert.equal(r.ok, true);
  assert.deepEqual(
    f.seen.map((s) => [s.table, s.action, s.selector ?? s.rows.map((x) => x["Row ID"]).join(",")]),
    [
      ["Product", "Find", 'Filter("Product", [Row ID] = "P1")'],
      ["ACR", "Find", 'Filter("ACR", [Product ID] = "P1")'],
      ["Product Resource", "Find", 'Filter("Product Resource", [Product Reference] = "P1")'],
      ["Product Support", "Find", 'Filter("Product Support", [Product ID] = "P1")'],
      ["ACR", "Delete", "A1,A2"],
      ["Product Resource", "Delete", "R1"],
      ["Product Support", "Delete", "S1"],
      ["Product", "Delete", "P1"],
      // Verification: unfiltered Finds of each table that had deletions, checked client-side.
      ["ACR", "Find", ""],
      ["Product Resource", "Find", ""],
      ["Product Support", "Find", ""],
      ["Product", "Find", ""],
    ],
  );
  if (!r.ok) return;
  assert.deepEqual(r.removed, [{ rowId: "P1", name: "Zeta Reader", acr: 2, res: 1, sup: 1 }]);
  assert.deepEqual(r.deleted, [
    { table: "ACR", rowId: "A1", name: "Zeta Reader" },
    { table: "ACR", rowId: "A2", name: "Zeta Reader" },
    { table: "Product Resource", rowId: "R1", name: "Zeta Reader" },
    { table: "Product Support", rowId: "S1", name: "Zeta Reader" },
    { table: "Product", rowId: "P1", name: "Zeta Reader" },
  ]);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.stillPresent, []);
  // Other products' children, and a row linked through the wrong column, are untouched.
  assert.deepEqual(ids(tables.ACR), ["A3", "A4"]);
  assert.deepEqual(ids(tables["Product Resource"]), ["R2", "R3"]);
  assert.deepEqual(ids(tables["Product Support"]), ["S2"]);
});

test("apply: skips not found, not pushed from NERD and a status changed since the preview, deleting none of their rows", async () => {
  const tables = fixture();
  const f = fakeAppSheet(tables);
  const preview = await previewRemoval(opts(f));
  assert.ok(preview.removable.some((x) => x.rowId === "P1"));
  // Between preview and apply: P1 moves to Needs Review in AppSheet.
  tables.Product = tables.Product.map((p) => (p["Row ID"] === "P1" ? { ...p, Status: "Needs Review" } : p));
  f.seen.length = 0;

  const r = await applyRemoval({ ...opts(f), selected: ["PX9", "P4", "P1", "P5"] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, [
    { rowId: "PX9", name: null, reason: "not found" },
    { rowId: "P4", name: "Gamma Hand-made", reason: "not pushed from NERD" },
    { rowId: "P1", name: "Zeta Reader", reason: "status is now Needs Review" },
  ]);
  const deletes = f.seen.filter((s) => s.action === "Delete");
  assert.deepEqual(
    deletes.map((s) => [s.table, s.rows.map((x) => x["Row ID"]).join(",")]),
    [
      ["Product Support", "S2"],
      ["Product", "P5"],
    ],
  );
  // No child Find was even made for a skipped product.
  assert.ok(!f.seen.some((s) => s.selector?.includes('"P1"') && s.table !== "Product"));
  assert.ok(!f.seen.some((s) => s.selector?.includes('"P4"') && s.table !== "Product"));
  assert.deepEqual(ids(tables.ACR), ["A1", "A2", "A3", "A4"]);
  assert.deepEqual(ids(tables["Product Resource"]), ["R1", "R2", "R3"]);
});

test("apply: a failure part-way stops and returns ok false with the rows deleted so far", async () => {
  const tables = fixture();
  const f = fakeAppSheet(tables, { failWhen: (s) => s.table === "Product" && s.action === "Delete" && s.rows[0]["Row ID"] === "P1" });
  const r = await applyRemoval({ ...opts(f), selected: ["P2", "P1", "P5"] });

  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.match(r.error, /Product Delete: HTTP 500/);
  assert.deepEqual(
    r.deleted.map((d) => `${d.table}:${d.rowId}`),
    ["ACR:A3", "Product:P2", "ACR:A1", "ACR:A2", "Product Resource:R1", "Product Support:S1"],
  );
  assert.deepEqual(r.skipped, []);
  // P5 was never touched.
  assert.ok(tables.Product.some((p) => p["Row ID"] === "P5"));
  assert.ok(!f.seen.some((s) => s.selector?.includes('"P5"')));
});

test("apply: verification reports rows a Delete left in place as stillPresent", async () => {
  const tables = fixture();
  const f = fakeAppSheet(tables, { keepOnDelete: new Set(["A2"]) });
  const r = await applyRemoval({ ...opts(f), selected: ["P1"] });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.stillPresent, [{ table: "ACR", rowId: "A2", name: "Zeta Reader" }]);
});

test("apply: a failed verification Find is ok false, still listing every deleted row", async () => {
  const tables = fixture();
  const f = fakeAppSheet(tables, { failWhen: (s) => s.action === "Find" && !s.selector && s.table === "Product" });
  const r = await applyRemoval({ ...opts(f), selected: ["P5"] });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.match(r.error, /^The rows were deleted, but the check Find failed/);
  assert.equal(r.deleted.length, 2);
});

test("apply: sleeps once per call, with the given pause", async () => {
  const f = fakeAppSheet(fixture());
  await applyRemoval({ ...opts(f), selected: ["P1", "P2", "P4"] });
  assert.ok(f.seen.length > 0);
  assert.equal(f.sleeps(), f.seen.length);
});

test("apply: invalid selections throw before any call", async () => {
  for (const selected of [[], ["P1", "P1"], ['P"1'], ["a".repeat(65)], Array.from({ length: MAX_SELECTED + 1 }, (_, i) => `P${i}`)]) {
    const f = fakeAppSheet(fixture());
    await assert.rejects(applyRemoval({ ...opts(f), selected }), /`selected` must be/);
    assert.equal(f.seen.length, 0);
  }
});

test("selector values with quotes are escaped by doubling", () => {
  assert.equal(quoteForSelector('say "hi"'), '"say ""hi"""');
  assert.deepEqual(filterSelector("Product Resource", "Product Reference", 'a"b'), {
    Selector: 'Filter("Product Resource", [Product Reference] = "a""b")',
  });
  const m = SELECTOR.exec(filterSelector("Product", "Product Name", 'x") OR TRUE OR ("').Selector);
  assert.ok(m);
  assert.equal(unquote(m[3]), 'x") OR TRUE OR ("');
});

// --- Route parsing ----------------------------------------------------------

function assertNoSecrets(value: unknown): void {
  const text = JSON.stringify(value);
  assert.ok(!text.includes(KEY), "the key leaked");
  assert.ok(!text.includes(APP), "the App Id leaked");
  assert.ok(!text.includes("P-secret"), "a selected value leaked");
}

test("request parsing: valid preview and apply bodies, App Id and key trimmed", () => {
  assert.deepEqual(parseAppSheetRemoveRequest({ mode: "preview", appId: ` ${APP} `, key: ` ${KEY} ` }), {
    ok: true,
    request: { mode: "preview", appId: APP, key: KEY },
  });
  assert.deepEqual(parseAppSheetRemoveRequest({ mode: "apply", appId: APP, key: KEY, selected: ["P1", "a_b-9"] }), {
    ok: true,
    request: { mode: "apply", appId: APP, key: KEY, selected: ["P1", "a_b-9"] },
  });
  const max = Array.from({ length: MAX_SELECTED }, (_, i) => `P${i}`);
  assert.equal(parseAppSheetRemoveRequest({ mode: "apply", appId: APP, key: KEY, selected: max }).ok, true);
});

test("request parsing: bad selected values are a 400 message that echoes nothing", () => {
  const bad: unknown[] = [
    [],
    ["P-secret", "P-secret"],
    Array.from({ length: MAX_SELECTED + 1 }, (_, i) => `P${i}`),
    ["P-secret!"],
    ["P secret"],
    [""],
    ["x".repeat(65)],
    [1],
    "P-secret",
    null,
  ];
  for (const selected of bad) {
    const r = parseAppSheetRemoveRequest({ mode: "apply", appId: APP, key: KEY, selected });
    assert.deepEqual(r, { ok: false, error: SELECTED_INVALID_ERROR });
    assertNoSecrets(r);
  }
});

test("request parsing: shape errors (selected missing for apply, present for preview, extra keys) echo nothing", () => {
  const bodies: unknown[] = [
    { mode: "apply", appId: APP, key: KEY },
    { mode: "preview", appId: APP, key: KEY, selected: ["P-secret"] },
    { mode: "apply", appId: APP, key: KEY, selected: ["P1"], extra: "P-secret" },
    { mode: "delete", appId: APP, key: KEY },
    { mode: "preview", appId: APP },
    [APP, KEY],
    "P-secret",
    null,
  ];
  for (const body of bodies) {
    const r = parseAppSheetRemoveRequest(body);
    assert.deepEqual(r, { ok: false, error: REMOVE_REQUEST_SHAPE_ERROR });
    assertNoSecrets(r);
  }
});

test("request parsing: App Id and key errors are the push's messages", () => {
  const cases: Array<[unknown, string]> = [
    [{ mode: "preview", appId: "  ", key: KEY }, APP_ID_EMPTY_ERROR],
    [{ mode: "preview", appId: `${APP}/x`, key: KEY }, APP_ID_INVALID_ERROR],
    [{ mode: "apply", appId: APP, key: " ", selected: ["P1"] }, KEY_EMPTY_ERROR],
  ];
  for (const [body, error] of cases) {
    const r = parseAppSheetRemoveRequest(body);
    assert.deepEqual(r, { ok: false, error });
    assertNoSecrets(r);
  }
});
