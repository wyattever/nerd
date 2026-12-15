// frontend/lib/server/appsheet-push-http.ts
/**
 * The I/O edge of the AppSheet push: the real HTTP call injected into
 * lib/server/appsheet-push.ts, plus the request parsing and response body
 * types of POST /api/local/appsheet-push (the dialog imports the types with
 * `import type` only).
 *
 * The AppSheet App Id and API key arrive in the request body and live only
 * in the closure createAppSheetCall returns. The key is sent only as the
 * ApplicationAccessKey header and the App Id only in the AppSheet request
 * path. No error message, return value or log line built here contains the
 * key, the App Id, the request URL or the request headers; response text
 * quoted in an error is scrubbed of both as a backstop.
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

function scrub(text: string, ...secrets: string[]): string {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join("[redacted]");
  return out;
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
      throw new AppSheetHttpError(`${label}: HTTP ${status}: ${scrub(detailText, key, appId).slice(0, DETAIL_LIMIT)}`, status);
    }
    if (Array.isArray(data)) return data as AppSheetResultRow[];
    if (isPlainObject(data) && Array.isArray(data.Rows)) return data.Rows as AppSheetResultRow[];
    return [];
  };
}

/** AppSheet answers an unknown App Id with HTTP 400 and this detail, not a 404. */
const APP_NOT_FOUND_DETAIL = /App with id .* not found/i;

/**
 * Replaces a 403, a 404, or a 400 whose detail says the app was not found
 * with a message that says what to do about it, keeping the status. Other
 * failures keep the adapter's own message. The adapter has already scrubbed
 * the App Id from the detail, so the match never needs it.
 */
export function withStatusMessages(call: AppSheetCall): AppSheetCall {
  return async (...args) => {
    try {
      return await call(...args);
    } catch (err) {
      if (err instanceof AppSheetHttpError && err.status === 403) throw new AppSheetHttpError(KEY_REJECTED_ERROR, 403);
      if (err instanceof AppSheetHttpError && err.status === 404) throw new AppSheetHttpError(APP_NOT_FOUND_ERROR, 404);
      if (err instanceof AppSheetHttpError && err.status === 400 && APP_NOT_FOUND_DETAIL.test(err.message)) {
        throw new AppSheetHttpError(APP_NOT_FOUND_ERROR, 400);
      }
      throw err;
    }
  };
}

// --- Route request and response -------------------------------------------

export type AppSheetPushMode = "preview" | "apply";

export interface AppSheetPushRequest {
  mode: AppSheetPushMode;
  key: string;
  appId: string;
}

export const REQUEST_SHAPE_ERROR =
  'The request must be a JSON object with exactly "mode" ("preview" or "apply"), "key" (a string) and "appId" (a string).';
export const KEY_EMPTY_ERROR = "Enter the AppSheet API key.";
export const APP_ID_EMPTY_ERROR = "Enter the AppSheet App Id.";
export const APP_ID_INVALID_ERROR = "The App Id may contain only letters, digits and hyphens.";
export const KEY_REJECTED_ERROR =
  "AppSheet rejected the request (HTTP 403). Check that the key belongs to the app whose App Id you entered.";
export const APP_NOT_FOUND_ERROR = "AppSheet could not find that app (HTTP 404). Check the App Id.";

const APP_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const REQUEST_KEYS = ["appId", "key", "mode"];

/** Validates a request body. Error messages never echo any part of it. */
export function parseAppSheetPushRequest(
  body: unknown,
): { ok: true; request: AppSheetPushRequest } | { ok: false; error: string } {
  if (!isPlainObject(body)) return { ok: false, error: REQUEST_SHAPE_ERROR };
  const keys = Object.keys(body).sort();
  if (keys.length !== REQUEST_KEYS.length || keys.some((k, i) => k !== REQUEST_KEYS[i])) {
    return { ok: false, error: REQUEST_SHAPE_ERROR };
  }
  const { mode, key, appId } = body;
  if ((mode !== "preview" && mode !== "apply") || typeof key !== "string" || typeof appId !== "string") {
    return { ok: false, error: REQUEST_SHAPE_ERROR };
  }
  const trimmedAppId = appId.trim();
  if (!trimmedAppId) return { ok: false, error: APP_ID_EMPTY_ERROR };
  if (!APP_ID_PATTERN.test(trimmedAppId)) return { ok: false, error: APP_ID_INVALID_ERROR };
  const trimmedKey = key.trim();
  if (!trimmedKey) return { ok: false, error: KEY_EMPTY_ERROR };
  return { ok: true, request: { mode, key: trimmedKey, appId: trimmedAppId } };
}

export type AppSheetPushPreviewBody = { mode: "preview"; candidatesRead: number } & AppSheetPreview;
export type AppSheetPushApplyBody = { mode: "apply"; candidatesRead: number } & AppSheetApplyResult;
export type AppSheetPushErrorBody = { error: string };
