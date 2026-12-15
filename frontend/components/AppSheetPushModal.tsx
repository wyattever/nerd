// frontend/components/AppSheetPushModal.tsx
"use client";

/**
 * "Push to AppSheet" dialog for /editor/candidates. Takes the target
 * app's App Id and API key, identifies the app, checks its columns and
 * which saved Candidates are already in it (POST /api/local/appsheet-push,
 * mode "preview"), then adds only the new ones (mode "apply"). Every
 * decision lives server-side in lib/server/appsheet-push.ts; response types
 * come from lib/server/appsheet-push-http.ts as `import type` only.
 *
 * Steps (one phase value):
 *   key       --Check-->   checking
 *   checking  --200-->     preview (focus moves to the results heading)
 *             --error-->   key (message in the alert region, fields kept)
 *   preview   --Push-->    pushing (only when the column check passed)
 *             --Back-->    key (focus to the App Id field)
 *   pushing   --200-->     done, ok or not (focus moves to the result heading)
 *             --error-->   preview (message in the alert region)
 *   done      --Close-->   closed
 *
 * The App Id and key live only in this component's state: they are sent
 * in the POST body and nowhere else, never stored, and reset on close (the
 * key cleared, the App Id back to the default; the dialog also unmounts on
 * close, so every open starts that way).
 *
 * The App Id field starts at DEFAULT_APPSHEET_APP_ID (lib/appsheet-defaults.ts,
 * the AppSheet test copy) and stays editable; the key field always starts
 * empty. Both fields carry non-credential names, autocomplete="off" (App Id)
 * or "new-password" (key), and data-1p-ignore / data-lpignore, so browsers
 * and password managers do not treat the pair as a login form and fill it.
 *
 * Dialog, focus and busy-state patterns follow ImportCandidatesModal.tsx:
 * a native <dialog> opened with showModal and named by aria-labelledby;
 * status and alert regions rendered before they are filled; while pushing,
 * buttons carry aria-disabled (not disabled, which would drop focus to
 * <body>) and their handlers do nothing; Escape is blocked by a "cancel"
 * listener and every close request is guarded by the same check. The native
 * "close" event is the single exit. Focus returns to the element that had
 * focus when the dialog opened.
 *
 * The only animation is the busy dots after the status text, shown only
 * while checking and pushing: an essential loading indicator under WCAG
 * 2.2.2. The dots are aria-hidden (the status region announces the text
 * once; the animation is CSS opacity, so nothing changes in the DOM per
 * frame) and static under prefers-reduced-motion (.busy-dots in
 * app/globals.css).
 */

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { CreatedRow, ListMismatch, TableColumnCheck } from "@/lib/server/appsheet-push";
import type { AppSheetPushApplyBody, AppSheetPushPreviewBody } from "@/lib/server/appsheet-push-http";
import { DEFAULT_APPSHEET_APP_ID } from "@/lib/appsheet-defaults";

// Mirrors the private class constants in ImportCandidatesModal.tsx; keep in step.
const FOCUS_RING = "focus:outline-none focus:ring-2 focus:ring-blue-700 focus:ring-offset-2";
const SECONDARY_BUTTON =
  `rounded border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 ${FOCUS_RING} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
const PRIMARY_BUTTON =
  `rounded border border-transparent bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 ${FOCUS_RING} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;

const ENDPOINT = "/api/local/appsheet-push";
const SESSION_EXPIRED = "Your session has expired. Sign in again; nothing was pushed.";
// Mirror KEY_EMPTY_ERROR, APP_ID_EMPTY_ERROR, APP_ID_INVALID_ERROR and the
// App Id pattern in lib/server/appsheet-push-http.ts (server-only, so not
// importable here); keep in step. The server checks again.
const KEY_EMPTY = "Enter the AppSheet API key.";
const APP_ID_EMPTY = "Enter the AppSheet App Id.";
const APP_ID_INVALID = "The App Id may contain only letters, digits and hyphens.";
const APP_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

