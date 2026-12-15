// frontend/lib/server/appsheet-push-http.ts
/**
 * The I/O edge of the AppSheet push: the real HTTP call injected into
 * lib/server/appsheet-push.ts, plus the request parsing and response body
 * types of POST /api/local/appsheet-push (the dialog imports the types with
 * `import type` only).
 *
 * The AppSheet API key arrives in the request body and lives only in the
 * closure createAppSheetCall returns. It is sent only as the
 * ApplicationAccessKey header. No error message, return value or log line
 * built here contains the key, the request URL or the request headers;
 * response text quoted in an error is scrubbed of the key as a backstop.
 *
 * Response handling matches call() in .scratch/appsheet-load/appsheet_load.py:
 * an empty body is {}, a non-JSON body is an error, a non-200 status is an
 * error carrying at most 300 characters of the response's detail, a JSON
 * array is the rows, otherwise the "Rows" property or [].
 */

import "server-only";
import type {
  AppSheetApplyResult,
  AppSheetCall,
  AppSheetPreview,
  AppSheetResultRow,
} from "./appsheet-push";

export const APPSHEET_BASE_URL = "https://www.appsheet.com";
export const DEFAULT_APPSHEET_TIMEOUT_MS = 60_000;
const DETAIL_LIMIT = 300;

/** A non-200 response from AppSheet. `status` lets the route recognise a rejected key. */
export class AppSheetHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AppSheetHttpError";
    this.status = status;
  }
}

export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ status: number; text: () => Promise<string> }>;

export interface CreateAppSheetCallOptions {
  appId: string;
  key: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scrub(text: string, key: string): string {
  return key ? text.split(key).join("[redacted]") : text;
}

/** An AppSheetCall that POSTs one Action to the AppSheet REST API (v2). */
export function createAppSheetCall({
  appId,
  key,
  fetchImpl = fetch as unknown as FetchLike,
  timeoutMs = DEFAULT_APPSHEET_TIMEOUT_MS,
}: CreateAppSheetCallOptions): AppSheetCall {
  if (typeof appId !== "string" || !appId) throw new Error("AppSheet call: the app id is missing.");
  if (typeof key !== "string" || !key) throw new Error("AppSheet call: the API key is missing.");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("AppSheet call: the timeout must be a positive number.");

  return async (table, action, rows, properties) => {
    const label = `${table} ${action}`;
    const url = `${APPSHEET_BASE_URL}/api/v2/apps/${encodeURIComponent(appId)}/tables/${encodeURIComponent(table)}/Action`;
    const body = JSON.stringify({ Action: action, Properties: { Locale: "en-US", ...properties }, Rows: rows });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    let status: number;
    let text: string;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { ApplicationAccessKey: key, "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
      status = response.status;
      text = await response.text();
    } catch {
      // The underlying error can carry the URL; it is deliberately not quoted.
      throw new Error(timedOut ? `${label}: timed out after ${timeoutMs} ms` : `${label}: network error`);
    } finally {
      clearTimeout(timer);
    }

    let data: unknown;
    try {
      data = text.trim() ? (JSON.parse(text) as unknown) : {};
    } catch {
      throw new AppSheetHttpError(`${label}: HTTP ${status}, the response was not JSON`, status);
    }
    if (status !== 200) {
      const detail = isPlainObject(data) && data.detail ? data.detail : data;
      const detailText = typeof detail === "string" ? detail : JSON.stringify(detail);
      throw new AppSheetHttpError(`${label}: HTTP ${status}: ${scrub(detailText, key).slice(0, DETAIL_LIMIT)}`, status);
    }
    if (Array.isArray(data)) return data as AppSheetResultRow[];
    if (isPlainObject(data) && Array.isArray(data.Rows)) return data.Rows as AppSheetResultRow[];
    return [];
  };
}

// --- Route request and response -------------------------------------------

export type AppSheetPushMode = "preview" | "apply";

export interface AppSheetPushRequest {
  mode: AppSheetPushMode;
  key: string;
}

export const REQUEST_SHAPE_ERROR = 'The request must be a JSON object with exactly "mode" ("preview" or "apply") and "key" (a string).';
export const KEY_EMPTY_ERROR = "Enter the AppSheet copy API key.";
export const KEY_REJECTED_ERROR = "AppSheet rejected the key (HTTP 403). Check that it is the copy app's key.";

/** Validates a request body. Error messages never echo any part of it. */
export function parseAppSheetPushRequest(
  body: unknown,
): { ok: true; request: AppSheetPushRequest } | { ok: false; error: string } {
  if (!isPlainObject(body)) return { ok: false, error: REQUEST_SHAPE_ERROR };
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes("mode") || !keys.includes("key")) {
    return { ok: false, error: REQUEST_SHAPE_ERROR };
  }
  const { mode, key } = body;
  if ((mode !== "preview" && mode !== "apply") || typeof key !== "string") {
    return { ok: false, error: REQUEST_SHAPE_ERROR };
  }
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, error: KEY_EMPTY_ERROR };
  return { ok: true, request: { mode, key: trimmed } };
}

export type AppSheetPushPreviewBody = { mode: "preview"; candidatesRead: number } & AppSheetPreview;
export type AppSheetPushApplyBody = { mode: "apply"; candidatesRead: number } & AppSheetApplyResult;
export type AppSheetPushErrorBody = { error: string };
