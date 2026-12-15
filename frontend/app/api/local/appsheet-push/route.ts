// frontend/app/api/local/appsheet-push/route.ts
/**
 * Push saved Candidates to the AppSheet app the user names. POST
 * { mode, key, appId }: "preview" identifies the target app, checks its
 * columns and which Candidates are already in it; "apply" adds only the
 * ones that are not. Reads the stored "candidate" document (no Firestore
 * writes) and calls AppSheet through lib/server/appsheet-push-http.ts.
 *
 * Every decision lives in lib/server/appsheet-push.ts; this handler only
 * authenticates, parses, reads and responds.
 *
 * The key and App Id are used for this request only. Neither is ever
 * logged, echoed or stored; the App Id appears only in the AppSheet request
 * path (the preview returns its last 6 characters), the key only in the
 * request header, and the request body is never logged. An AppSheet
 * failure during apply is a 200 with ok:false (the run happened, and the
 * body lists every Row ID created before the stop).
 */

import { assertSession } from "@/lib/server/session";
import { DocumentNotFoundError, readRaw } from "@/lib/server/documents";
import {
  buildAppSheetPayload,
  runAppSheetPush,
  type AppSheetCandidateInput,
  type AppSheetEntry,
} from "@/lib/server/appsheet-push";
import {
  createAppSheetCall,
  parseAppSheetPushRequest,
  withStatusMessages,
  type AppSheetPushApplyBody,
  type AppSheetPushPreviewBody,
} from "@/lib/server/appsheet-push-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KIND = "candidate";
const PAUSE_MS = 400;

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function POST(request: Request): Promise<Response> {
  const gate = await assertSession();
  if ("response" in gate) return gate.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Request body is not valid JSON." }, 400);
  }

  const parsed = parseAppSheetPushRequest(body);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400);
  }
  const { mode, key, appId } = parsed.request;

  let data: string;
  try {
    ({ data } = await readRaw(KIND));
  } catch (err) {
    if (err instanceof DocumentNotFoundError) {
      return jsonResponse({ error: `The "${KIND}" document has not been initialized in this database.` }, 503);
    }
    throw err;
  }
  const doc = JSON.parse(data) as unknown;
  const records = isPlainObject(doc) && Array.isArray(doc.products) ? (doc.products as AppSheetCandidateInput[]) : null;
  if (records === null) {
    return jsonResponse({ error: `The "${KIND}" document has no products array.` }, 500);
  }

  let entries: AppSheetEntry[];
  try {
    entries = buildAppSheetPayload(records, new Date());
  } catch (err) {
    // The builder's messages name no record contents beyond "a candidate has no product_name".
    return jsonResponse({ error: err instanceof Error ? err.message : "The stored Candidates could not be converted." }, 422);
  }

  const options = {
    entries,
    appId,
    call: withStatusMessages(createAppSheetCall({ appId, key })),
    sleep,
    pauseMs: PAUSE_MS,
  };

  if (mode === "preview") {
    try {
      const preview = await runAppSheetPush({ mode: "preview", ...options });
      console.info(`[appsheet-push] mode=preview ok=true candidates=${records.length} toAdd=${preview.toAdd.length}`);
      const responseBody: AppSheetPushPreviewBody = { mode: "preview", candidatesRead: records.length, ...preview };
      return jsonResponse(responseBody, 200);
    } catch (err) {
      console.info(`[appsheet-push] mode=preview ok=false candidates=${records.length}`);
      return jsonResponse({ error: err instanceof Error ? err.message : "The AppSheet check failed." }, 502);
    }
  }

  const result = await runAppSheetPush({ mode: "apply", ...options });
  console.info(
    `[appsheet-push] mode=apply ok=${result.ok} candidates=${records.length} created=${result.created.length}` +
      (result.ok ? ` added=${result.added.length} listMismatches=${result.listMismatches.length}` : ""),
  );
  const responseBody: AppSheetPushApplyBody = { mode: "apply", candidatesRead: records.length, ...result };
  return jsonResponse(responseBody, 200);
}
