// frontend/lib/appsheet-dialog.ts
/**
 * Constants and helpers shared by the AppSheet dialogs
 * (components/AppSheetPushModal.tsx and components/RemovePushedModal.tsx).
 * Client-safe: no server imports.
 */

// Mirrors the private class constants in ImportCandidatesModal.tsx; keep in step.
export const FOCUS_RING = "focus:outline-none focus:ring-2 focus:ring-blue-700 focus:ring-offset-2";
export const SECONDARY_BUTTON =
  `rounded border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 ${FOCUS_RING} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
export const PRIMARY_BUTTON =
  `rounded border border-transparent bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 ${FOCUS_RING} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
export const DESTRUCTIVE_BUTTON =
  `rounded border border-transparent bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 ${FOCUS_RING} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;

// Mirror KEY_EMPTY_ERROR, APP_ID_EMPTY_ERROR, APP_ID_INVALID_ERROR and the
// App Id pattern in lib/server/appsheet-push-http.ts (server-only, so not
// importable here); keep in step. The server checks again.
export const KEY_EMPTY = "Enter the AppSheet API key.";
export const APP_ID_EMPTY = "Enter the AppSheet App Id.";
export const APP_ID_INVALID = "The App Id may contain only letters, digits and hyphens.";
const APP_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export type CredentialField = "appId" | "key";

/** Client-side check of the two fields, in the order the user meets them. */
export function credentialError(appId: string, key: string): { field: CredentialField; message: string } | null {
  const trimmedAppId = appId.trim();
  if (!trimmedAppId) return { field: "appId", message: APP_ID_EMPTY };
  if (!APP_ID_PATTERN.test(trimmedAppId)) return { field: "appId", message: APP_ID_INVALID };
  if (!key.trim()) return { field: "key", message: KEY_EMPTY };
  return null;
}

/** Which field a server 400 message is about. */
export function fieldForServerError(message: string): CredentialField {
  return message === APP_ID_EMPTY || message === APP_ID_INVALID ? "appId" : "key";
}

export type Outcome =
  | { kind: "json"; status: number; body: unknown }
  | { kind: "not-json"; status: number }
  | { kind: "network"; message: string };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** POSTs JSON to an AppSheet route. The body is read as text and parsed
 *  here, so a bare non-JSON response (e.g. a 500 page) is reported, not thrown. */
export async function postJson(endpoint: string, payload: unknown): Promise<Outcome> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    text = await response.text();
  } catch (err) {
    return { kind: "network", message: err instanceof Error ? err.message : String(err) };
  }
  try {
    return { kind: "json", status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return { kind: "not-json", status: response.status };
  }
}

/** The alert text for any outcome that is not the expected success. */
export function errorMessage(outcome: Outcome, suffix: string, sessionExpired: string): string {
  if (outcome.kind === "network") return `The server could not be reached (${outcome.message}). ${suffix}`;
  if (outcome.status === 401) return sessionExpired;
  if (outcome.kind === "json" && isPlainObject(outcome.body) && typeof outcome.body.error === "string") {
    return outcome.body.error;
  }
  return `The server returned an unexpected response (status ${outcome.status}). ${suffix}`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function childCounts(c: { acr: number; res: number; sup: number }): string {
  return `${plural(c.acr, "ACR", "ACRs")}, ${plural(c.res, "resource", "resources")}, ${plural(c.sup, "support contact", "support contacts")}`;
}
