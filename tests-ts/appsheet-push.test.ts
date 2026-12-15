/**
 * Unit tests for frontend/lib/server/appsheet-push.ts (AppSheet push:
 * payload builder and the preview/apply sequence against an injected call).
 * Pure: no network, no Firestore. Run from the repo root with:
 *   node --experimental-transform-types \
 *     --import ./tests-ts/support/ts-resolve.mjs --test tests-ts/appsheet-push.test.ts
 * All fixtures are synthetic (fake names, example.com URLs).
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  COLUMNS_BLOCKED_MESSAGE,
  buildAppSheetPayload,
  runAppSheetPush,
  siteKey,
  urlFromAppSheet,
  type AppSheetCall,
  type AppSheetCandidateInput,
  type AppSheetEntry,
  type AppSheetResultRow,
  type AppSheetTable,
} from "../frontend/lib/server/appsheet-push.ts";

const NOW = new Date("2026-12-01T23:30:00Z");

function candidate(over: Partial<AppSheetCandidateInput> = {}): AppSheetCandidateInput {
  return {
    product_name: "Fixture Product",
    product_website_url: "https://fixture.example.com/",
    product_description: "A synthetic product.",
    vendor_name: "Fixture Vendor",
    acr_reports: [],
    vendor_resources: [],
    other_resources: [],
    support_contacts: [],
    ...over,
  };
}

function entryFor(over: Partial<AppSheetCandidateInput> = {}): AppSheetEntry {
  return buildAppSheetPayload([candidate(over)], NOW)[0];
}

// --- Fake AppSheet ----------------------------------------------------------

const LIST_COLS: Record<string, string> = { ACR: "ACRs", "Product Resource": "Resources", "Product Support": "Supports" };
const LINK_COLS: Record<string, string> = { ACR: "Product ID", "Product Resource": "Product Reference", "Product Support": "Product ID" };

interface FakeOptions {
  failOnCall?: number;
  /** Leave this child table out of the rebuilt list columns. */
  shortList?: string;
  products?: AppSheetResultRow[];
  /** Replaces a table's template row(s), e.g. [] for an empty table. */
  seed?: Partial<Record<AppSheetTable, AppSheetResultRow[]>>;
}

/**
 * One row per table carrying every column the push writes, as a real app's
 * existing rows do, so the column check passes unless a test changes it.
 * The Product template is appended after any seeded products.
 */
const TEMPLATE_ROWS: Record<AppSheetTable, AppSheetResultRow> = {
  Product: {
    "Row ID": "tmpl-p", "Product Name": "Template Row", "Product Website": "", "Product Description": "",
    Status: "Published", Notes: "", ACRs: "", Resources: "", Supports: "",
  },
  ACR: {
    "Row ID": "tmpl-a", "Product ID": "tmpl-p", "ACR Name": "", "ACR URL": "", "Added to Site": "", "Prepared By": "",
    Version: "", "Date Published": "", "Completed By": "", "Completed By URL": "", Information: "",
  },
  "Product Resource": { "Row ID": "tmpl-r", "Product Reference": "tmpl-p", Name: "", URL: "", Source: "", "Added to Site?": "" },
  "Product Support": {
    "Row ID": "tmpl-s", "Product ID": "tmpl-p", "Support Type": "", "Support Website Name": "", "Support Website URL": "",
    "Support Email": "", "Added to Site?": "",
  },
};

/** The four Finds every preview and apply makes first, in order. */
const FINDS = ["Product Find", "ACR Find", "Product Resource Find", "Product Support Find"];

