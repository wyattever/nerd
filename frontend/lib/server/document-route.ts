// frontend/lib/server/document-route.ts
/**
 * GET/POST handlers for the four ETag-guarded documents, shared by
 * app/api/local/{published,added,candidate,vendors}/route.ts. Each route
 * file keeps its own `runtime` and `dynamic` exports (Next reads those
 * statically from the route file) and passes its document key, array key
 * and validation.
 *
 * HTTP contract (unchanged from the per-route files this replaced):
 *   GET  -> 200 with the document plus a strong ETag, in both the ETag
 *           header and the body's `$etag` (a compressing proxy such as a
 *           Cloudflare tunnel can strip the header without touching the
 *           body, so every client-side reader falls back to the body value).
 *           tracking_* fields are merged in for display. 503 when the
 *           document has not been seeded.
 *   POST -> requires If-Match (428 without it); 400 for a body that is not
 *           JSON, has no array under the array key, or fails validation;
 *           413 when too large; 412 on an ETag mismatch; 200 with the new
 *           ETag on success. tracking_* is split out and written to the
 *           tracking document in the same transaction.
 *   Both -> 401 when there is no valid session (assertSession).
 *
 * Decisions carried over from the filesystem version:
 *
 * 1. Read-compare-write is ONE transaction. saveGuarded() folds the ETag
 *    comparison and the write into a single Firestore transaction, so two
 *    concurrent saves can never both pass the check and both write. See
 *    lib/server/documents.ts.
 *
 * 2. Validation runs BEFORE the ETag check, forced by (1): the comparison
 *    happens inside saveGuarded(). A save that is both stale AND invalid
 *    reports the validation problems instead of only the 412.
 *
 * 3. The gate is assertSession() from lib/server/session.ts: a Firebase
 *    session-cookie check, verified server-side and gated on the
 *    NERD_ALLOWED_EMAILS allowlist, returning 401. (It replaced the
 *    DECISION_LOG #6 local-only check, which returned a bare 404 when these
 *    routes were never meant to be reachable in production.)
 *
 * The route files keep `dynamic = "force-dynamic"` (a GET with no request
 * input can otherwise be frozen at build time, serving a stale ETag that
 * breaks every later save) and `runtime = "nodejs"` (firebase-admin cannot
 * run on Edge).
 *
 * Session and Firestore functions are passed in (see
 * document-route-deps.ts), so tests-ts/document-route.test.ts can run these
 * handlers against fakes.
 */

import "server-only";
import { DocumentNotFoundError, DocumentTooLargeError } from "./documents";
import type { DataKind, GuardedSaveResult, RawDocument, TrackingWrite } from "./documents";
import { splitTracking, mergeTracking, type TrackingRecord } from "../tracking";
import { hasBlockingError, validateProductRecord } from "../published-validate";

/** A 400 response body, or null when the records pass. */
type CheckResult = Record<string, unknown> | null;

export interface DocumentRouteOptions {
  kind: DataKind;
  arrayKey: "products" | "vendors";
  /** Runs on the posted array as received, before tracking is split out. */
  checkPosted?: (records: unknown[]) => CheckResult;
  /** Runs on the records after tracking_* has been split out. */
  checkStored?: (records: Array<Record<string, unknown>>) => CheckResult;
}

export interface DocumentRouteDeps {
  assertSession: () => Promise<{ user: { email: string } } | { response: Response }>;
  readRaw: (key: DataKind) => Promise<RawDocument>;
  readTrackingRecords: () => Promise<TrackingRecord[]>;
  saveGuarded: (params: {
    key: DataKind;
    ifMatch: string;
    bytes: string;
    actor: string;
    tracking?: TrackingWrite;
  }) => Promise<GuardedSaveResult>;
}

/** Field-by-field product validation (published, added, candidate). */
export function checkProductRecords(records: Array<Record<string, unknown>>): CheckResult {
  for (const record of records) {
    const issues = validateProductRecord(record);
    if (hasBlockingError(issues)) {
      return { error: "One or more records failed validation. No changes were written.", issues };
    }
  }
  return null;
}

