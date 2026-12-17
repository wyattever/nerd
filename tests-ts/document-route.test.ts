/**
 * Unit tests for frontend/lib/server/document-route.ts, the GET/POST
 * handlers behind app/api/local/{published,added,candidate,vendors}.
 * Pure: fake session and Firestore functions stand in; nothing leaves the
 * process. Run from the repo root with:
 *   node --experimental-transform-types \
 *     --import ./tests-ts/support/ts-resolve.mjs --test tests-ts/document-route.test.ts
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  checkProductRecords,
  checkVendorRecords,
  createDocumentRoute,
  type DocumentRouteDeps,
} from "../frontend/lib/server/document-route.ts";
import { DocumentNotFoundError, DocumentTooLargeError } from "../frontend/lib/server/documents.ts";
import type { TrackingRecord } from "../frontend/lib/tracking.ts";

type SaveCall = Parameters<DocumentRouteDeps["saveGuarded"]>[0];

function product(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    slug: name.toLowerCase(),
    product_name: name,
    ncademi_product_url: `https://ncademi.org/products/${name.toLowerCase()}/`,
    vendor_name: null,
    vendor_directory_url: null,
    product_website_url: null,
    product_description: null,
    last_updated: null,
    ai_insights: null,
    vendor_resources: [],
    other_resources: [],
    support_contacts: [],
    acr_reports: [],
    ...extra,
  };
}

function fakeDeps(options: {
  signedIn?: boolean;
  stored?: string | null;
  etag?: string;
  tracking?: TrackingRecord[];
  save?: (call: SaveCall) => ReturnType<DocumentRouteDeps["saveGuarded"]>;
} = {}) {
  const saves: SaveCall[] = [];
  const reads: string[] = [];
  const deps: DocumentRouteDeps = {
    assertSession: async () =>
      options.signedIn === false
        ? { response: new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }) }
        : { user: { email: "tester@example.org" } },
    readRaw: async (key) => {
      reads.push(key);
      if (options.stored === null) throw new DocumentNotFoundError(key);
      return { data: options.stored ?? JSON.stringify({ products: [] }), etag: options.etag ?? "etag-1" };
    },
    readTrackingRecords: async () => options.tracking ?? [],
    saveGuarded: async (call) => {
      saves.push(call);
      return options.save ? options.save(call) : { ok: true, etag: "etag-2" };
    },
  };
  return { deps, saves, reads };
}

function post(body: unknown, headers: Record<string, string> = { "If-Match": "etag-1" }): Request {
  return new Request("http://local/api/local/x", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const productOptions = { kind: "added", arrayKey: "products", checkStored: checkProductRecords } as const;
const vendorOptions = { kind: "vendors", arrayKey: "vendors", checkPosted: checkVendorRecords } as const;

// --- GET ---------------------------------------------------------------------

test("GET without a session returns the gate's response", async () => {
  const { deps, reads } = fakeDeps({ signedIn: false });
  const res = await createDocumentRoute(productOptions, deps).GET();
  assert.equal(res.status, 401);
  assert.deepEqual(reads, []);
});

test("GET returns the document, $etag and ETag header, with tracking merged for display", async () => {
  const { deps, reads } = fakeDeps({
    stored: JSON.stringify({ meta: 1, products: [product("Alpha")] }),
    etag: "abc",
    tracking: [
      { product_name: "Alpha", tracking_priority: "High", tracking_status: null, tracking_gatherer: null, tracking_reviewer: null },
    ],
  });
  const res = await createDocumentRoute(productOptions, deps).GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("ETag"), "abc");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("Content-Type"), "application/json");
  const body = await res.json();
  assert.equal(body.$etag, "abc");
  assert.equal(body.meta, 1);
  assert.equal(body.products[0].tracking_priority, "High");
  assert.deepEqual(reads, ["added"]);
});

test("GET treats a missing array as empty", async () => {
  const { deps } = fakeDeps({ stored: JSON.stringify({ meta: 1 }) });
  const body = await (await createDocumentRoute(productOptions, deps).GET()).json();
  assert.deepEqual(body.products, []);
});

test("GET returns 503 when the document has not been seeded", async () => {
  const { deps } = fakeDeps({ stored: null });
  const res = await createDocumentRoute(productOptions, deps).GET();
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'The "added" document has not been initialized in this database.');
});

test("GET rethrows other read errors", async () => {
  const { deps } = fakeDeps();
  deps.readRaw = async () => {
    throw new Error("boom");
  };
  await assert.rejects(createDocumentRoute(productOptions, deps).GET(), /boom/);
});

// --- POST: request checks ------------------------------------------------------

test("POST without a session returns the gate's response and saves nothing", async () => {
  const { deps, saves } = fakeDeps({ signedIn: false });
  const res = await createDocumentRoute(productOptions, deps).POST(post({ products: [] }));
  assert.equal(res.status, 401);
  assert.equal(saves.length, 0);
});

test("POST without If-Match returns 428", async () => {
  const { deps, saves } = fakeDeps();
  const res = await createDocumentRoute(productOptions, deps).POST(post({ products: [] }, {}));
  assert.equal(res.status, 428);
  assert.equal((await res.json()).error, "If-Match header is required.");
  assert.equal(saves.length, 0);
});

test("POST with a body that is not JSON returns 400", async () => {
  const { deps, saves } = fakeDeps();
  const res = await createDocumentRoute(productOptions, deps).POST(post("{not json"));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "Request body is not valid JSON.");
  assert.equal(saves.length, 0);
});

test("POST without an array under the array key returns 400", async () => {
  for (const [options, key] of [
    [productOptions, "products"],
    [vendorOptions, "vendors"],
  ] as const) {
    const { deps, saves } = fakeDeps();
    const res = await createDocumentRoute(options, deps).POST(post({ [key]: "nope" }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, `"${key}" must be an array.`);
    assert.equal(saves.length, 0);
  }
  const { deps } = fakeDeps();
  const res = await createDocumentRoute(productOptions, deps).POST(post("null"));
  assert.equal(res.status, 400);
});

// --- POST: validation ------------------------------------------------------------

test("product POST with an invalid record returns 400 with issues and saves nothing", async () => {
  const { deps, saves } = fakeDeps();
  const res = await createDocumentRoute(productOptions, deps).POST(post({ products: [product("Alpha"), { product_name: "Bad" }] }));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "One or more records failed validation. No changes were written.");
  assert.ok(Array.isArray(body.issues) && body.issues.length > 0);
  assert.equal(saves.length, 0);
});

test("product validation runs after tracking_* is stripped", async () => {
  const { deps, saves } = fakeDeps();
  const res = await createDocumentRoute(productOptions, deps).POST(
    post({ products: [product("Alpha", { tracking_status: "Done" })] }),
  );
  assert.equal(res.status, 200);
  assert.equal(saves.length, 1);
});

test("vendor POST with a missing or non-string vendor_name returns 400", async () => {
  for (const bad of [{ product_name: "V" }, { vendor_name: 3 }, null, "text"]) {
    const { deps, saves } = fakeDeps();
    const res = await createDocumentRoute(vendorOptions, deps).POST(post({ vendors: [{ vendor_name: "Ok" }, bad] }));
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(
      (await res.json()).error,
      "One or more vendor records is missing a string vendor_name. No changes were written.",
    );
    assert.equal(saves.length, 0);
  }
});

test("vendor POST skips product validation", async () => {
  const { deps, saves } = fakeDeps();
  const res = await createDocumentRoute(vendorOptions, deps).POST(post({ vendors: [{ vendor_name: "Acme" }] }));
  assert.equal(res.status, 200);
  assert.equal(saves.length, 1);
});

// --- POST: save ------------------------------------------------------------------

test("POST saves the stripped document with the actor and tracking rows", async () => {
  const { deps, saves } = fakeDeps();
  const records = [product("Alpha", { tracking_priority: "High" }), product("Beta")];
  const res = await createDocumentRoute(productOptions, deps).POST(post({ meta: 1, products: records }, { "If-Match": "etag-1" }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("ETag"), "etag-2");
  assert.deepEqual(await res.json(), { ok: true, etag: "etag-2" });

  assert.equal(saves.length, 1);
  const call = saves[0];
  assert.equal(call.key, "added");
  assert.equal(call.ifMatch, "etag-1");
  assert.equal(call.actor, "tester@example.org");
  assert.deepEqual(call.tracking?.scopeNames, ["Alpha", "Beta"]);
  assert.equal(call.tracking?.rows.length, 1);
  assert.equal(call.tracking?.rows[0].product_name, "Alpha");
  assert.equal(call.tracking?.rows[0].tracking_priority, "High");

  const expected = `${JSON.stringify({ meta: 1, products: [product("Alpha"), product("Beta")] }, null, 2)}\n`;
  assert.equal(call.bytes, expected);
  assert.ok(!call.bytes.includes("tracking_"));
});

test("POST returns 412 on an ETag mismatch", async () => {
  const { deps } = fakeDeps({ save: async () => ({ ok: false, currentEtag: "etag-9" }) });
  const res = await createDocumentRoute(productOptions, deps).POST(post({ products: [product("Alpha")] }));
  assert.equal(res.status, 412);
  assert.equal(
    (await res.json()).error,
    "ETag mismatch. This document has changed since your copy was read -- re-fetch before saving.",
  );
});

test("POST returns 413 when the document is too large", async () => {
  const { deps } = fakeDeps({
    save: async () => {
      throw new DocumentTooLargeError("added", 2_000_000);
    },
  });
  const res = await createDocumentRoute(productOptions, deps).POST(post({ products: [product("Alpha")] }));
  assert.equal(res.status, 413);
  assert.equal(typeof (await res.json()).error, "string");
});

test("POST rethrows other save errors", async () => {
  const { deps } = fakeDeps({
    save: async () => {
      throw new Error("firestore down");
    },
  });
  await assert.rejects(createDocumentRoute(productOptions, deps).POST(post({ products: [product("Alpha")] })), /firestore down/);
});

test("each kind saves under its own document key", async () => {
  for (const kind of ["published", "added", "candidate"] as const) {
    const { deps, saves } = fakeDeps();
    await createDocumentRoute({ kind, arrayKey: "products", checkStored: checkProductRecords }, deps).POST(
      post({ products: [product("Alpha")] }),
    );
    assert.equal(saves[0].key, kind);
  }
});