function fakeAppSheet(opts: FakeOptions = {}) {
  const seedOf = (t: AppSheetTable) => (opts.seed?.[t] ?? [TEMPLATE_ROWS[t]]).map((r) => ({ ...r }));
  const tables: Record<string, AppSheetResultRow[]> = {
    Product: [...(opts.products ?? []).map((r) => ({ ...r })), ...seedOf("Product")],
    ACR: seedOf("ACR"),
    "Product Resource": seedOf("Product Resource"),
    "Product Support": seedOf("Product Support"),
  };
  const calls: Array<{ table: AppSheetTable; action: string; rows: Array<Record<string, string>> }> = [];
  let nextId = 1;
  let sleeps = 0;

  function rebuildLists(): void {
    // Only products this fake created get their list columns rebuilt; seeded rows keep theirs.
    for (const p of tables.Product) {
      if (!String(p["Row ID"]).startsWith("rid-")) continue;
      for (const [table, col] of Object.entries(LIST_COLS)) {
        if (table === opts.shortList) continue;
        p[col] = tables[table].filter((r) => r[LINK_COLS[table]] === p["Row ID"]).map((r) => r["Row ID"]).join(" , ");
      }
    }
  }

  const call: AppSheetCall = async (table, action, rows) => {
    calls.push({ table, action, rows: rows.map((r) => ({ ...r })) });
    if (opts.failOnCall === calls.length) throw new Error(`${table} ${action}: HTTP 500: simulated failure`);
    if (action === "Find") return tables[table].map((r) => ({ ...r }));
    const out = rows.map((r) => ({ ...r, "Row ID": `rid-${nextId++}` }));
    tables[table].push(...out);
    rebuildLists();
    return out.map((r) => ({ ...r }));
  };
  const sleep = async (ms: number): Promise<void> => {
    assert.equal(ms, 7);
    sleeps++;
  };
  return { tables, calls, call, sleep, sleepCount: () => sleeps };
}

function opts(fake: ReturnType<typeof fakeAppSheet>, entries: AppSheetEntry[]) {
  return { entries, appId: "app-id-0001-abcdef", call: fake.call, sleep: fake.sleep, pauseMs: 7 };
}

// --- Builder ----------------------------------------------------------------

test("builder: product fields and Notes wording use the America/Denver date of now", () => {
  const e = entryFor();
  assert.equal(e.name, "Fixture Product");
  assert.deepEqual(e.product, {
    "Product Name": "Fixture Product",
    "Product Website": "https://fixture.example.com/",
    "Product Description": "A synthetic product.",
    Status: "Candidate",
    Notes: "Pushed from NERD on 2026-12-01. Vendor: Fixture Vendor.",
  });
  const bare = entryFor({ product_website_url: null, product_description: null, vendor_name: null });
  assert.equal(bare.product["Product Website"], "");
  assert.equal(bare.product["Product Description"], "");
  assert.equal(bare.product.Notes, "Pushed from NERD on 2026-12-01. Vendor: unknown.");
});

test("builder: Notes date is the America/Denver calendar date, not UTC", () => {
  const [e] = buildAppSheetPayload([candidate()], new Date("2026-12-15T00:32:00Z"));
  assert.equal(e.product.Notes, "Pushed from NERD on 2026-12-14. Vendor: Fixture Vendor.");
  const [summer] = buildAppSheetPayload([candidate()], new Date("2026-07-02T05:59:00Z"));
  assert.equal(summer.product.Notes, "Pushed from NERD on 2026-07-01. Vendor: Fixture Vendor.");
});

test("builder: an empty, blank or NULL vendor_name is unknown in Notes", () => {
  for (const vendor_name of ["", "   ", "NULL", "null", " Null ", undefined, null]) {
    assert.equal(entryFor({ vendor_name }).product.Notes, "Pushed from NERD on 2026-12-01. Vendor: unknown.", String(vendor_name));
  }
  assert.equal(entryFor({ vendor_name: "Nullsoft" }).product.Notes, "Pushed from NERD on 2026-12-01. Vendor: Nullsoft.");
});

test("builder: Prepared By is External only when an auditor is named", () => {
  const e = entryFor({
    acr_reports: [
      { title: "VPAT A", url: "https://a.example.com/vpat", version: null, date: null, auditor_name: "Audit Co", auditor_url: "https://audit.example.com" },
      { title: "VPAT B", url: null, version: "", date: "", auditor_name: "", auditor_url: null },
    ],
  });
  assert.deepEqual(e.acr[0], {
    "ACR Name": "VPAT A",
    "ACR URL": "https://a.example.com/vpat",
    "Added to Site": "N",
    "Prepared By": "External",
    "Completed By": "Audit Co",
    "Completed By URL": "https://audit.example.com",
  });
  assert.deepEqual(e.acr[1], { "ACR Name": "VPAT B", "ACR URL": "", "Added to Site": "N", "Prepared By": "Internal" });
  assert.deepEqual(e.conversions, []);
});

