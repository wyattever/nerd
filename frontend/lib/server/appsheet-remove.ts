// frontend/lib/server/appsheet-remove.ts
/**
 * Removal of NERD-pushed Candidates from the AppSheet app the caller names
 * (App Id and key per request, as for Push to AppSheet), as pure functions:
 * a read-only preview and an apply that re-checks each product just before
 * deleting it. Also the request parsing and response body types of
 * POST /api/local/appsheet-remove (the dialog imports the types with
 * `import type` only).
 *
 * Eligibility: a Product row is removable only if its Notes, trimmed, start
 * with one of NERD_NOTES_PREFIXES AND its Status, trimmed, is exactly
 * "Candidate". Its children are the ACR, Product Resource and Product
 * Support rows whose link column (LINK) equals its Row ID; they are deleted
 * only as part of deleting that product, children first.
 *
 * The AppSheet HTTP call is injected as `call`, the pause as `sleep`. No
 * network or Firestore call of its own, no clock, no randomness, no
 * mutation of any input. The API key never enters this module.
 */

import "server-only";
import {
  LINK,
  NERD_NOTES_PREFIXES,
  T_ACR,
  T_PRODUCT,
  T_RES,
  T_SUP,
  type AppSheetCall,
  type AppSheetResultRow,
  type AppSheetTable,
  type ChildCounts,
  type CreatedRow,
} from "./appsheet-push";
import { REQUEST_SHAPE_ERROR, parseAppSheetPushRequest } from "./appsheet-push-http";

// --- Types ----------------------------------------------------------------

type ChildTable = typeof T_ACR | typeof T_RES | typeof T_SUP;
type ChildKey = keyof ChildCounts;

/** Child tables in deletion order, with the ChildCounts key each one fills. */
const CHILD_TABLES: ReadonlyArray<readonly [ChildKey, ChildTable]> = [
  ["acr", T_ACR],
  ["res", T_RES],
  ["sup", T_SUP],
];
const ALL_TABLES: readonly AppSheetTable[] = [T_PRODUCT, T_ACR, T_RES, T_SUP];

export const CANDIDATE_STATUS = "Candidate";
export const ROW_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_SELECTED = 200;

export interface RemovableProduct extends ChildCounts {
  rowId: string;
  name: string;
  /** The row's "Last Updated" as AppSheet returned it, or null when blank. */
  lastUpdated: string | null;
}

export interface RemovalPreview {
  /** The last 6 characters of the App Id (never the whole) and the Product row count. */
  target: { appIdTail: string; productRows: number };
  /** Sorted by name (code-point order, then Row ID). */
  removable: RemovableProduct[];
  /** NERD-marked products whose Status is not Candidate, counted by Status ("(blank)" for none). */
  notRemovable: Record<string, number>;
}

/** A row deleted from AppSheet; same shape as the push's created rows. */
export type DeletedRow = CreatedRow;

export interface SkippedRemoval {
  rowId: string;
  name: string | null;
  reason: string;
}

export type RemovalResult =
  | {
      ok: true;
      removed: Array<{ rowId: string; name: string } & ChildCounts>;
      skipped: SkippedRemoval[];
      deleted: DeletedRow[];
      /** Deleted rows that a Find after the run still returned. */
      stillPresent: DeletedRow[];
    }
  | { ok: false; error: string; deleted: DeletedRow[]; skipped: SkippedRemoval[] };

export interface RemovalOptions {
  appId: string;
  call: AppSheetCall;
  sleep: (ms: number) => Promise<void>;
  pauseMs: number;
}

// --- Helpers --------------------------------------------------------------

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function assertOptions(o: RemovalOptions): void {
  if (typeof o.appId !== "string" || !o.appId) throw new Error("AppSheet remove: `appId` must be a non-empty string.");
  if (typeof o.call !== "function" || typeof o.sleep !== "function") {
    throw new Error("AppSheet remove: `call` and `sleep` must be functions.");
  }
  if (!Number.isFinite(o.pauseMs) || o.pauseMs < 0) throw new Error("AppSheet remove: `pauseMs` must be a non-negative number.");
}

/** One call, then the pause (the push pauses after every successful call too). */
async function act(
  o: RemovalOptions,
  table: AppSheetTable,
  action: "Find" | "Delete",
  rows: ReadonlyArray<Record<string, string>>,
  properties?: Record<string, string>,
): Promise<AppSheetResultRow[]> {
  const out = await o.call(table, action, rows, properties);
  await o.sleep(o.pauseMs);
  return out;
}

