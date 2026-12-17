// frontend/app/api/local/vendors/route.ts
/**
 * Server-side read/write path for the `vendors` document (the global vendors
 * registry -- see lib/directory-schema.ts, which superseded vendor-schema.ts
 * in Decision #47). Same handlers as app/api/local/published/route.ts (see
 * lib/server/document-route.ts), with two differences carried over from the
 * filesystem version:
 *
 *   - The array key is `vendors`, not `products`.
 *   - POST validation is deliberately lightweight (checkVendorRecords): each
 *     entry must carry a string `vendor_name`. No dispatch has asked for
 *     field-by-field enforcement on this registry, and inventing one now
 *     would mean validating fields the /vendors page does not let anyone
 *     edit.
 *
 * A vendor record's `product_name` is its vendor name, which is the key
 * tracking is indexed by -- so the tracking split and merge work here
 * identically to the product routes with no special casing.
 */

import { createDocumentRoute, checkVendorRecords } from "@/lib/server/document-route";
import { documentRouteDeps } from "@/lib/server/document-route-deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const route = createDocumentRoute(
  { kind: "vendors", arrayKey: "vendors", checkPosted: checkVendorRecords },
  documentRouteDeps,
);

export const GET = route.GET;
export const POST = route.POST;