test("builder: each date form", () => {
  const dates = ["03/07/2025", "3/7/2025", "February 9, 2026", "Sept. 4 2024", "Feb 2026", "2024", "sometime soon"];
  const e = entryFor({ acr_reports: dates.map((date) => ({ title: "T", url: "u", version: null, date, auditor_name: null, auditor_url: null })) });
  const got = e.acr.map((r) => [r["Date Published"], r.Information]);
  assert.deepEqual(got, [
    ["3/7/2025", undefined],
    ["3/7/2025", undefined],
    ["2/9/2026", undefined],
    ["9/4/2024", undefined],
    ["2/1/2026", "Report date given as: Feb 2026"],
    [undefined, "Report date given as: 2024"],
    [undefined, "Report date given as: sometime soon"],
  ]);
  assert.ok(!("Date Published" in e.acr[5]));
  assert.deepEqual(e.conversions, [
    "date '03/07/2025' -> '3/7/2025'",
    "date 'February 9, 2026' -> '2/9/2026'",
    "date 'Sept. 4 2024' -> '9/4/2024'",
    "date 'Feb 2026' -> '2/1/2026'",
    "date '2024' -> (no date; kept in Information)",
    "date 'sometime soon' -> (no date; kept in Information)",
  ]);
});

test("builder: version conversion and no-op", () => {
  const versions = ["2.5Rev", "2.4 rev", "2.5 Rev", "2.5", "", "WCAG 2.1"];
  const e = entryFor({ acr_reports: versions.map((version) => ({ title: "T", url: "u", version, date: null, auditor_name: null, auditor_url: null })) });
  assert.deepEqual(e.acr.map((r) => r.Version), ["2.5 Rev", "2.4 Rev", "2.5 Rev", "2.5", undefined, "WCAG 2.1"]);
  assert.ok(!("Version" in e.acr[4]));
  assert.deepEqual(e.conversions, ["version '2.5Rev' -> '2.5 Rev'", "version '2.4 rev' -> '2.4 Rev'"]);
});

test("builder: resources are Internal then External with the 'Added to Site?' key", () => {
  const e = entryFor({
    vendor_resources: [{ text: "Vendor page", url: "https://v.example.com/a" }],
    other_resources: [{ text: "Review", url: "https://o.example.com/b" }],
  });
  assert.deepEqual(e.res, [
    { Name: "Vendor page", URL: "https://v.example.com/a", Source: "Internal", "Added to Site?": "N" },
    { Name: "Review", URL: "https://o.example.com/b", Source: "External", "Added to Site?": "N" },
  ]);
});

test("builder: url and email supports; an unknown type is skipped with a conversion line", () => {
  const e = entryFor({
    support_contacts: [
      { type: "url", value: "https://help.example.com", label: "Help center" },
      { type: "url", value: "https://help2.example.com", label: null },
      { type: "email", value: "support@example.com" },
      { type: "phone", value: "555-0100" },
    ],
  });
  assert.deepEqual(e.sup, [
    { "Support Type": "Website", "Support Website Name": "Help center", "Support Website URL": "https://help.example.com", "Added to Site?": "N" },
    { "Support Type": "Website", "Support Website Name": "", "Support Website URL": "https://help2.example.com", "Added to Site?": "N" },
    { "Support Type": "Email", "Support Email": "support@example.com", "Added to Site?": "N" },
  ]);
  assert.deepEqual(e.conversions, ["support contact of type phone skipped"]);
});

test("builder: inputs are not mutated, and the same inputs give deep-equal output", () => {
  const input = [
    candidate({
      acr_reports: [{ title: "T", url: "u", version: "2.5Rev", date: "Feb 2026", auditor_name: null, auditor_url: null }],
      vendor_resources: [{ text: "x", url: "https://x.example.com" }],
      support_contacts: [{ type: "email", value: "a@example.com" }],
    }),
  ];
  const before = structuredClone(input);
  const a = buildAppSheetPayload(input, NOW);
  const b = buildAppSheetPayload(input, NOW);
  assert.deepEqual(input, before);
  assert.deepEqual(a, b);
  assert.notEqual(a[0].acr, b[0].acr);
});

