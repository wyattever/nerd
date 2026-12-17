// frontend/components/SaveButton.tsx
"use client";

/**
 * The primary "Save ..." button for the routed editors (Candidate, Added,
 * Published, Vendor). It is unavailable unless the editor has unsaved
 * changes (`isDirty`) and is not already saving.
 *
 * Unavailable is expressed with aria-disabled, NOT the native `disabled`
 * attribute, on purpose:
 *   - a natively disabled button is removed from the Tab order, so a
 *     keyboard or screen-reader user could not find Save until after an
 *     edit; with aria-disabled it stays focusable and announces as dimmed;
 *   - a focused button that becomes natively disabled (e.g. as a save
 *     starts) drops focus to <body>; aria-disabled keeps focus in place.
 * The click handler ignores activation while unavailable, and the reason is
 * exposed through aria-describedby ("No unsaved changes." or "Saving.").
 */

import { useId } from "react";

interface SaveButtonProps {
  /** Visible label, e.g. "Save candidate". */
  label: string;
  isDirty: boolean;
  isSaving: boolean;
  onSave: () => void;
}

export function SaveButton({ label, isDirty, isSaving, onSave }: SaveButtonProps) {
  const reasonId = useId();
  const unavailable = isSaving || !isDirty;
  const reason = isSaving ? "Saving." : !isDirty ? "No unsaved changes." : null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (!unavailable) onSave();
        }}
        aria-disabled={unavailable || undefined}
        aria-describedby={reason ? reasonId : undefined}
        className="rounded border border-transparent bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
      >
        {isSaving ? "Saving…" : label}
      </button>
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  );
}