type Phase = "key" | "checking" | "preview" | "pushing" | "done";
type Field = "appId" | "key";
type FocusTarget = { id: number; target: Field | "preview" | "done" };

interface AppSheetPushModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type Outcome =
  | { kind: "json"; status: number; body: unknown }
  | { kind: "not-json"; status: number }
  | { kind: "network"; message: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPreviewBody(value: unknown): value is AppSheetPushPreviewBody {
  return (
    isPlainObject(value) &&
    value.mode === "preview" &&
    typeof value.candidatesRead === "number" &&
    Array.isArray(value.toAdd) &&
    Array.isArray(value.skippedByName) &&
    Array.isArray(value.skippedByWebsite) &&
    Array.isArray(value.partial) &&
    isPlainObject(value.target) &&
    typeof value.target.appIdTail === "string" &&
    typeof value.target.productRows === "number" &&
    Array.isArray(value.target.statusCounts) &&
    Array.isArray(value.columns) &&
    Array.isArray(value.columnProblems)
  );
}

function isApplyBody(value: unknown): value is AppSheetPushApplyBody {
  return isPlainObject(value) && value.mode === "apply" && typeof value.ok === "boolean" && Array.isArray(value.created);
}

/** POSTs to the push route. The body is read as text and parsed here, so a
 *  bare non-JSON response (e.g. a 500 page) is reported, not thrown. */
async function postPush(payload: { mode: "preview" | "apply"; key: string; appId: string }): Promise<Outcome> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(ENDPOINT, {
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
function errorMessage(outcome: Outcome, suffix: string): string {
  if (outcome.kind === "network") return `The server could not be reached (${outcome.message}). ${suffix}`;
  if (outcome.status === 401) return SESSION_EXPIRED;
  if (outcome.kind === "json" && isPlainObject(outcome.body) && typeof outcome.body.error === "string") {
    return outcome.body.error;
  }
  return `The server returned an unexpected response (status ${outcome.status}). ${suffix}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function childCounts(c: { acr: number; res: number; sup: number }): string {
  return `${plural(c.acr, "ACR", "ACRs")}, ${plural(c.res, "resource", "resources")}, ${plural(c.sup, "support contact", "support contacts")}`;
}

function mismatchText(m: ListMismatch): string {
  if (m.missing || m.got === null) return `${m.name}: the product row was not found after the push.`;
  return `${m.name}: expected ${childCounts(m.expected)}; the app's lists show ${childCounts(m.got)}.`;
}

function columnText(c: TableColumnCheck): string {
  const rows = plural(c.rows, "row", "rows");
  if (!c.required) return `${c.table}: ${rows}; not written by this push.`;
  if (!c.verifiable) return `${c.table}: cannot verify columns (no rows).`;
  if (c.missing.length) return `${c.table}: ${rows}; missing columns ${c.missing.join(", ")}.`;
  return `${c.table}: ${rows}; every column the push writes is present.`;
}

export function AppSheetPushModal({ isOpen, onClose }: AppSheetPushModalProps) {
  if (!isOpen) return null;
  // Mounted fresh on every open, so each open starts with the default App Id and an empty key.
  return <AppSheetPushDialog onClose={onClose} />;
}

function AppSheetPushDialog({ onClose }: Omit<AppSheetPushModalProps, "isOpen">) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const appIdRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const previewHeadingRef = useRef<HTMLHeadingElement>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const nextIdRef = useRef(1);

  const [phase, setPhase] = useState<Phase>("key");
  const phaseRef = useRef<Phase>(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const [appId, setAppId] = useState(DEFAULT_APPSHEET_APP_ID);
  const [key, setKey] = useState("");
  const [preview, setPreview] = useState<AppSheetPushPreviewBody | null>(null);
  const [result, setResult] = useState<AppSheetPushApplyBody | null>(null);
  const [alertText, setAlertText] = useState("");
  /** The field the alert text is about, if any (aria-invalid, aria-describedby). */
  const [invalidField, setInvalidField] = useState<Field | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);

  const baseId = useId();
  const titleId = `${baseId}-title`;
  const appIdId = `${baseId}-app-id`;
  const keyId = `${baseId}-key`;
  const introId = `${baseId}-intro`;
  const helpId = `${baseId}-help`;
  const alertId = `${baseId}-alert`;

  const moveFocus = useCallback((target: FocusTarget["target"]) => {
    setFocusTarget({ id: nextIdRef.current++, target });
  }, []);

  // Read through a ref so a parent re-render never re-runs the open effect.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Open on mount; the native "close" event is the single exit.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Captured once: under Strict Mode's double invoke the second run would
    // otherwise record the App Id field, which already has focus.
    if (openerRef.current === null && document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement;
    }
    if (!dialog.open) dialog.showModal();
    appIdRef.current?.focus();

    const handleCancel = (event: Event) => {
      if (phaseRef.current === "pushing") event.preventDefault();
    };
    const handleClose = () => {
      setAppId(DEFAULT_APPSHEET_APP_ID);
      setKey("");
      const opener = openerRef.current;
      if (opener && opener.isConnected) opener.focus();
      onCloseRef.current();
    };
    dialog.addEventListener("cancel", handleCancel);
    dialog.addEventListener("close", handleClose);
    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("close", handleClose);
    };
  }, []);

  // Focus moves only on these explicit requests, after the target has rendered.
  useEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget.target === "appId") appIdRef.current?.focus();
    else if (focusTarget.target === "key") keyRef.current?.focus();
    else if (focusTarget.target === "preview") previewHeadingRef.current?.focus();
    else doneHeadingRef.current?.focus();
  }, [focusTarget]);

  const requestClose = useCallback(() => {
    if (phaseRef.current === "pushing") return;
    dialogRef.current?.close();
  }, []);

  const handleCheck = useCallback(async () => {
    if (phaseRef.current !== "key") return;
    const fieldError = (field: Field, message: string) => {
      setAlertText(message);
      setInvalidField(field);
      moveFocus(field);
    };
    const trimmedAppId = appId.trim();
    if (!trimmedAppId) return fieldError("appId", APP_ID_EMPTY);
    if (!APP_ID_PATTERN.test(trimmedAppId)) return fieldError("appId", APP_ID_INVALID);
    if (!key.trim()) return fieldError("key", KEY_EMPTY);
    setPhase("checking");
    setAlertText("");
    setInvalidField(null);

    const outcome = await postPush({ mode: "preview", key, appId });
    if (outcome.kind === "json" && outcome.status === 200 && isPreviewBody(outcome.body)) {
      const body = outcome.body;
      setPreview(body);
      const problems: string[] = [];
      if (body.partial.length > 0) {
        problems.push(
          `Nothing can be pushed yet. These products were pushed from NERD earlier but are incomplete in the app, which usually means that push stopped partway: ${body.partial
            .map((p) => p.name)
            .join(", ")}. Fix or remove them in AppSheet first, then check again.`,
        );
      }
      if (body.columnProblems.length > 0) {
        problems.push(["Push is blocked until the app's tables have every column the push writes.", ...body.columnProblems].join("\n"));
      }
      setAlertText(problems.join("\n\n"));
      setPhase("preview");
      moveFocus("preview");
      return;
    }
    const message = errorMessage(outcome, "Nothing was pushed.");
    setAlertText(message);
    setPhase("key");
    if (outcome.kind === "json" && outcome.status === 400) {
      const field: Field = message === APP_ID_EMPTY || message === APP_ID_INVALID ? "appId" : "key";
      setInvalidField(field);
      moveFocus(field);
    }
  }, [appId, key, moveFocus]);

  const handleBack = useCallback(() => {
    if (phaseRef.current !== "preview") return;
    setPreview(null);
    setAlertText("");
    setPhase("key");
    moveFocus("appId");
  }, [moveFocus]);

  const handlePush = useCallback(async () => {
    if (phaseRef.current !== "preview" || preview === null) return;
    if (preview.partial.length > 0 || preview.columnProblems.length > 0 || preview.toAdd.length === 0) return;
    setPhase("pushing");
    setAlertText("");

    // Never aborted: a push in flight must be allowed to finish.
    const outcome = await postPush({ mode: "apply", key, appId });
    if (outcome.kind === "json" && outcome.status === 200 && isApplyBody(outcome.body)) {
      const body = outcome.body;
      setResult(body);
      if (!body.ok) setAlertText(body.error);
      setPhase("done");
      moveFocus("done");
      return;
    }
    setAlertText(
      errorMessage(outcome, "Some rows may have been added; check again before pushing, so existing products are skipped."),
    );
    setPhase("preview");
  }, [preview, key, appId, moveFocus]);

  // --- Derived view ---------------------------------------------------------

  const isChecking = phase === "checking";
  const isPushing = phase === "pushing";
  const showKey = phase === "key" || phase === "checking";
  const showPreview = (phase === "preview" || phase === "pushing") && preview !== null;
  const showDone = phase === "done" && result !== null;
  const canPush =
    preview !== null && preview.partial.length === 0 && preview.columnProblems.length === 0 && preview.toAdd.length > 0;

  let statusText = "";
  if (isChecking) statusText = "Checking the AppSheet app";
  else if (isPushing && preview) {
    statusText = `Pushing ${plural(preview.toAdd.length, "Candidate", "Candidates")} to AppSheet. This can take a minute.`;
  } else if (showPreview && preview) {
    statusText = `${plural(preview.candidatesRead, "candidate", "candidates")} read; ${preview.toAdd.length} to add.`;
  } else if (showDone && result && result.ok) {
    statusText = `Pushed ${plural(result.added.length, "Candidate", "Candidates")} to AppSheet.`;
  } else if (showDone && result && !result.ok) {
    statusText = `The push stopped. ${plural(result.created.length, "row was", "rows were")} created before the stop.`;
  }

  const describedBy = (field: Field) =>
    [introId, helpId, invalidField === field && alertText ? alertId : null].filter(Boolean).join(" ");
  const onEnterCheck = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!isChecking) void handleCheck();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="w-full max-w-3xl rounded-lg border border-gray-200 bg-white p-6 shadow-xl backdrop:bg-gray-900/45"
    >
      <h2 id={titleId} className="mb-3 text-lg font-bold text-gray-900">
        Push to AppSheet
      </h2>

      {showKey && (
        <div className="flex flex-col gap-1">
          <p id={introId} className="mb-1 text-sm text-gray-600">
            Pushes the saved Candidates in NERD to the AppSheet app you choose. Only products not already in that app are added.
            Unsaved edits are not included.
          </p>
          <p id={helpId} className="mb-2 text-sm text-gray-600">
            The App Id and key decide which AppSheet app receives the push. Both are in that app&apos;s Settings &gt; Integrations.
          </p>
          <label htmlFor={appIdId} className="text-sm font-medium text-gray-700">
            AppSheet App Id
          </label>
          <input
            id={appIdId}
            ref={appIdRef}
            name="appsheet-app-id"
            type="text"
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            required
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            onKeyDown={onEnterCheck}
            aria-describedby={describedBy("appId")}
            aria-invalid={invalidField === "appId" ? "true" : undefined}
            className={`mb-2 w-full rounded border border-gray-400 p-2 font-mono text-sm text-gray-900 ${FOCUS_RING}`}
          />
          <label htmlFor={keyId} className="text-sm font-medium text-gray-700">
            AppSheet API key
          </label>
          <input
            id={keyId}
            ref={keyRef}
            name="appsheet-api-key"
            type="password"
            autoComplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            required
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={onEnterCheck}
            aria-describedby={describedBy("key")}
            aria-invalid={invalidField === "key" ? "true" : undefined}
            className={`w-full rounded border border-gray-400 p-2 font-mono text-sm text-gray-900 ${FOCUS_RING}`}
          />
        </div>
      )}

      {/* The busy dots sit beside the status region, not inside it, so the
          live region's content is exactly statusText. */}
      <div className="mt-2 flex flex-wrap items-center gap-x-2">
        <p role="status" aria-live="polite" className="min-h-[1.25rem] text-sm text-gray-600">
          {statusText}
        </p>
        {(isChecking || isPushing) && (
          <span aria-hidden="true" className="busy-dots inline-flex items-center gap-1.5 text-gray-600">
            <span className="h-3 w-3 rounded-full bg-current" />
            <span className="h-3 w-3 rounded-full bg-current" />
            <span className="h-3 w-3 rounded-full bg-current" />
          </span>
        )}
      </div>
      <p id={alertId} role="alert" className="min-h-[1.25rem] whitespace-pre-line text-sm font-semibold text-red-700">
        {alertText}
      </p>

      {showPreview && preview && (
        <section aria-labelledby={`${baseId}-preview-title`} className="mt-2 text-sm text-gray-900">
          <h3
            id={`${baseId}-preview-title`}
            ref={previewHeadingRef}
            tabIndex={-1}
            className={`mb-2 text-base font-bold ${FOCUS_RING}`}
          >
            Check results
          </h3>
          <h4 className="mb-1 font-bold">Target app</h4>
          <ul className="mb-3 list-disc space-y-1 pl-5">
            <li>App: …{preview.target.appIdTail}</li>
            <li>Product rows in the app: {preview.target.productRows}</li>
            <li>
              Status values in use:{" "}
              {preview.target.statusCounts.length === 0
                ? "none"
                : preview.target.statusCounts.map((c) => `${c.value} (${c.count})`).join(", ")}
            </li>
          </ul>
          <h4 className="mb-1 font-bold">Column check</h4>
          <ul className="mb-3 list-disc space-y-1 pl-5">
            {preview.columns.map((c) => (
              <li key={c.table}>{columnText(c)}</li>
            ))}
          </ul>
          <h4 className="mb-1 font-bold">Candidates</h4>
          <ul className="mb-3 list-disc space-y-1 pl-5">
            <li>Candidates read: {preview.candidatesRead}</li>
            <li>To add: {preview.toAdd.length}</li>
            <li>Already in the app by name: {preview.skippedByName.length}</li>
            <li>Already in the app by website: {preview.skippedByWebsite.length}</li>
            <li>Incomplete in the app: {preview.partial.length}</li>
          </ul>

          {preview.partial.length === 0 && preview.toAdd.length === 0 && <p className="mb-3 font-semibold">Nothing new to push.</p>}

          {preview.toAdd.length > 0 && (
            <>
              <h4 className="mb-1 font-bold">To add</h4>
              <ul className="mb-3 list-disc space-y-1 pl-5">
                {preview.toAdd.map((t, i) => (
                  <li key={`${i}-${t.name}`}>
                    {t.name}: {childCounts(t)}
                  </li>
                ))}
              </ul>
            </>
          )}

          {preview.skippedByWebsite.length > 0 && (
            <>
              <h4 className="mb-1 font-bold">Skipped: same website as a product in the app</h4>
              <ul className="mb-3 list-disc space-y-1 pl-5">
                {preview.skippedByWebsite.map((s, i) => (
                  <li key={`${i}-${s.name}`}>
                    {s.name} matches “{s.existing}”
                  </li>
                ))}
              </ul>
            </>
          )}

          {preview.skippedByName.length > 0 && (
            <>
              <h4 className="mb-1 font-bold">Skipped: already in the app by name</h4>
              <p className="mb-1">{plural(preview.skippedByName.length, "product", "products")}.</p>
              <details className="mb-3">
                <summary className={`cursor-pointer rounded ${FOCUS_RING}`}>Show names</summary>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {preview.skippedByName.map((n, i) => (
                    <li key={`${i}-${n}`}>{n}</li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </section>
      )}

      {showDone && result && (
        <section aria-labelledby={`${baseId}-done-title`} className="mt-2 text-sm text-gray-900">
          <h3 id={`${baseId}-done-title`} ref={doneHeadingRef} tabIndex={-1} className={`mb-2 text-base font-bold ${FOCUS_RING}`}>
            Push result
          </h3>
          {result.ok ? (
            <>
              {result.added.length > 0 && (
                <>
                  <h4 className="mb-1 font-bold">Added</h4>
                  <ul className="mb-3 list-disc space-y-1 pl-5">
                    {result.added.map((a) => (
                      <li key={a.rowId}>
                        {a.name}: {childCounts(a)}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {result.listMismatches.length > 0 && (
                <>
                  <h4 className="mb-1 font-bold text-amber-800">Warning: check these products in AppSheet</h4>
                  <ul className="mb-3 list-disc space-y-1 pl-5">
                    {result.listMismatches.map((m) => (
                      <li key={m.rowId}>{mismatchText(m)}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <p className="mb-3">{plural(result.created.length, "row was", "rows were")} created before the stop.</p>
          )}
          <details className="mb-1">
            <summary className={`cursor-pointer rounded ${FOCUS_RING}`}>Row IDs created ({result.created.length})</summary>
            {result.created.length === 0 ? (
              <p className="mt-1">No rows were created.</p>
            ) : (
              <table className="mt-1 w-full border-collapse text-left">
                <caption className="sr-only">Rows created in AppSheet</caption>
                <thead className="bg-gray-50">
                  <tr>
                    <th scope="col" className="border-b border-gray-300 px-2 py-1 font-semibold">Table</th>
                    <th scope="col" className="border-b border-gray-300 px-2 py-1 font-semibold">Row ID</th>
                    <th scope="col" className="border-b border-gray-300 px-2 py-1 font-semibold">Product</th>
                  </tr>
                </thead>
                <tbody>
                  {result.created.map((c: CreatedRow) => (
                    <tr key={`${c.table}-${c.rowId}`}>
                      <td className="border-b border-gray-200 px-2 py-1">{c.table}</td>
                      <td className="break-all border-b border-gray-200 px-2 py-1 font-mono text-xs">{c.rowId}</td>
                      <td className="border-b border-gray-200 px-2 py-1">{c.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>
        </section>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-3">
        {showDone ? (
          <button type="button" onClick={requestClose} className={PRIMARY_BUTTON}>
            Close
          </button>
        ) : showPreview ? (
          <>
            <button
              type="button"
              onClick={isPushing ? undefined : requestClose}
              aria-disabled={isPushing ? "true" : undefined}
              className={SECONDARY_BUTTON}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={isPushing ? undefined : handleBack}
              aria-disabled={isPushing ? "true" : undefined}
              className={SECONDARY_BUTTON}
            >
              Back
            </button>
            {canPush && (
              <button
                type="button"
                onClick={isPushing ? undefined : () => void handlePush()}
                aria-disabled={isPushing ? "true" : undefined}
                className={PRIMARY_BUTTON}
              >
                Push {plural(preview?.toAdd.length ?? 0, "Candidate", "Candidates")}
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" onClick={requestClose} className={SECONDARY_BUTTON}>
              Cancel
            </button>
            <button
              type="button"
              onClick={isChecking ? undefined : () => void handleCheck()}
              aria-disabled={isChecking ? "true" : undefined}
              className={PRIMARY_BUTTON}
            >
              Check
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