// --- siteKey and preview ----------------------------------------------------

test("siteKey: www, scheme, query and trailing slash are ignored; empty is empty", () => {
  const k = siteKey("https://www.Fixture.example.com/app/");
  assert.equal(k, "fixture.example.com/app");
  assert.equal(siteKey("http://fixture.example.com/app?x=1"), k);
  assert.equal(siteKey("fixture.example.com/app//"), k);
  assert.equal(siteKey("  "), "");
  assert.equal(siteKey(null), "");
});

test("preview: name clash, website clash variants, and no double report", async () => {
  const fake = fakeAppSheet({
    products: [
      { "Row ID": "old-1", "Product Name": "  alpha ", "Product Website": "https://www.alpha.example.com/", ACRs: "", Resources: "", Supports: "" },
      { "Row ID": "old-2", "Product Name": "Beta Original", "Product Website": "http://beta.example.com/home" },
      { "Row ID": "old-3", "Product Name": "Gamma Original", "Product Website": "gamma.example.com" },
    ],
  });
  const entries = [
    entryFor({ product_name: "Alpha", product_website_url: "https://alpha.example.com" }),
    entryFor({ product_name: "Beta", product_website_url: "https://beta.example.com/home/" }),
    entryFor({ product_name: "Gamma", product_website_url: "www.gamma.example.com" }),
    entryFor({ product_name: "Delta", product_website_url: "" }),
    entryFor({ product_name: "Epsilon", product_website_url: "https://epsilon.example.com" }),
  ];
  const { target, columns, columnProblems, ...result } = await runAppSheetPush({ mode: "preview", ...opts(fake, entries) });
  assert.ok(target && columns);
  assert.deepEqual(columnProblems, []);
  assert.deepEqual(result, {
    toAdd: [
      { name: "Delta", acr: 0, res: 0, sup: 0 },
      { name: "Epsilon", acr: 0, res: 0, sup: 0 },
    ],
    skippedByName: ["Alpha"],
    skippedByWebsite: [
      { name: "Beta", existing: "Beta Original" },
      { name: "Gamma", existing: "Gamma Original" },
    ],
    partial: [],
  });
  assert.deepEqual(fake.calls.map((c) => `${c.table} ${c.action}`), FINDS);
  assert.equal(fake.sleepCount(), 4);
});

test("urlFromAppSheet: plain, JSON string and object forms; malformed JSON is plain text", () => {
  assert.equal(urlFromAppSheet("https://a.example.com/x"), "https://a.example.com/x");
  assert.equal(urlFromAppSheet(' {"Url":"https://a.example.com/x","LinkText":"A"} '), "https://a.example.com/x");
  assert.equal(urlFromAppSheet('{"Url":"","LinkText":"https://b.example.com"}'), "https://b.example.com");
  assert.equal(urlFromAppSheet({ Url: "https://c.example.com", LinkText: "C" }), "https://c.example.com");
  assert.equal(urlFromAppSheet({ Url: " ", LinkText: "https://d.example.com" }), "https://d.example.com");
  assert.equal(urlFromAppSheet('{"Url": broken'), '{"Url": broken');
  assert.equal(urlFromAppSheet("[1,2]"), "[1,2]");
  assert.equal(urlFromAppSheet('{"Other":1}'), "");
  for (const v of [null, undefined, 42, ["https://e.example.com"], {}]) assert.equal(urlFromAppSheet(v), "");
});

