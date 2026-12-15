// frontend/lib/server/appsheet-push.ts
/**
 * One-way push of NERD Candidates to the AppSheet app the caller names
 * (App Id and key come from the user, per request), as pure functions: the payload builder (a port of the validated Python builder)
 * and the preview/apply sequence (a port of the check and apply logic in
 * .scratch/appsheet-load/appsheet_load.py).
 *
 * The AppSheet HTTP call is injected as `call`, and the pause between
 * requests as `sleep`. Everything here must stay pure: no network or
 * Firestore call of its own, no clock (the caller passes `now`), no
 * randomness, and no mutation of any input. The API key never enters this
 * module; the injected `call` owns it and must keep it out of its errors.
 */

import "server-only";

// --- Constants ------------------------------------------------------------

export const T_PRODUCT = "Product";
export const T_ACR = "ACR";
export const T_RES = "Product Resource";
export const T_SUP = "Product Support";

export type AppSheetTable = typeof T_PRODUCT | typeof T_ACR | typeof T_RES | typeof T_SUP;
type ChildTable = typeof T_ACR | typeof T_RES | typeof T_SUP;
type ChildKey = "acr" | "res" | "sup";

/** Column on each child table that holds the parent Product's Row ID. */
export const LINK: Readonly<Record<ChildTable, string>> = {
  [T_ACR]: "Product ID",
  [T_RES]: "Product Reference",
  [T_SUP]: "Product ID",
};

/** Product column that lists each child table's Row IDs (comma-separated). */
const LIST_COL: Readonly<Record<ChildTable, string>> = {
  [T_ACR]: "ACRs",
  [T_RES]: "Resources",
  [T_SUP]: "Supports",
};

const CHILDREN: ReadonlyArray<readonly [ChildKey, ChildTable]> = [
  ["acr", T_ACR],
  ["res", T_RES],
  ["sup", T_SUP],
];

/**
 * Notes prefixes that mark a Product row as created by NERD: "Pushed from
 * NERD" (this module's builder) and "Added from NERD" (the 2026-11-23
 * Python load). Only such rows are checked for a partial load; a name match
 * with any other row is a product that originated in AppSheet and is skipped.
 */
export const NERD_NOTES_PREFIXES: readonly string[] = ["Pushed from NERD", "Added from NERD"];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// --- Builder --------------------------------------------------------------

/** The Candidate fields the builder reads (a subset of PublishedProductRecord). */
export interface AppSheetCandidateInput {
  product_name: string;
  product_website_url?: string | null;
  product_description?: string | null;
  vendor_name?: string | null;
  acr_reports?: ReadonlyArray<{
    title?: string | null;
    url?: string | null;
    version?: string | null;
    date?: string | null;
    auditor_name?: string | null;
    auditor_url?: string | null;
  }>;
  vendor_resources?: ReadonlyArray<{ text: string; url: string }>;
  other_resources?: ReadonlyArray<{ text: string; url: string }>;
  support_contacts?: ReadonlyArray<{ type: string; value: string; label?: string | null }>;
}

export type AppSheetRow = Record<string, string>;

export interface AppSheetEntry {
  name: string;
  product: AppSheetRow;
  acr: AppSheetRow[];
  res: AppSheetRow[];
  sup: AppSheetRow[];
  conversions: string[];
}

