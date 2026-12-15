// frontend/app/api/local/appsheet-remove/route.ts
/**
 * Remove NERD-pushed Candidates from the AppSheet app the user names. POST
 * { mode: "preview", appId, key } lists the products NERD pushed that are
 * still at Status Candidate; { mode: "apply", appId, key, selected } deletes
 * each selected product with its child rows, re-checking eligibility just
 * before each delete. Reads and writes nothing in NERD (no Firestore).
 *
 * Every decision lives in lib/server/appsheet-remove.ts; this handler only
 * authenticates, parses and responds. Same key and App Id rules as
 * /api/local/appsheet-push: used for this request only, never logged,
 * echoed or stored; the request body is never logged, and log lines carry
 * counts only. An AppSheet failure during apply is a 200 with ok:false (the
 * body lists every row deleted before the stop).
 */

import { assertSession } from "@/lib/server/session";
import { createAppSheetCall, withStatusMessages } from "@/lib/server/appsheet-push-http";
import {
  applyRemoval,
  parseAppSheetRemoveRequest,
  previewRemoval,
  type AppSheetRemoveApplyBody,
  type AppSheetRemovePreviewBody,
} from "@/lib/server/appsheet-remove";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAUSE_MS = 400;

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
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

  const parsed = parseAppSheetRemoveRequest(body);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400);
  }
  const req = parsed.request;
  const options = {
    appId: req.appId,
    call: withStatusMessages(createAppSheetCall({ appId: req.appId, key: req.key })),
    sleep,
    pauseMs: PAUSE_MS,
  };

  if (req.mode === "preview") {
    try {
      const preview = await previewRemoval(options);
      console.info(
        `[appsheet-remove] mode=preview ok=true productRows=${preview.target.productRows} removable=${preview.removable.length}`,
      );
      const responseBody: AppSheetRemovePreviewBody = { mode: "preview", ...preview };
      return jsonResponse(responseBody, 200);
    } catch (err) {
      console.info("[appsheet-remove] mode=preview ok=false");
      return jsonResponse({ error: err instanceof Error ? err.message : "The AppSheet check failed." }, 502);
    }
  }

  const result = await applyRemoval({ ...options, selected: req.selected });
  console.info(
    `[appsheet-remove] mode=apply ok=${result.ok} selected=${req.selected.length} deleted=${result.deleted.length} skipped=${result.skipped.length}` +
      (result.ok ? ` removed=${result.removed.length} stillPresent=${result.stillPresent.length}` : ""),
  );
  const responseBody: AppSheetRemoveApplyBody = { mode: "apply", ...result };
  return jsonResponse(responseBody, 200);
}