test("preview: website clash matches AppSheet's JSON string, object and plain URL forms", async () => {
  const fake = fakeAppSheet({
    products: [
      { "Row ID": "old-1", "Product Name": "TEACH", "Product Website": '{"Url":"https://www.pblworks.example.org/teach","LinkText":"https://www.pblworks.example.org/teach"}' },
      { "Row ID": "old-2", "Product Name": "Obj Original", "Product Website": { Url: "http://obj.example.com/home/", LinkText: "Obj" } },
      { "Row ID": "old-3", "Product Name": "Plain Original", "Product Website": "https://www.plain.example.com" },
      { "Row ID": "old-4", "Product Name": "Broken Original", "Product Website": '{"Url": "https://broken.example.com' },
    ],
  });
  const entries = [
    entryFor({ product_name: "PBLWorks TEACH", product_website_url: "pblworks.example.org/teach/" }),
    entryFor({ product_name: "Obj", product_website_url: "https://www.obj.example.com/home" }),
    entryFor({ product_name: "Plain", product_website_url: "http://plain.example.com/" }),
    entryFor({ product_name: "Broken", product_website_url: "https://broken.example.com" }),
  ];
  const { target, columns, columnProblems, ...result } = await runAppSheetPush({ mode: "preview", ...opts(fake, entries) });
  assert.ok(target && columns && columnProblems);
  assert.deepEqual(result, {
    toAdd: [{ name: "Broken", acr: 0, res: 0, sup: 0 }],
    skippedByName: [],
    skippedByWebsite: [
      { name: "PBLWorks TEACH", existing: "TEACH" },
      { name: "Obj", existing: "Obj Original" },
      { name: "Plain", existing: "Plain Original" },
    ],
    partial: [],
  });
});

/** Notes as written by buildAppSheetPayload: marks a row NERD pushed. */
const NERD_NOTE = "Pushed from NERD on 2026-12-01. Vendor: Fixture Vendor.";

test("preview: partial detection compares list counts for name clashes", async () => {
  const fake = fakeAppSheet({
    products: [
      { "Row ID": "old-1", "Product Name": "Partial", Notes: NERD_NOTE, ACRs: "a1", Resources: "r1 , , ", Supports: "" },
      { "Row ID": "old-2", "Product Name": "Complete", Notes: NERD_NOTE, ACRs: "a2", Resources: "r2", Supports: "s2" },
    ],
  });
  const child = {
    acr_reports: [{ title: "T", url: "u", version: null, date: null, auditor_name: null, auditor_url: null }],
    vendor_resources: [{ text: "x", url: "https://x.example.com" }],
    support_contacts: [{ type: "email", value: "a@example.com" }],
  };
  const entries = [entryFor({ product_name: "Partial", ...child }), entryFor({ product_name: "Complete", ...child })];
  const result = await runAppSheetPush({ mode: "preview", ...opts(fake, entries) });
  assert.deepEqual(result.partial, [{ name: "Partial", has: { acr: 1, res: 1, sup: 0 }, payload: { acr: 1, res: 1, sup: 1 } }]);
  assert.deepEqual(result.skippedByName, ["Partial", "Complete"]);
});

// --- Apply ------------------------------------------------------------------

const FULL = {
  acr_reports: [{ title: "T", url: "u", version: "2.5", date: "1/2/2026", auditor_name: null, auditor_url: null }],
  vendor_resources: [{ text: "x", url: "https://x.example.com" }],
  other_resources: [{ text: "y", url: "https://y.example.com" }],
  support_contacts: [{ type: "email", value: "a@example.com" }],
};

