// frontend/lib/server/document-route-deps.ts
/**
 * The real session and Firestore functions for createDocumentRoute()
 * (lib/server/document-route.ts). Kept in its own module so the route
 * logic can be tested against fakes without loading next/headers.
 */

import "server-only";
import { assertSession } from "./session";
import { readRaw, readTrackingRecords, saveGuarded } from "./documents";
import type { DocumentRouteDeps } from "./document-route";

export const documentRouteDeps: DocumentRouteDeps = {
  assertSession,
  readRaw,
  readTrackingRecords,
  saveGuarded,
};
