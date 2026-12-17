// frontend/app/api/local/added/route.ts
/**
 * Server-side read/write path for the `added` document. Same handlers as
 * app/api/local/published/route.ts (see lib/server/document-route.ts);
 * differs only in the document key.
 */

import { createDocumentRoute, checkProductRecords } from "@/lib/server/document-route";
import { documentRouteDeps } from "@/lib/server/document-route-deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const route = createDocumentRoute(
  { kind: "added", arrayKey: "products", checkStored: checkProductRecords },
  documentRouteDeps,
);

export const GET = route.GET;
export const POST = route.POST;