test("apply: writes in order with link columns set, records every Row ID, sleeps once per call", async () => {
  const fake = fakeAppSheet({ products: [{ "Row ID": "old-1", "Product Name": "Existing", "Product Website": "" }] });
  const entries = [
    entryFor({ product_name: "One", product_website_url: "https://one.example.com", ...FULL }),
    entryFor({ product_name: "Existing" }),
    entryFor({ product_name: "Two", product_website_url: "https://two.example.com", support_contacts: [{ type: "url", value: "https://h.example.com" }] }),
  ];
  const before = structuredClone(entries);
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.deepEqual(entries, before);
  assert.deepEqual(fake.calls.map((c) => `${c.table} ${c.action} ${c.rows.length}`), [
    ...FINDS.map((f) => `${f} 0`),
    "Product Add 1",
    "ACR Add 1",
    "Product Resource Add 2",
    "Product Support Add 1",
    "Product Add 1",
    "Product Support Add 1",
    "Product Find 0",
  ]);
  assert.equal(fake.sleepCount(), fake.calls.length);
  assert.equal(fake.calls[5].rows[0]["Product ID"], "rid-1");
  assert.ok(fake.calls[6].rows.every((r) => r["Product Reference"] === "rid-1"));
  assert.equal(fake.calls[7].rows[0]["Product ID"], "rid-1");
  assert.equal(fake.calls[9].rows[0]["Product ID"], "rid-6");
  assert.ok(!("Product ID" in fake.calls[4].rows[0]));

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.created, [
    { table: "Product", rowId: "rid-1", name: "One" },
    { table: "ACR", rowId: "rid-2", name: "One" },
    { table: "Product Resource", rowId: "rid-3", name: "One" },
    { table: "Product Resource", rowId: "rid-4", name: "One" },
    { table: "Product Support", rowId: "rid-5", name: "One" },
    { table: "Product", rowId: "rid-6", name: "Two" },
    { table: "Product Support", rowId: "rid-7", name: "Two" },
  ]);
  assert.deepEqual(result.added, [
    { name: "One", rowId: "rid-1", acr: 1, res: 2, sup: 1 },
    { name: "Two", rowId: "rid-6", acr: 0, res: 0, sup: 1 },
  ]);
  assert.deepEqual(result.skippedByName, ["Existing"]);
  assert.deepEqual(result.skippedByWebsite, []);
  assert.deepEqual(result.listMismatches, []);
});

test("apply: a failure on a child Add returns ok false with the Row IDs created so far", async () => {
  const fake = fakeAppSheet({ failOnCall: 7 });
  const entries = [
    entryFor({ product_name: "One", ...FULL }),
    entryFor({ product_name: "Two", product_website_url: "https://two.example.com" }),
  ];
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.deepEqual(result, {
    ok: false,
    error: "Product Resource Add: HTTP 500: simulated failure",
    created: [
      { table: "Product", rowId: "rid-1", name: "One" },
      { table: "ACR", rowId: "rid-2", name: "One" },
    ],
  });
  assert.equal(fake.calls.length, 7);
  assert.equal(fake.sleepCount(), 6);
});

test("apply: a partial product blocks all writes", async () => {
  const fake = fakeAppSheet({ products: [{ "Row ID": "old-1", "Product Name": "One", Notes: NERD_NOTE, ACRs: "", Resources: "", Supports: "" }] });
  const entries = [entryFor({ product_name: "One", ...FULL }), entryFor({ product_name: "Fresh", product_website_url: "https://fresh.example.com" })];
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.created, []);
  assert.deepEqual(result.partial, [{ name: "One", has: { acr: 0, res: 0, sup: 0 }, payload: { acr: 1, res: 2, sup: 1 } }]);
  assert.deepEqual(fake.calls.map((c) => `${c.table} ${c.action}`), FINDS);
});

test("partial: a name clash with an AppSheet-origin row (no NERD marker) is skipped, never partial, and does not block apply", async () => {
  const products = [
    { "Row ID": "old-1", "Product Name": "Native One", Notes: "Entered by staff in AppSheet.", ACRs: "", Resources: "", Supports: "" },
    { "Row ID": "old-2", "Product Name": "Native Two", Notes: "", ACRs: "a1, a2", Resources: "", Supports: "" },
    { "Row ID": "old-3", "Product Name": "Native Three", Notes: "Note: Pushed from NERD later?", ACRs: "", Resources: "", Supports: "" },
    { "Row ID": "old-4", "Product Name": "Native Four", ACRs: "", Resources: "", Supports: "" },
  ];
  const entries = [
    entryFor({ product_name: "Native One", ...FULL }),
    entryFor({ product_name: "Native Two", ...FULL }),
    entryFor({ product_name: "Native Three", ...FULL }),
    entryFor({ product_name: "Native Four", ...FULL }),
    entryFor({ product_name: "Fresh", product_website_url: "https://fresh.example.com" }),
  ];

  const preview = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ products }), entries) });
  assert.deepEqual(preview.partial, []);
  assert.deepEqual(preview.skippedByName, ["Native One", "Native Two", "Native Three", "Native Four"]);
  assert.deepEqual(preview.toAdd, [{ name: "Fresh", acr: 0, res: 0, sup: 0 }]);

  const fake = fakeAppSheet({ products });
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.added.map((a) => a.name), ["Fresh"]);
  assert.deepEqual(result.skippedByName, ["Native One", "Native Two", "Native Three", "Native Four"]);
  assert.deepEqual(fake.calls.map((c) => `${c.table} ${c.action}`), [...FINDS, "Product Add", "Product Find"]);
});