/** A text literal for an AppSheet expression: double quotes doubled. */
export function quoteForSelector(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * Selector for the rows of `table` whose `column` equals `value`. The table
 * name is passed as a quoted text literal, the documented form of FILTER's
 * first argument, because two table names contain a space.
 */
export function filterSelector(table: AppSheetTable, column: string, value: string): Record<string, string> {
  return { Selector: `Filter(${quoteForSelector(table)}, [${column}] = ${quoteForSelector(value)})` };
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function rowIdOf(row: AppSheetResultRow): string {
  return text(row["Row ID"]).trim();
}

function hasNerdMarker(row: AppSheetResultRow): boolean {
  const notes = text(row.Notes).trim();
  return NERD_NOTES_PREFIXES.some((prefix) => notes.startsWith(prefix));
}

function statusOf(row: AppSheetResultRow): string {
  return text(row.Status).trim();
}

function linkedTo(rows: ReadonlyArray<AppSheetResultRow>, table: ChildTable, rowId: string): AppSheetResultRow[] {
  return rows.filter((r) => text(r[LINK[table]]).trim() === rowId);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Throws unless `selected` is a non-empty array of distinct valid Row IDs (at most MAX_SELECTED). */
function assertSelected(selected: unknown): asserts selected is string[] {
  if (
    !Array.isArray(selected) ||
    selected.length === 0 ||
    selected.length > MAX_SELECTED ||
    selected.some((id) => typeof id !== "string" || !ROW_ID_PATTERN.test(id)) ||
    new Set(selected).size !== selected.length
  ) {
    throw new Error(`AppSheet remove: \`selected\` must be 1 to ${MAX_SELECTED} distinct Row IDs.`);
  }
}

// --- Preview --------------------------------------------------------------

/** Pure classification of the four tables' rows. */
export function classifyForRemoval(
  appId: string,
  rowsByTable: ReadonlyMap<AppSheetTable, ReadonlyArray<AppSheetResultRow>>,
): RemovalPreview {
  const products = rowsByTable.get(T_PRODUCT) ?? [];
  const removable: RemovableProduct[] = [];
  const notRemovable: Record<string, number> = {};
  for (const row of products) {
    if (!hasNerdMarker(row)) continue;
    const status = statusOf(row);
    if (status !== CANDIDATE_STATUS) {
      const label = status || "(blank)";
      notRemovable[label] = (notRemovable[label] ?? 0) + 1;
      continue;
    }
    const rowId = rowIdOf(row);
    // A row with no Row ID cannot be addressed, so it cannot be removed here.
    if (!rowId) continue;
    const counts = { acr: 0, res: 0, sup: 0 };
    for (const [key, table] of CHILD_TABLES) counts[key] = linkedTo(rowsByTable.get(table) ?? [], table, rowId).length;
    const lastUpdated = text(row["Last Updated"]).trim();
    removable.push({ rowId, name: text(row["Product Name"]), lastUpdated: lastUpdated || null, ...counts });
  }
  removable.sort((a, b) => compareText(a.name, b.name) || compareText(a.rowId, b.rowId));
  return { target: { appIdTail: appId.slice(-6), productRows: products.length }, removable, notRemovable };
}

/** Read-only: one Find per table, then classification. */
export async function previewRemoval(o: RemovalOptions): Promise<RemovalPreview> {
  assertOptions(o);
  const rowsByTable = new Map<AppSheetTable, AppSheetResultRow[]>();
  for (const table of ALL_TABLES) rowsByTable.set(table, await act(o, table, "Find", []));
  return classifyForRemoval(o.appId, rowsByTable);
}

// --- Apply ----------------------------------------------------------------

/**
 * For each selected Row ID in order: re-read the product and check it is
 * still eligible (skipping it otherwise), read its children, delete the
 * children (one Delete per child table that has rows), then the product.
 * Stops at the first failure. On completion, verifies by an unfiltered Find
 * of each table that had deletions, checked client-side against the deleted
 * Row IDs.
 */
export async function applyRemoval(o: RemovalOptions & { selected: ReadonlyArray<string> }): Promise<RemovalResult> {
  assertOptions(o);
  assertSelected(o.selected);
  const deleted: DeletedRow[] = [];
  const skipped: SkippedRemoval[] = [];
  const removed: Array<{ rowId: string; name: string } & ChildCounts> = [];

  for (const rowId of o.selected) {
    try {
      // Re-checked client-side as well: only a row whose Row ID matches exactly counts.
      const found = (await act(o, T_PRODUCT, "Find", [], filterSelector(T_PRODUCT, "Row ID", rowId))).filter(
        (r) => rowIdOf(r) === rowId,
      );
      if (found.length === 0) {
        skipped.push({ rowId, name: null, reason: "not found" });
        continue;
      }
      if (found.length > 1) throw new Error(`Product Find returned ${found.length} rows for one Row ID`);
      const product = found[0];
      const name = text(product["Product Name"]);
      if (!hasNerdMarker(product)) {
        skipped.push({ rowId, name, reason: "not pushed from NERD" });
        continue;
      }
      const status = statusOf(product);
      if (status !== CANDIDATE_STATUS) {
        skipped.push({ rowId, name, reason: `status is now ${status || "(blank)"}` });
        continue;
      }

      const children: Array<readonly [ChildTable, string[]]> = [];
      const counts = { acr: 0, res: 0, sup: 0 };
      for (const [key, table] of CHILD_TABLES) {
        const rows = linkedTo(await act(o, table, "Find", [], filterSelector(table, LINK[table], rowId)), table, rowId);
        const ids = rows.map(rowIdOf);
        if (ids.some((id) => !id)) throw new Error(`${table} Find returned a row without a Row ID`);
        counts[key] = ids.length;
        children.push([table, ids]);
      }

      for (const [table, ids] of children) {
        if (!ids.length) continue;
        await act(o, table, "Delete", ids.map((id) => ({ "Row ID": id })));
        for (const id of ids) deleted.push({ table, rowId: id, name });
      }
      await act(o, T_PRODUCT, "Delete", [{ "Row ID": rowId }]);
      deleted.push({ table: T_PRODUCT, rowId, name });
      removed.push({ rowId, name, ...counts });
    } catch (e) {
      return { ok: false, error: errorMessage(e), deleted, skipped };
    }
  }

  const stillPresent: DeletedRow[] = [];
  const tables = ([T_ACR, T_RES, T_SUP, T_PRODUCT] as const).filter((t) => deleted.some((d) => d.table === t));
  for (const table of tables) {
    let rows: AppSheetResultRow[];
    try {
      rows = await act(o, table, "Find", []);
    } catch (e) {
      return { ok: false, error: `The rows were deleted, but the check Find failed: ${errorMessage(e)}`, deleted, skipped };
    }
    const present = new Set(rows.map(rowIdOf));
    for (const d of deleted) if (d.table === table && present.has(d.rowId)) stillPresent.push(d);
  }

  return { ok: true, removed, skipped, deleted, stillPresent };
}

// --- Route request and response -------------------------------------------

export type AppSheetRemoveRequest =
  | { mode: "preview"; key: string; appId: string }
  | { mode: "apply"; key: string; appId: string; selected: string[] };

export const REMOVE_REQUEST_SHAPE_ERROR =
  'The request must be a JSON object with exactly "mode" ("preview" or "apply"), "key" and "appId" (strings), and for "apply" also "selected".';
export const SELECTED_INVALID_ERROR = `"selected" must be a list of 1 to ${MAX_SELECTED} distinct Row IDs (letters, digits, "_" and "-", at most 64 characters each).`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates a request body. App Id and key go through the push's parser, so
 * their messages and trimming are the same. Error messages never echo any
 * part of the body.
 */
export function parseAppSheetRemoveRequest(
  body: unknown,
): { ok: true; request: AppSheetRemoveRequest } | { ok: false; error: string } {
  if (!isPlainObject(body)) return { ok: false, error: REMOVE_REQUEST_SHAPE_ERROR };
  const { selected, ...rest } = body;
  const hasSelected = Object.prototype.hasOwnProperty.call(body, "selected");
  if ((rest.mode === "apply") !== hasSelected) return { ok: false, error: REMOVE_REQUEST_SHAPE_ERROR };

  const parsed = parseAppSheetPushRequest(rest);
  if (!parsed.ok) return { ok: false, error: parsed.error === REQUEST_SHAPE_ERROR ? REMOVE_REQUEST_SHAPE_ERROR : parsed.error };
  const { key, appId } = parsed.request;
  if (parsed.request.mode === "preview") return { ok: true, request: { mode: "preview", key, appId } };

  try {
    assertSelected(selected);
  } catch {
    return { ok: false, error: SELECTED_INVALID_ERROR };
  }
  return { ok: true, request: { mode: "apply", key, appId, selected: [...selected] } };
}

export type AppSheetRemovePreviewBody = { mode: "preview" } & RemovalPreview;
export type AppSheetRemoveApplyBody = { mode: "apply" } & RemovalResult;
export type AppSheetRemoveErrorBody = { error: string };
