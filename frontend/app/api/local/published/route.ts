// frontend/app/api/local/published/route.ts
/**
 * Server-side read/write path for the `published` document. The handlers,
 * their HTTP contract and the reasons behind it live in
 * lib/server/document-route.ts; this file supplies the document key, the
 * array key and the validation. `runtime` and `dynamic` stay here because
 * Next reads them from the route file: firebase-admin cannot run on Edge,
 * and a GET with no request input could otherwise be frozen at build time,
 * serving a stale ETag.
 */

import { createDocumentRoute, checkProductRecords } from "@/lib/server/document-route";
import { documentRouteDeps } from "@/lib/server/document-route-deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const route = createDocumentRoute(
  { kind: "published", arrayKey: "products", checkStored: checkProductRecords },
  documentRouteDeps,
);

export const GET = route.GET;
export const POST = route.POST;