test("partial: an 'Added from NERD' marker with different counts is partial and blocks apply", async () => {
  const products = [
    {
      "Row ID": "old-1",
      "Product Name": "Earlier Load",
      Notes: "  Added from NERD bulk import (2026-11-23). Vendor: Fixture Vendor.",
      ACRs: "a1",
      Resources: "",
      Supports: "",
    },
  ];
  const entries = [entryFor({ product_name: "Earlier Load", ...FULL }), entryFor({ product_name: "Fresh", product_website_url: "https://fresh.example.com" })];
  const fake = fakeAppSheet({ products });
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.partial, [{ name: "Earlier Load", has: { acr: 1, res: 0, sup: 0 }, payload: { acr: 1, res: 2, sup: 1 } }]);
  assert.deepEqual(result.created, []);
  assert.deepEqual(fake.calls.map((c) => `${c.table} ${c.action}`), FINDS);
});

test("partial: a NERD marker with matching counts is skippedByName only", async () => {
  const products = [
    { "Row ID": "old-1", "Product Name": "Complete Push", Notes: NERD_NOTE, ACRs: "a1", Resources: "r1, r2", Supports: "s1" },
    { "Row ID": "old-2", "Product Name": "Complete Load", Notes: "Added from NERD bulk import (2026-11-23). Vendor: X.", ACRs: "a2", Resources: "r3,r4", Supports: "s2" },
  ];
  const entries = [entryFor({ product_name: "Complete Push", ...FULL }), entryFor({ product_name: "Complete Load", ...FULL })];
  const { target, columns, columnProblems, ...preview } = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ products }), entries) });
  assert.ok(target && columns);
  assert.deepEqual(columnProblems, []);
  assert.deepEqual(preview, { toAdd: [], skippedByName: ["Complete Push", "Complete Load"], skippedByWebsite: [], partial: [] });
});

test("apply: listMismatches reported when a list column comes back short", async () => {
  const fake = fakeAppSheet({ shortList: "Product Resource" });
  const entries = [entryFor({ product_name: "One", ...FULL })];
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.listMismatches, [
    { name: "One", rowId: "rid-1", missing: false, expected: { acr: 1, res: 2, sup: 1 }, got: { acr: 1, res: 0, sup: 1 } },
  ]);
});

test("appId: any non-empty App Id is accepted; an empty one throws before any call", async () => {
  const fake = fakeAppSheet();
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fake, [entryFor()]), appId: "00000000-0000-0000-0000-000000000000" });
  assert.equal(preview.target.appIdTail, "000000");
  for (const mode of ["preview", "apply"] as const) {
    const empty = fakeAppSheet();
    await assert.rejects(runAppSheetPush({ mode, ...opts(empty, [entryFor()]), appId: "" } as never), /appId/);
    assert.equal(empty.calls.length, 0);
    assert.equal(empty.sleepCount(), 0);
  }
});

// --- Target summary and column check ----------------------------------------

test("preview: target summary gives the App Id tail, Product row count and Status counts", async () => {
  const fake = fakeAppSheet({
    products: [
      { "Row ID": "p1", "Product Name": "A", Status: "Published" },
      { "Row ID": "p2", "Product Name": "B", Status: "Candidate" },
      { "Row ID": "p3", "Product Name": "C", Status: "  " },
      { "Row ID": "p4", "Product Name": "D" },
    ],
  });
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fake, [entryFor()]), appId: "abc-123456-tail99" });
  assert.deepEqual(preview.target, {
    appIdTail: "tail99",
    productRows: 5,
    statusCounts: [
      { value: "(blank)", count: 2 },
      { value: "Candidate", count: 1 },
      { value: "Published", count: 2 },
    ],
  });
  assert.ok(!JSON.stringify(preview).includes("abc-123456"), "the full App Id is never returned");
});

