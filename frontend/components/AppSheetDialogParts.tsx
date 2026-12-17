// frontend/components/AppSheetDialogParts.tsx
"use client";

/**
 * Pieces shared by the AppSheet dialogs (AppSheetPushModal.tsx and
 * RemovePushedModal.tsx): the open/close hook, the App Id and key fields,
 * the status and alert regions, and the table of row IDs. Each dialog keeps
 * its own steps, sections and buttons. Behavior is described in each
 * dialog's header comment.
 */

import { useCallback, useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import type { CreatedRow } from "@/lib/server/appsheet-push";
import { FOCUS_RING, type CredentialField } from "@/lib/appsheet-dialog";

/**
 * Opens the dialog on mount and makes the native "close" event the single
 * exit. Escape and every close request do nothing while isBusy() is true.
 * On close: onReset() runs, focus returns to the element that had focus
 * when the dialog opened, then onClose() runs.
 *
 * isBusy and onReset must be stable (useCallback with stable deps), so the
 * open effect runs once; onClose is read through a ref, so a parent
 * re-render never re-runs it.
 */
export function useAppSheetDialog({
  initialFocusRef,
  isBusy,
  onReset,
  onClose,
}: {
  initialFocusRef: RefObject<HTMLElement | null>;
  isBusy: () => boolean;
  onReset: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Captured once: under Strict Mode's double invoke the second run would
    // otherwise record the App Id field, which already has focus.
    if (openerRef.current === null && document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement;
    }
    if (!dialog.open) dialog.showModal();
    initialFocusRef.current?.focus();

    const handleCancel = (event: Event) => {
      if (isBusy()) event.preventDefault();
    };
    const handleClose = () => {
      onReset();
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
  }, [initialFocusRef, isBusy, onReset]);

  const requestClose = useCallback(() => {
    if (isBusy()) return;
    dialogRef.current?.close();
  }, [isBusy]);

  return { dialogRef, requestClose };
}

/** The App Id and API key inputs, with their labels. */
export function AppSheetCredentialFields({
  appIdId,
  keyId,
  appIdRef,
  keyRef,
  appId,
  apiKey,
  onAppIdChange,
  onKeyChange,
  onEnter,
  describedBy,
  invalidField,
}: {
  appIdId: string;
  keyId: string;
  appIdRef: RefObject<HTMLInputElement | null>;
  keyRef: RefObject<HTMLInputElement | null>;
  appId: string;
  apiKey: string;
  onAppIdChange: (value: string) => void;
  onKeyChange: (value: string) => void;
  onEnter: () => void;
  describedBy: (field: CredentialField) => string;
  invalidField: CredentialField | null;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onEnter();
    }
  };
  return (
    <>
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
        onChange={(e) => onAppIdChange(e.target.value)}
        onKeyDown={onKeyDown}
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
        value={apiKey}
        onChange={(e) => onKeyChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-describedby={describedBy("key")}
        aria-invalid={invalidField === "key" ? "true" : undefined}
        className={`w-full rounded border border-gray-400 p-2 font-mono text-sm text-gray-900 ${FOCUS_RING}`}
      />
    </>
  );
}

/** The status (polite live region) and alert regions, always rendered so
 *  they exist before they are filled. */
export function AppSheetStatusRegions({
  statusText,
  busy,
  alertId,
  alertText,
}: {
  statusText: string;
  busy: boolean;
  alertId: string;
  alertText: string;
}) {
  return (
    <>
      {/* The busy dots sit beside the status region, not inside it, so the
          live region's content is exactly statusText. */}
      <div className="mt-2 flex flex-wrap items-center gap-x-2">
        <p role="status" aria-live="polite" className="min-h-[1.25rem] text-sm text-gray-600">
          {statusText}
        </p>
        {busy && (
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
    </>
  );
}

/** Table of AppSheet rows (created or deleted), by table, Row ID and product. */
export function AppSheetRowTable({ caption, rows }: { caption: string; rows: readonly CreatedRow[] }) {
  return (
    <table className="mt-1 w-full border-collapse text-left">
      <caption className="sr-only">{caption}</caption>
      <thead className="bg-gray-50">
        <tr>
          <th scope="col" className="border-b border-gray-300 px-2 py-1 font-semibold">Table</th>
          <th scope="col" className="border-b border-gray-300 px-2 py-1 font-semibold">Row ID</th>
          <th scope="col" className="border-b border-gray-300 px-2 py-1 font-semibold">Product</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={`${c.table}-${c.rowId}`}>
            <td className="border-b border-gray-200 px-2 py-1">{c.table}</td>
            <td className="break-all border-b border-gray-200 px-2 py-1 font-mono text-xs">{c.rowId}</td>
            <td className="border-b border-gray-200 px-2 py-1">{c.name}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
