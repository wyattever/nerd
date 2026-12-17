// frontend/components/RemovePushedModal.tsx
"use client";

/**
 * "Remove pushed Candidates" dialog for /editor/candidates. Takes the
 * target app's App Id and API key, lists the products NERD pushed to that
 * app that are still at Status Candidate (POST /api/local/appsheet-remove,
 * mode "preview"), lets the user tick some, confirms, then deletes each
 * ticked product with its child rows (mode "apply"); the server re-checks
 * each product just before deleting it. Every decision lives server-side in
 * lib/server/appsheet-remove.ts; response types come from there as
 * `import type` only.
 *
 * Steps (one phase value):
 *   fields    --Check-->   checking
 *   checking  --200-->     list (focus to the list heading)
 *             --error-->   fields (message in the alert region, fields kept)
 *   list      --Remove-->  confirm (only with at least one ticked; focus to its heading)
 *             --Back-->    fields (focus to the App Id field)
 *   confirm   --Remove-->  removing
 *             --Back-->    list (selection kept; focus to the list heading)
 *   removing  --200-->     done, ok or not (focus to the result heading)
 *             --error-->   list (message in the alert region)
 *   done      --Close-->   closed
 *
 * The App Id and key live only in this component's state: sent in the POST
 * body and nowhere else, never stored, reset on close (the key cleared, the
 * App Id back to the default; the dialog also unmounts on close, so every
 * open starts that way).
 *
 * The App Id field starts at DEFAULT_APPSHEET_APP_ID (lib/appsheet-defaults.ts,
 * the AppSheet test copy) and stays editable; the key field always starts
 * empty. Both fields carry non-credential names, autocomplete="off" (App Id)
 * or "new-password" (key), and data-1p-ignore / data-lpignore, so browsers
 * and password managers do not treat the pair as a login form and fill it.
 *
 * Dialog, focus and busy-state patterns follow AppSheetPushModal.tsx: a
 * native <dialog> opened with showModal and named by aria-labelledby;
 * status and alert regions rendered before they are filled; while removing,
 * buttons carry aria-disabled (not disabled) and their handlers do nothing;
 * Escape is blocked only while removing, by a "cancel" listener, and every
 * close request is guarded by the same check. The native "close" event is
 * the single exit. Focus returns to the element that had focus when the
 * dialog opened. The busy dots are aria-hidden and static under
 * prefers-reduced-motion (.busy-dots in app/globals.css).
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { AppSheetRemoveApplyBody, AppSheetRemovePreviewBody } from "@/lib/server/appsheet-remove";
import { DEFAULT_APPSHEET_APP_ID } from "@/lib/appsheet-defaults";
import {
  DESTRUCTIVE_BUTTON,
  FOCUS_RING,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  childCounts,
  credentialError,
  errorMessage,
  fieldForServerError,
  isPlainObject,
  plural,
  postJson,
  type CredentialField as Field,
} from "@/lib/appsheet-dialog";
import {
  AppSheetCredentialFields,
  AppSheetRowTable,
  AppSheetStatusRegions,
  useAppSheetDialog,
} from "@/components/AppSheetDialogParts";

const ENDPOINT = "/api/local/appsheet-remove";
const SESSION_EXPIRED = "Your session has expired. Sign in again; nothing was removed.";

type Phase = "fields" | "checking" | "list" | "confirm" | "removing" | "done";
type FocusTarget = { id: number; target: Field | "list" | "confirm" | "done" };

interface RemovePushedModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type RemovePayload =
  | { mode: "preview"; appId: string; key: string }
  | { mode: "apply"; appId: string; key: string; selected: string[] };

function isPreviewBody(value: unknown): value is AppSheetRemovePreviewBody {
  return (
    isPlainObject(value) &&
    value.mode === "preview" &&
    isPlainObject(value.target) &&
    typeof value.target.appIdTail === "string" &&
    typeof value.target.productRows === "number" &&
    Array.isArray(value.removable) &&
    isPlainObject(value.notRemovable)
  );
}

function isApplyBody(value: unknown): value is AppSheetRemoveApplyBody {
  return (
    isPlainObject(value) &&
    value.mode === "apply" &&
    typeof value.ok === "boolean" &&
    Array.isArray(value.deleted) &&
    Array.isArray(value.skipped)
  );
}

function postRemove(payload: RemovePayload) {
  return postJson(ENDPOINT, payload);
}

export function RemovePushedModal({ isOpen, onClose }: RemovePushedModalProps) {
  if (!isOpen) return null;
  // Mounted fresh on every open, so each open starts with the default App Id and an empty key.
  return <RemovePushedDialog onClose={onClose} />;
}

function RemovePushedDialog({ onClose }: Omit<RemovePushedModalProps, "isOpen">) {
  const appIdRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const confirmHeadingRef = useRef<HTMLHeadingElement>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement>(null);
  const nextIdRef = useRef(1);

  const [phase, setPhase] = useState<Phase>("fields");
  const phaseRef = useRef<Phase>(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const [appId, setAppId] = useState(DEFAULT_APPSHEET_APP_ID);
  const [key, setKey] = useState("");
  const [preview, setPreview] = useState<AppSheetRemovePreviewBody | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<AppSheetRemoveApplyBody | null>(null);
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
  const noneHintId = `${baseId}-none-hint`;

  const moveFocus = useCallback((target: FocusTarget["target"]) => {
    setFocusTarget({ id: nextIdRef.current++, target });
  }, []);

  // Open on mount; the native "close" event is the single exit.
  const isBusy = useCallback(() => phaseRef.current === "removing", []);
  const resetCredentials = useCallback(() => {
    setAppId(DEFAULT_APPSHEET_APP_ID);
    setKey("");
  }, []);
  const { dialogRef, requestClose } = useAppSheetDialog({
    initialFocusRef: appIdRef,
    isBusy,
    onReset: resetCredentials,
    onClose,
  });

  // Focus moves only on these explicit requests, after the target has rendered.
  useEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget.target === "appId") appIdRef.current?.focus();
    else if (focusTarget.target === "key") keyRef.current?.focus();
    else if (focusTarget.target === "list") listHeadingRef.current?.focus();
    else if (focusTarget.target === "confirm") confirmHeadingRef.current?.focus();
    else doneHeadingRef.current?.focus();
  }, [focusTarget]);

  /** The ticked products, in the list's order. */
  const selectedProducts = useMemo(
    () => (preview ? preview.removable.filter((r) => selectedIds.has(r.rowId)) : []),
    [preview, selectedIds],
  );
  const selectedChildRows = selectedProducts.reduce((n, r) => n + r.acr + r.res + r.sup, 0);

  const handleCheck = useCallback(async () => {
    if (phaseRef.current !== "fields") return;
    const invalid = credentialError(appId, key);
    if (invalid) {
      setAlertText(invalid.message);
      setInvalidField(invalid.field);
      moveFocus(invalid.field);
      return;
    }
    setPhase("checking");
    setAlertText("");
    setInvalidField(null);

    const outcome = await postRemove({ mode: "preview", appId, key });
    if (outcome.kind === "json" && outcome.status === 200 && isPreviewBody(outcome.body)) {
      setPreview(outcome.body);
      setSelectedIds(new Set());
      setPhase("list");
      moveFocus("list");
      return;
    }
    const message = errorMessage(outcome, "Nothing was removed.", SESSION_EXPIRED);
    setAlertText(message);
    setPhase("fields");
    if (outcome.kind === "json" && outcome.status === 400) {
      const field = fieldForServerError(message);
      setInvalidField(field);
      moveFocus(field);
    }
  }, [appId, key, moveFocus]);

  const handleBackToFields = useCallback(() => {
    if (phaseRef.current !== "list") return;
    setPreview(null);
    setSelectedIds(new Set());
    setAlertText("");
    setPhase("fields");
    moveFocus("appId");
  }, [moveFocus]);

  const toggle = useCallback((rowId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    if (phaseRef.current !== "list" || preview === null) return;
    setSelectedIds(new Set(preview.removable.map((r) => r.rowId)));
  }, [preview]);

  const selectNone = useCallback(() => {
    if (phaseRef.current !== "list") return;
    setSelectedIds(new Set());
  }, []);

  const handleToConfirm = useCallback(() => {
    if (phaseRef.current !== "list" || selectedProducts.length === 0) return;
    setAlertText("");
    setPhase("confirm");
    moveFocus("confirm");
  }, [selectedProducts.length, moveFocus]);

  const handleBackToList = useCallback(() => {
    if (phaseRef.current !== "confirm") return;
    setPhase("list");
    moveFocus("list");
  }, [moveFocus]);

  const handleRemove = useCallback(async () => {
    if (phaseRef.current !== "confirm" || selectedProducts.length === 0) return;
    setPhase("removing");
    setAlertText("");

    // Never aborted: a removal in flight must be allowed to finish.
    const outcome = await postRemove({ mode: "apply", appId, key, selected: selectedProducts.map((r) => r.rowId) });
    if (outcome.kind === "json" && outcome.status === 200 && isApplyBody(outcome.body)) {
      const body = outcome.body;
      setResult(body);
      if (!body.ok) setAlertText(body.error);
      setPhase("done");
      moveFocus("done");
      return;
    }
    setAlertText(errorMessage(outcome, "Some rows may have been removed; check again before removing more.", SESSION_EXPIRED));
    setPhase("list");
    moveFocus("list");
  }, [selectedProducts, appId, key, moveFocus]);

  // --- Derived view ---------------------------------------------------------

  const isChecking = phase === "checking";
  const isRemoving = phase === "removing";
  const showFields = phase === "fields" || phase === "checking";
  const showList = phase === "list" && preview !== null;
  const showConfirm = (phase === "confirm" || phase === "removing") && preview !== null;
  const showDone = phase === "done" && result !== null;
  const notRemovable = preview ? Object.entries(preview.notRemovable).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : [];
  const notRemovableTotal = notRemovable.reduce((n, [, count]) => n + count, 0);
  const nSelected = selectedProducts.length;
  const selectedLabel = plural(nSelected, "Candidate", "Candidates");

  let statusText = "";
  if (isChecking) statusText = "Checking the AppSheet app";
  else if (isRemoving) statusText = `Removing ${selectedLabel} from AppSheet. This can take a minute.`;
  else if (showList && preview) {
    statusText = `${plural(preview.removable.length, "Candidate", "Candidates")} pushed from NERD can be removed.`;
  } else if (showDone && result && result.ok) {
    statusText = `Removed ${plural(result.removed.length, "Candidate", "Candidates")} from AppSheet.`;
  } else if (showDone && result && !result.ok) {
    statusText = `The removal stopped. ${plural(result.deleted.length, "row was", "rows were")} deleted before the stop.`;
  }

  const describedBy = (field: Field) =>
    [introId, helpId, invalidField === field && alertText ? alertId : null].filter(Boolean).join(" ");
  const onEnterCheck = () => {
    if (!isChecking) void handleCheck();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="w-full max-w-3xl rounded-lg border border-gray-200 bg-white p-6 shadow-xl backdrop:bg-gray-900/45"
    >
      <h2 id={titleId} className="mb-3 text-lg font-bold text-gray-900">
        Remove pushed Candidates
      </h2>

      {showFields && (
        <div className="flex flex-col gap-1">
          <p id={introId} className="mb-1 text-sm text-gray-600">
            Lists products that NERD pushed to the AppSheet app you choose and that are still at Status Candidate. Removing one
            deletes it and its ACR, resource and support rows from that app.
          </p>
          <p id={helpId} className="mb-2 text-sm text-gray-600">
            The App Id and key decide which AppSheet app is checked. Both are in that app&apos;s Settings &gt; Integrations.
          </p>
          <AppSheetCredentialFields
            appIdId={appIdId}
            keyId={keyId}
            appIdRef={appIdRef}
            keyRef={keyRef}
            appId={appId}
            apiKey={key}
            onAppIdChange={setAppId}
            onKeyChange={setKey}
            onEnter={onEnterCheck}
            describedBy={describedBy}
            invalidField={invalidField}
          />
        </div>
      )}

      <AppSheetStatusRegions statusText={statusText} busy={isChecking || isRemoving} alertId={alertId} alertText={alertText} />

      {showList && preview && (
        <section aria-labelledby={`${baseId}-list-title`} className="mt-2 text-sm text-gray-900">
          <h3 id={`${baseId}-list-title`} ref={listHeadingRef} tabIndex={-1} className={`mb-2 text-base font-bold ${FOCUS_RING}`}>
            Check results
          </h3>
          <h4 className="mb-1 font-bold">Target app</h4>
          <ul className="mb-3 list-disc space-y-1 pl-5">
            <li>App: …{preview.target.appIdTail}</li>
            <li>Product rows in the app: {preview.target.productRows}</li>
          </ul>

          {notRemovableTotal > 0 && (
            <p className="mb-3">
              {notRemovableTotal === 1
                ? "1 product pushed from NERD has moved past Candidate and can't be removed here: "
                : `${notRemovableTotal} products pushed from NERD have moved past Candidate and can't be removed here: `}
              {notRemovable.map(([status, count]) => `${status} (${count})`).join(", ")}.
            </p>
          )}

          {preview.removable.length === 0 ? (
            <p className="mb-3 font-semibold">No products pushed from NERD are at Status Candidate in this app.</p>
          ) : (
            <fieldset className="mb-3 rounded border border-gray-300 p-3">
              <legend className="px-1 font-bold">Candidates pushed from NERD ({preview.removable.length})</legend>
              <div className="mb-2 flex flex-wrap items-center gap-3">
                <button type="button" onClick={selectAll} className={SECONDARY_BUTTON}>
                  Select all
                </button>
                <button type="button" onClick={selectNone} className={SECONDARY_BUTTON}>
                  Select none
                </button>
                <p className="text-sm text-gray-700">{nSelected} selected</p>
              </div>
              <ul className="space-y-1">
                {preview.removable.map((r, i) => {
                  // Indexed, not built from the Row ID, so an id never holds AppSheet's characters.
                  const boxId = `${baseId}-row-${i}`;
                  return (
                    <li key={r.rowId} className="flex items-start gap-2">
                      <input
                        id={boxId}
                        type="checkbox"
                        checked={selectedIds.has(r.rowId)}
                        onChange={(e) => toggle(r.rowId, e.target.checked)}
                        className={`mt-0.5 h-4 w-4 ${FOCUS_RING}`}
                      />
                      <label htmlFor={boxId}>
                        {r.name} — last updated {r.lastUpdated ?? "unknown"} — {childCounts(r)}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          )}
          {preview.removable.length > 0 && nSelected === 0 && (
            <p id={noneHintId} className="mb-1 text-sm text-gray-700">
              Select at least one Candidate to remove.
            </p>
          )}
        </section>
      )}

      {showConfirm && preview && (
        <section aria-labelledby={`${baseId}-confirm-title`} className="mt-2 text-sm text-gray-900">
          <h3
            id={`${baseId}-confirm-title`}
            ref={confirmHeadingRef}
            tabIndex={-1}
            className={`mb-2 text-base font-bold ${FOCUS_RING}`}
          >
            Confirm removal
          </h3>
          <p className="mb-2">
            Remove {selectedLabel} and their {plural(selectedChildRows, "child row", "child rows")} from App …
            {preview.target.appIdTail}? This deletes them from AppSheet. Each product is checked again just before it is
            removed; any that changed are skipped.
          </p>
          <ul className="mb-3 list-disc space-y-1 pl-5">
            {selectedProducts.map((r) => (
              <li key={r.rowId}>{r.name}</li>
            ))}
          </ul>
        </section>
      )}

      {showDone && result && (
        <section aria-labelledby={`${baseId}-done-title`} className="mt-2 text-sm text-gray-900">
          <h3 id={`${baseId}-done-title`} ref={doneHeadingRef} tabIndex={-1} className={`mb-2 text-base font-bold ${FOCUS_RING}`}>
            Removal result
          </h3>
          {!result.ok && (
            <p className="mb-3">{plural(result.deleted.length, "row was", "rows were")} deleted before the stop.</p>
          )}
          {result.ok && result.removed.length > 0 && (
            <>
              <h4 className="mb-1 font-bold">Removed</h4>
              <ul className="mb-3 list-disc space-y-1 pl-5">
                {result.removed.map((r) => (
                  <li key={r.rowId}>
                    {r.name}: {childCounts(r)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.skipped.length > 0 && (
            <>
              <h4 className="mb-1 font-bold">Skipped</h4>
              <ul className="mb-3 list-disc space-y-1 pl-5">
                {result.skipped.map((s) => (
                  <li key={s.rowId}>
                    {s.name ?? `Row ID ${s.rowId}`}: {s.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.ok && result.stillPresent.length > 0 && (
            <>
              <h4 className="mb-1 font-bold text-amber-800">Warning: still in AppSheet after removal</h4>
              <ul className="mb-3 list-disc space-y-1 pl-5">
                {result.stillPresent.map((d) => (
                  <li key={`${d.table}-${d.rowId}`}>
                    {d.table} {d.rowId} ({d.name})
                  </li>
                ))}
              </ul>
            </>
          )}
          <details className="mb-1">
            <summary className={`cursor-pointer rounded ${FOCUS_RING}`}>Row IDs deleted ({result.deleted.length})</summary>
            {result.deleted.length === 0 ? (
              <p className="mt-1">No rows were deleted.</p>
            ) : (
              <AppSheetRowTable caption="Rows deleted from AppSheet" rows={result.deleted} />
            )}
          </details>
        </section>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-3">
        {showDone ? (
          <button type="button" onClick={requestClose} className={PRIMARY_BUTTON}>
            Close
          </button>
        ) : showConfirm ? (
          <>
            <button
              type="button"
              onClick={isRemoving ? undefined : handleBackToList}
              aria-disabled={isRemoving ? "true" : undefined}
              className={SECONDARY_BUTTON}
            >
              Back
            </button>
            <button
              type="button"
              onClick={isRemoving ? undefined : () => void handleRemove()}
              aria-disabled={isRemoving ? "true" : undefined}
              className={DESTRUCTIVE_BUTTON}
            >
              Remove
            </button>
          </>
        ) : showList && preview ? (
          <>
            <button type="button" onClick={requestClose} className={SECONDARY_BUTTON}>
              Cancel
            </button>
            <button type="button" onClick={handleBackToFields} className={SECONDARY_BUTTON}>
              Back
            </button>
            {preview.removable.length > 0 && (
              <button
                type="button"
                onClick={nSelected === 0 ? undefined : handleToConfirm}
                aria-disabled={nSelected === 0 ? "true" : undefined}
                aria-describedby={nSelected === 0 ? noneHintId : undefined}
                className={PRIMARY_BUTTON}
              >
                Remove {selectedLabel}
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