/**
 * Vendor registry validation: deliberately lightweight, each entry must
 * carry a string `vendor_name`. Runs before the tracking split, which reads
 * properties and would throw on a non-object entry.
 */
export function checkVendorRecords(records: unknown[]): CheckResult {
  for (const vendor of records) {
    if (typeof (vendor as { vendor_name?: unknown })?.vendor_name !== "string") {
      return {
        error: "One or more vendor records is missing a string vendor_name. No changes were written.",
      };
    }
  }
  return null;
}

function jsonResponse(body: unknown, status: number, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extraHeaders },
  });
}

export function createDocumentRoute(options: DocumentRouteOptions, deps: DocumentRouteDeps) {
  const { kind: KIND, arrayKey: ARRAY_KEY, checkPosted, checkStored } = options;

  async function GET(): Promise<Response> {
    const gate = await deps.assertSession();
    if ("response" in gate) return gate.response;

    let data: string;
    let etag: string;
    try {
      ({ data, etag } = await deps.readRaw(KIND));
    } catch (err) {
      if (err instanceof DocumentNotFoundError) {
        // Distinct from "not authorized" and distinct from a crash: the
        // document has not been seeded. In practice this means the migration
        // has not run against this database, which is worth saying plainly
        // rather than surfacing as a 500 with a stack trace.
        return jsonResponse({ error: `The "${KIND}" document has not been initialized in this database.` }, 503);
      }
      throw err;
    }

    const parsed = JSON.parse(data) as Record<string, unknown>;
    parsed[ARRAY_KEY] = mergeTracking(
      Array.isArray(parsed[ARRAY_KEY]) ? (parsed[ARRAY_KEY] as Array<Record<string, unknown>>) : [],
      await deps.readTrackingRecords(),
    );

    // The ETag hashes the STORED bytes, which do not contain tracking -- so
    // the merge above is display-only and a later If-Match POST comparing
    // against this value can never be spuriously rejected.
    return jsonResponse({ ...parsed, $etag: etag }, 200, { ETag: etag });
  }

  async function POST(request: Request): Promise<Response> {
    const gate = await deps.assertSession();
    if ("response" in gate) return gate.response;

    const ifMatch = request.headers.get("If-Match");
    if (!ifMatch) {
      return jsonResponse({ error: "If-Match header is required." }, 428);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Request body is not valid JSON." }, 400);
    }

    const records = (body as Record<string, unknown> | null)?.[ARRAY_KEY];
    if (!Array.isArray(records)) {
      return jsonResponse({ error: `"${ARRAY_KEY}" must be an array.` }, 400);
    }

    const postedProblem = checkPosted?.(records) ?? null;
    if (postedProblem) return jsonResponse(postedProblem, 400);

    // tracking_* is persisted to its own document, never this one.
    const { records: stripped, tracking, scopeNames } = splitTracking(records as Array<Record<string, unknown>>);

    const storedProblem = checkStored?.(stripped) ?? null;
    if (storedProblem) return jsonResponse(storedProblem, 400);

    const bytes = `${JSON.stringify({ ...(body as Record<string, unknown>), [ARRAY_KEY]: stripped }, null, 2)}\n`;

    let result;
    try {
      result = await deps.saveGuarded({
        key: KIND,
        ifMatch,
        bytes,
        actor: gate.user.email,
        tracking: { scopeNames, rows: tracking },
      });
    } catch (err) {
      if (err instanceof DocumentTooLargeError) {
        return jsonResponse({ error: err.message }, 413);
      }
      throw err;
    }

    if (!result.ok) {
      return jsonResponse(
        { error: "ETag mismatch. This document has changed since your copy was read -- re-fetch before saving." },
        412,
      );
    }

    return jsonResponse({ ok: true, etag: result.etag }, 200, { ETag: result.etag });
  }

  return { GET, POST };
}
