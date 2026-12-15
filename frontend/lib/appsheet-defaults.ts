// frontend/lib/appsheet-defaults.ts
/**
 * Client-safe defaults for the AppSheet dialogs (AppSheetPushModal.tsx and
 * RemovePushedModal.tsx). No secrets belong here.
 *
 * DEFAULT_APPSHEET_APP_ID is the App Id of the AppSheet TEST COPY, the same
 * id as COPY_APP in scripts/appsheet_load.py. It only pre-fills the App Id
 * field, which stays editable; the key must still be entered every time.
 */
export const DEFAULT_APPSHEET_APP_ID = "42ec8e87-9669-46d9-9e58-de50042c9bbe";