function nonEmpty(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function monthNumber(word: string): number | null {
  const i = MONTHS.indexOf(word.slice(0, 3).toLowerCase());
  return i < 0 ? null : i + 1;
}

/** Converts a report date to AppSheet's M/D/YYYY. Returns the date (or null) and a note (or null). */
export function convertReportDate(original: string): { date: string | null; note: string | null } {
  const text = original.trim();
  const note = `Report date given as: ${text}`;
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (m) return { date: `${Number(m[1])}/${Number(m[2])}/${m[3]}`, note: null };
  m = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (m) {
    const month = monthNumber(m[1]);
    if (month !== null) return { date: `${month}/${Number(m[2])}/${m[3]}`, note: null };
  }
  m = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(text);
  if (m) {
    const month = monthNumber(m[1]);
    if (month !== null) return { date: `${month}/1/${m[2]}`, note };
  }
  return { date: null, note };
}

/** Normalizes "2.5Rev" to "2.5 Rev". Returns the value to write and whether it changed. */
export function convertVersion(original: string): { version: string; changed: boolean } {
  const text = original.trim();
  const m = /^(\d\.\d)\s*Rev$/i.exec(text);
  if (m && text !== `${m[1]} Rev`) return { version: `${m[1]} Rev`, changed: true };
  return { version: text, changed: false };
}

/** The vendor for Notes: empty, whitespace or (case-insensitively) the legacy "NULL" is unknown. */
function vendorOf(value: string | null | undefined): string {
  const text = nonEmpty(value);
  return !text || text.toUpperCase() === "NULL" ? "unknown" : (value as string);
}

const DENVER_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Denver",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The calendar date of `now` in America/Denver, as YYYY-MM-DD. */
function denverDay(now: Date): string {
  const parts = DENVER_DAY.formatToParts(now);
  const part = (type: "year" | "month" | "day") => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function buildEntry(c: AppSheetCandidateInput, day: string): AppSheetEntry {
  const conversions: string[] = [];
  const product: AppSheetRow = {
    "Product Name": c.product_name,
    "Product Website": c.product_website_url || "",
    "Product Description": c.product_description || "",
    Status: "Candidate",
    Notes: `Pushed from NERD on ${day}. Vendor: ${vendorOf(c.vendor_name)}.`,
  };

  const acr: AppSheetRow[] = (c.acr_reports ?? []).map((a) => {
    const auditor = nonEmpty(a.auditor_name);
    const row: AppSheetRow = {
      "ACR Name": a.title || "",
      "ACR URL": a.url || "",
      "Added to Site": "N",
      "Prepared By": auditor ? "External" : "Internal",
    };
    const rawVersion = nonEmpty(a.version);
    if (rawVersion) {
      const v = convertVersion(rawVersion);
      if (v.changed) conversions.push(`version '${rawVersion}' -> '${v.version}'`);
      row.Version = v.version;
    }
    const rawDate = nonEmpty(a.date);
    let dateNote: string | null = null;
    if (rawDate) {
      const d = convertReportDate(rawDate);
      dateNote = d.note;
      if (d.date !== null) row["Date Published"] = d.date;
      if (d.note !== null || d.date !== rawDate) {
        conversions.push(`date '${rawDate}' -> ${d.date === null ? "(no date; kept in Information)" : `'${d.date}'`}`);
      }
    }
    if (auditor) row["Completed By"] = a.auditor_name as string;
    if (nonEmpty(a.auditor_url)) row["Completed By URL"] = a.auditor_url as string;
    if (dateNote !== null) row.Information = dateNote;
    return row;
  });

  const res: AppSheetRow[] = [
    ...(c.vendor_resources ?? []).map((r) => ({ Name: r.text, URL: r.url, Source: "Internal", "Added to Site?": "N" })),
    ...(c.other_resources ?? []).map((r) => ({ Name: r.text, URL: r.url, Source: "External", "Added to Site?": "N" })),
  ];

  const sup: AppSheetRow[] = [];
  for (const s of c.support_contacts ?? []) {
    if (s.type === "url") {
      sup.push({
        "Support Type": "Website",
        "Support Website Name": s.label || "",
        "Support Website URL": s.value,
        "Added to Site?": "N",
      });
    } else if (s.type === "email") {
      sup.push({ "Support Type": "Email", "Support Email": s.value, "Added to Site?": "N" });
    } else {
      conversions.push(`support contact of type ${s.type} skipped`);
    }
  }

  return { name: c.product_name, product, acr, res, sup, conversions };
}

/** One AppSheet entry per candidate, in input order. `now` dates the Notes column (America/Denver calendar date). */
export function buildAppSheetPayload(candidates: ReadonlyArray<AppSheetCandidateInput>, now: Date): AppSheetEntry[] {
  if (Number.isNaN(now.getTime())) throw new Error("buildAppSheetPayload: `now` is not a valid date.");
  const day = denverDay(now);
  return candidates.map((c) => {
    if (typeof c.product_name !== "string" || !c.product_name.trim()) {
      throw new Error("buildAppSheetPayload: a candidate has no product_name.");
    }
    return buildEntry(c, day);
  });
}

// --- Push sequence --------------------------------------------------------

/** A row as AppSheet returns it. Values are usually strings; lists are comma-separated. */
export type AppSheetResultRow = Record<string, unknown>;

/**
 * Performs one AppSheet Action and resolves to the returned rows. Rejects
 * with an Error whose message never contains the API key.
 */
export type AppSheetCall = (
  table: AppSheetTable,
  action: "Find" | "Add" | "Delete",
  rows: ReadonlyArray<Record<string, string>>,
  properties?: Record<string, string>,
) => Promise<AppSheetResultRow[]>;

export interface ChildCounts {
  acr: number;
  res: number;
  sup: number;
}

export interface AppSheetPreview {
  toAdd: Array<{ name: string } & ChildCounts>;
  skippedByName: string[];
  skippedByWebsite: Array<{ name: string; existing: string }>;
  /** Name clashes whose existing lists do not match the entry: an earlier load stopped partway. */
  partial: Array<{ name: string; has: ChildCounts; payload: ChildCounts }>;
  /** Identifies the target app, from the Product Find the preview already makes. */
  target: TargetSummary;
  /** Column check of all four tables (port of check() in appsheet_load.py). */
  columns: TableColumnCheck[];
  /** One line per problem in a table the push would write; empty when the push may go ahead. */
  columnProblems: string[];
}

export interface TargetSummary {
  /** The last 6 characters of the App Id; the full App Id is never returned. */
  appIdTail: string;
  productRows: number;
  /** Status values in the Product table, "(blank)" for none, sorted by value. */
  statusCounts: Array<{ value: string; count: number }>;
}

export interface TableColumnCheck {
  table: AppSheetTable;
  rows: number;
  /** True when the entries to add write to this table; only these must pass. */
  required: boolean;
  /** False when the table has no rows, so its columns cannot be read. */
  verifiable: boolean;
  /** Columns the push writes that the first 25 rows do not have. */
  missing: string[];
}

/** Shown when the column check fails; the problems follow it. */
export const COLUMNS_BLOCKED_MESSAGE = "Push is blocked until the app's tables have every column the push writes.";

export interface CreatedRow {
  table: AppSheetTable;
  rowId: string;
  name: string;
}

export interface ListMismatch {
  name: string;
  rowId: string;
  /** True when the Product row itself was not found after the adds. */
  missing: boolean;
  expected: ChildCounts;
  got: ChildCounts | null;
}

export type AppSheetApplyResult =
  | {
      ok: true;
      added: Array<{ name: string; rowId: string } & ChildCounts>;
      skippedByName: string[];
      skippedByWebsite: Array<{ name: string; existing: string }>;
      created: CreatedRow[];
      listMismatches: ListMismatch[];
    }
  | {
      ok: false;
      error: string;
      created: CreatedRow[];
      partial?: AppSheetPreview["partial"];
      columnProblems?: string[];
    };

export interface AppSheetPushOptions {
  entries: ReadonlyArray<AppSheetEntry>;
  appId: string;
  call: AppSheetCall;
  sleep: (ms: number) => Promise<void>;
  pauseMs: number;
}

/** Website normalized for duplicate checks: host without www plus path, no scheme/query/trailing slash. */
export function siteKey(url: string | null | undefined): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return "";
  let rest = trimmed.includes("//") ? trimmed : "https://" + trimmed;
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.exec(rest);
  if (scheme) rest = rest.slice(scheme[0].length);
  let host = "";
  if (rest.startsWith("//")) {
    rest = rest.slice(2);
    const end = rest.search(/[/?#]/);
    host = end < 0 ? rest : rest.slice(0, end);
    rest = end < 0 ? "" : rest.slice(end);
  }
  const q = rest.search(/[?#]/);
  const path = q < 0 ? rest : rest.slice(0, q);
  host = host.toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  return host + path.replace(/\/+$/, "");
}

/**
 * The URL in an AppSheet Url column. A Find returns it either as a plain
 * URL or as a JSON object {"Url": ..., "LinkText": ...} (encoded as a
 * string, or already parsed); Url wins, LinkText is the fallback. A string
 * that does not parse as such an object is treated as a plain URL. Anything
 * else gives "".
 */
export function urlFromAppSheet(value: unknown): string {
  let v: unknown = value;
  if (typeof v === "string") {
    const text = v.trim();
    if (!text.startsWith("{")) return text;
    try {
      v = JSON.parse(text) as unknown;
    } catch {
      return text;
    }
    if (typeof v !== "object" || v === null || Array.isArray(v)) return text;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "";
  const o = v as Record<string, unknown>;
  const url = typeof o.Url === "string" ? o.Url.trim() : "";
  if (url) return url;
  return typeof o.LinkText === "string" ? o.LinkText.trim() : "";
}

function nameKeyOf(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function listCount(value: unknown): number {
  const text = value === null || value === undefined || value === "" ? "" : String(value);
  return text.split(",").filter((v) => v.trim()).length;
}

function countsOf(entry: AppSheetEntry): ChildCounts {
  return { acr: entry.acr.length, res: entry.res.length, sup: entry.sup.length };
}

function listCountsOf(row: AppSheetResultRow): ChildCounts {
  return {
    acr: listCount(row[LIST_COL[T_ACR]]),
    res: listCount(row[LIST_COL[T_RES]]),
    sup: listCount(row[LIST_COL[T_SUP]]),
  };
}

function sameCounts(a: ChildCounts, b: ChildCounts): boolean {
  return a.acr === b.acr && a.res === b.res && a.sup === b.sup;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function assertOptions(o: AppSheetPushOptions): void {
  if (typeof o.appId !== "string" || !o.appId) throw new Error("AppSheet push: `appId` must be a non-empty string.");
  if (!Array.isArray(o.entries)) throw new Error("AppSheet push: `entries` must be an array.");
  if (typeof o.call !== "function" || typeof o.sleep !== "function") {
    throw new Error("AppSheet push: `call` and `sleep` must be functions.");
  }
  if (!Number.isFinite(o.pauseMs) || o.pauseMs < 0) {
    throw new Error("AppSheet push: `pauseMs` must be a non-negative number.");
  }
}

/** True when the row's Notes (leading whitespace trimmed) start with a NERD marker. */
function pushedByNerd(row: AppSheetResultRow): boolean {
  const notes = String(row.Notes ?? "").trimStart();
  return NERD_NOTES_PREFIXES.some((prefix) => notes.startsWith(prefix));
}

/** Clash and partial-load classification against the current Product rows. Pure. */
export function classifyEntries(
  existing: ReadonlyArray<AppSheetResultRow>,
  entries: ReadonlyArray<AppSheetEntry>,
): Pick<AppSheetPreview, "toAdd" | "skippedByName" | "skippedByWebsite" | "partial"> & { addEntries: AppSheetEntry[] } {
  const have = new Set(existing.map((r) => nameKeyOf(r["Product Name"])));
  const byName = new Map<string, AppSheetResultRow>();
  for (const r of existing) byName.set(nameKeyOf(r["Product Name"]), r);
  const sites = new Map<string, string>();
  for (const r of existing) {
    const k = siteKey(urlFromAppSheet(r["Product Website"]));
    if (k && !sites.has(k)) sites.set(k, String(r["Product Name"] ?? ""));
  }

  const skippedByName: string[] = [];
  const skippedByWebsite: Array<{ name: string; existing: string }> = [];
  const partial: AppSheetPreview["partial"] = [];
  const addEntries: AppSheetEntry[] = [];
  for (const x of entries) {
    const key = nameKeyOf(x.name);
    if (have.has(key)) {
      skippedByName.push(x.name);
      const row = byName.get(key) as AppSheetResultRow;
      // Only rows NERD itself pushed can be a partial load; see NERD_NOTES_PREFIXES.
      if (!pushedByNerd(row)) continue;
      const has = listCountsOf(row);
      const payload = countsOf(x);
      if (!sameCounts(has, payload)) partial.push({ name: x.name, has, payload });
      continue;
    }
    const site = siteKey(x.product["Product Website"]);
    if (site && sites.has(site)) {
      skippedByWebsite.push({ name: x.name, existing: sites.get(site) as string });
      continue;
    }
    addEntries.push(x);
  }
  return {
    toAdd: addEntries.map((x) => ({ name: x.name, ...countsOf(x) })),
    skippedByName,
    skippedByWebsite,
    partial,
    addEntries,
  };
}

async function findTable(o: AppSheetPushOptions, table: AppSheetTable): Promise<AppSheetResultRow[]> {
  const rows = await o.call(table, "Find", []);
  await o.sleep(o.pauseMs);
  return rows;
}

async function findProducts(o: AppSheetPushOptions): Promise<AppSheetResultRow[]> {
  return findTable(o, T_PRODUCT);
}

const ALL_TABLES: readonly AppSheetTable[] = [T_PRODUCT, T_ACR, T_RES, T_SUP];
const COLUMN_SAMPLE_ROWS = 25;

/** Status counts of the Product rows. Pure. */
export function summarizeTarget(appId: string, products: ReadonlyArray<AppSheetResultRow>): TargetSummary {
  const counts = new Map<string, number>();
  for (const r of products) {
    const value = String(r.Status ?? "").trim() || "(blank)";
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const statusCounts = [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([value, count]) => ({ value, count }));
  return { appIdTail: appId.slice(-6), productRows: products.length, statusCounts };
}

/**
 * Column check (port of check() and payload_columns() in appsheet_load.py).
 * A table is required when an entry to add writes to it; its needed columns
 * are the keys written plus, for a child table, the link column. Present
 * columns are the keys of the first 25 rows. Pure.
 */
export function checkColumns(
  rowsByTable: ReadonlyMap<AppSheetTable, ReadonlyArray<AppSheetResultRow>>,
  addEntries: ReadonlyArray<AppSheetEntry>,
): { columns: TableColumnCheck[]; columnProblems: string[] } {
  const needed = new Map<AppSheetTable, Set<string>>(ALL_TABLES.map((t) => [t, new Set<string>()]));
  const required = new Set<AppSheetTable>();
  for (const x of addEntries) {
    required.add(T_PRODUCT);
    for (const k of Object.keys(x.product)) needed.get(T_PRODUCT)?.add(k);
    for (const [key, table] of CHILDREN) {
      if (!x[key].length) continue;
      required.add(table);
      for (const r of x[key]) for (const k of Object.keys(r)) needed.get(table)?.add(k);
    }
  }
  for (const [, table] of CHILDREN) needed.get(table)?.add(LINK[table]);

  const columns: TableColumnCheck[] = [];
  const columnProblems: string[] = [];
  for (const table of ALL_TABLES) {
    const rows = rowsByTable.get(table) ?? [];
    const have = new Set<string>();
    for (const r of rows.slice(0, COLUMN_SAMPLE_ROWS)) for (const k of Object.keys(r)) have.add(k);
    const verifiable = rows.length > 0;
    const missing = verifiable ? [...(needed.get(table) ?? [])].filter((c) => !have.has(c)).sort() : [];
    const isRequired = required.has(table);
    columns.push({ table, rows: rows.length, required: isRequired, verifiable, missing });
    if (!isRequired) continue;
    if (!verifiable) columnProblems.push(`${table}: cannot verify columns (no rows).`);
    else if (missing.length) columnProblems.push(`${table}: missing columns ${missing.join(", ")}.`);
  }
  return { columns, columnProblems };
}

/** Finds all four tables (Product first), then classifies and checks columns. */
async function readTarget(o: AppSheetPushOptions) {
  const rowsByTable = new Map<AppSheetTable, AppSheetResultRow[]>();
  for (const table of ALL_TABLES) rowsByTable.set(table, await findTable(o, table));
  const products = rowsByTable.get(T_PRODUCT) ?? [];
  const plan = classifyEntries(products, o.entries);
  const check = checkColumns(rowsByTable, plan.addEntries);
  return { plan, target: summarizeTarget(o.appId, products), ...check };
}

/** Read-only: a Find on each table, then the target summary, clash, partial-load and column checks. */
export async function previewAppSheetPush(o: AppSheetPushOptions): Promise<AppSheetPreview> {
  assertOptions(o);
  const { plan, target, columns, columnProblems } = await readTarget(o);
  return {
    toAdd: plan.toAdd,
    skippedByName: plan.skippedByName,
    skippedByWebsite: plan.skippedByWebsite,
    partial: plan.partial,
    target,
    columns,
    columnProblems,
  };
}

/**
 * Adds every entry that does not already exist by name or website, one
 * product at a time (Product row, then its children). Stops at the first
 * failure and returns every Row ID created so far.
 */
export async function applyAppSheetPush(o: AppSheetPushOptions): Promise<AppSheetApplyResult> {
  assertOptions(o);
  const created: CreatedRow[] = [];
  let target: Awaited<ReturnType<typeof readTarget>>;
  try {
    target = await readTarget(o);
  } catch (e) {
    return { ok: false, error: `Stopped before any write: ${errorMessage(e)}`, created };
  }
  const { plan, columnProblems } = target;
  if (plan.partial.length) {
    return {
      ok: false,
      error:
        "Stopping before any write. Some products exist but do not match the payload, which usually means an earlier push stopped partway.",
      created,
      partial: plan.partial,
    };
  }
  if (columnProblems.length) {
    return { ok: false, error: `${COLUMNS_BLOCKED_MESSAGE} ${columnProblems.join(" ")}`, created, columnProblems };
  }

  const added: Array<{ name: string; rowId: string } & ChildCounts> = [];
  for (const x of plan.addEntries) {
    try {
      const rows = await o.call(T_PRODUCT, "Add", [x.product]);
      await o.sleep(o.pauseMs);
      const pid = rows.length === 1 ? rows[0]["Row ID"] : undefined;
      if (typeof pid !== "string" || !pid) throw new Error("Product Add did not return exactly one Row ID");
      created.push({ table: T_PRODUCT, rowId: pid, name: x.name });
      for (const [key, table] of CHILDREN) {
        const items = x[key];
        if (!items.length) continue;
        const payload = items.map((r) => ({ ...r, [LINK[table]]: pid }));
        const out = await o.call(table, "Add", payload);
        await o.sleep(o.pauseMs);
        if (out.length !== payload.length) {
          throw new Error(`${table} Add returned ${out.length} rows for ${payload.length} sent`);
        }
        for (const r of out) {
          const rid = r["Row ID"];
          if (typeof rid !== "string" || !rid) throw new Error(`${table} Add returned a row without a Row ID`);
          created.push({ table, rowId: rid, name: x.name });
        }
      }
      added.push({ name: x.name, rowId: pid, ...countsOf(x) });
    } catch (e) {
      return { ok: false, error: errorMessage(e), created };
    }
  }

  const listMismatches: ListMismatch[] = [];
  if (added.length) {
    let after: AppSheetResultRow[];
    try {
      after = await findProducts(o);
    } catch (e) {
      return { ok: false, error: `All rows were added, but the check Find failed: ${errorMessage(e)}`, created };
    }
    const byId = new Map<string, AppSheetResultRow>();
    for (const r of after) byId.set(String(r["Row ID"]), r);
    for (const a of added) {
      const expected: ChildCounts = { acr: a.acr, res: a.res, sup: a.sup };
      const row = byId.get(a.rowId);
      if (!row) {
        listMismatches.push({ name: a.name, rowId: a.rowId, missing: true, expected, got: null });
        continue;
      }
      const got = listCountsOf(row);
      if (!sameCounts(got, expected)) listMismatches.push({ name: a.name, rowId: a.rowId, missing: false, expected, got });
    }
  }

  return {
    ok: true,
    added,
    skippedByName: plan.skippedByName,
    skippedByWebsite: plan.skippedByWebsite,
    created,
    listMismatches,
  };
}

/** Single entry point: preview (read-only) or apply. */
export async function runAppSheetPush(
  o: AppSheetPushOptions & { mode: "preview" },
): Promise<AppSheetPreview>;
export async function runAppSheetPush(
  o: AppSheetPushOptions & { mode: "apply" },
): Promise<AppSheetApplyResult>;
export async function runAppSheetPush(
  o: AppSheetPushOptions & { mode: "preview" | "apply" },
): Promise<AppSheetPreview | AppSheetApplyResult> {
  if (o.mode === "preview") return previewAppSheetPush(o);
  if (o.mode === "apply") return applyAppSheetPush(o);
  throw new Error('AppSheet push: `mode` must be "preview" or "apply".');
}