test("columns: all present passes; every table is reported with its row count", async () => {
  const fake = fakeAppSheet();
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fake, [entryFor({ product_name: "One", ...FULL })]) });
  assert.deepEqual(preview.columnProblems, []);
  assert.deepEqual(
    preview.columns.map((c) => [c.table, c.rows, c.required, c.verifiable, c.missing.length]),
    [
      ["Product", 1, true, true, 0],
      ["ACR", 1, true, true, 0],
      ["Product Resource", 1, true, true, 0],
      ["Product Support", 1, true, true, 0],
    ],
  );
});

test("columns: a missing column blocks preview and apply, and apply writes nothing", async () => {
  const { Version: _version, Information: _info, ...acrRow } = TEMPLATE_ROWS.ACR;
  const seed = { ACR: [acrRow] };
  const entries = [entryFor({ product_name: "One", ...FULL })];
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ seed }), entries) });
  assert.deepEqual(preview.columns.find((c) => c.table === "ACR")?.missing, ["Version"]);
  assert.deepEqual(preview.columnProblems, ["ACR: missing columns Version."]);

  const fake = fakeAppSheet({ seed });
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.deepEqual(result, {
    ok: false,
    error: `${COLUMNS_BLOCKED_MESSAGE} ACR: missing columns Version.`,
    created: [],
    columnProblems: ["ACR: missing columns Version."],
  });
  assert.deepEqual(fake.calls.map((c) => `${c.table} ${c.action}`), FINDS);
});

test("columns: only the first 25 rows are read for column names", async () => {
  const { Version: _version, ...noVersion } = TEMPLATE_ROWS.ACR;
  const seed = { ACR: [...Array.from({ length: 25 }, () => ({ ...noVersion })), { ...TEMPLATE_ROWS.ACR }] };
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ seed }), [entryFor({ product_name: "One", ...FULL })]) });
  assert.deepEqual(preview.columnProblems, ["ACR: missing columns Version."]);
  assert.equal(preview.columns.find((c) => c.table === "ACR")?.rows, 26);
});

test("columns: an empty table the push would write blocks with 'cannot verify'", async () => {
  const seed = { "Product Support": [] };
  const entries = [entryFor({ product_name: "One", ...FULL })];
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ seed }), entries) });
  assert.deepEqual(preview.columnProblems, ["Product Support: cannot verify columns (no rows)."]);
  const sup = preview.columns.find((c) => c.table === "Product Support");
  assert.deepEqual(sup, { table: "Product Support", rows: 0, required: true, verifiable: false, missing: [] });

  const fake = fakeAppSheet({ seed });
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.created, []);
  assert.deepEqual(fake.calls.map((c) => c.action), ["Find", "Find", "Find", "Find"]);
});

test("columns: an empty table the push would not write does not block", async () => {
  const seed = { ACR: [], "Product Resource": [] };
  const entries = [entryFor({ product_name: "Support Only", support_contacts: [{ type: "email", value: "a@example.com" }] })];
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ seed }), entries) });
  assert.deepEqual(preview.columnProblems, []);
  assert.deepEqual(
    preview.columns.map((c) => [c.table, c.required, c.verifiable]),
    [
      ["Product", true, true],
      ["ACR", false, false],
      ["Product Resource", false, false],
      ["Product Support", true, true],
    ],
  );
  const fake = fakeAppSheet({ seed });
  const result = await runAppSheetPush({ mode: "apply", ...opts(fake, entries) });
  assert.equal(result.ok, true);
});

test("columns: with nothing to add, no table is required", async () => {
  const seed = { Product: [], ACR: [], "Product Resource": [], "Product Support": [] };
  const preview = await runAppSheetPush({ mode: "preview", ...opts(fakeAppSheet({ seed }), []) });
  assert.deepEqual(preview.columnProblems, []);
  assert.deepEqual(preview.target, { appIdTail: "abcdef", productRows: 0, statusCounts: [] });
});
