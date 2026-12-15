/**
 * Unit tests for frontend/lib/server/appsheet-push-http.ts (the AppSheet
 * HTTP adapter and the push route's request parsing).
 * Pure: a fake fetch stands in for the network; nothing leaves the process.
 * Run from the repo root with:
 *   node --experimental-transform-types \
 *     --import ./tests-ts/support/ts-resolve.mjs --test tests-ts/appsheet-push-http.test.ts
 * The key and app id below are fake.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  APP_ID_EMPTY_ERROR,
  APP_ID_INVALID_ERROR,
  APP_NOT_FOUND_ERROR,
  AppSheetHttpError,
  KEY_EMPTY_ERROR,
  KEY_REJECTED_ERROR,
  REQUEST_SHAPE_ERROR,
  createAppSheetCall,
  parseAppSheetPushRequest,
  withStatusMessages,
  type FetchLike,
} from "../frontend/lib/server/appsheet-push-http.ts";

const KEY = "V2-fakeKEY-0123456789-abcdef";
const APP = "00000000-1111-2222-3333-444444444444";

type Seen = { url: string; headers: Record<string, string>; body: string };

function fakeFetch(status: number, text: string, seen: Seen[] = []): FetchLike {
  return async (url, init) => {
    seen.push({ url, headers: init.headers, body: init.body });
    return { status, text: async () => text };
  };
}

async function errorOf(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof Error);
    return e;
  }
  assert.fail("expected a rejection");
}

function assertNoKey(value: unknown): void {
  const text = value instanceof Error ? `${value.name} ${value.message} ${value.stack ?? ""}` : JSON.stringify(value);
  assert.ok(!text.includes(KEY), "the key leaked");
  assert.ok(!text.includes("appsheet.com"), "the URL leaked");
}

function assertNoSecrets(value: unknown): void {
  assertNoKey(value);
  const text = value instanceof Error ? `${value.name} ${value.message} ${value.stack ?? ""}` : JSON.stringify(value);
  assert.ok(!text.includes(APP), "the App Id leaked");
}

test("success with a JSON array: request shape, headers and rows", async () => {
  const seen: Seen[] = [];
  const call = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(200, '[{"Row ID":"r1"}]', seen) });
  const rows = await call("Product Resource", "Add", [{ Name: "x" }], { Selector: "Filter(Product, TRUE)" });
  assert.deepEqual(rows, [{ "Row ID": "r1" }]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `https://www.appsheet.com/api/v2/apps/${APP}/tables/Product%20Resource/Action`);
  assert.deepEqual(seen[0].headers, { ApplicationAccessKey: KEY, "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(seen[0].body), {
    Action: "Add",
    Properties: { Locale: "en-US", Selector: "Filter(Product, TRUE)" },
    Rows: [{ Name: "x" }],
  });
  assertNoKey(rows);
});

test("success with {Rows}, with an object without Rows, and with an empty body", async () => {
  const withRows = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(200, '{"Rows":[{"Row ID":"r2"}]}') });
  assert.deepEqual(await withRows("Product", "Find", []), [{ "Row ID": "r2" }]);
  const noRows = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(200, '{"Other":1}') });
  assert.deepEqual(await noRows("Product", "Find", []), []);
  const empty = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(200, "  ") });
  assert.deepEqual(await empty("Product", "Find", []), []);
});

test("non-JSON body is an error naming table, action and status", async () => {
  const call = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(502, "<html>Bad gateway</html>") });
  const e = await errorOf(call("ACR", "Add", [{ a: "b" }]));
  assert.equal(e.message, "ACR Add: HTTP 502, the response was not JSON");
  assert.equal((e as Error & { status?: number }).status, 502);
  assertNoKey(e);
});

test("non-200 with detail carries the status and at most 300 characters, scrubbed of the key", async () => {
  const detail = `Bad key ${KEY} ` + "x".repeat(400);
  const call = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(403, JSON.stringify({ detail })) });
  const e = await errorOf(call("Product", "Find", []));
  assert.ok(e.message.startsWith("Product Find: HTTP 403: Bad key [redacted] x"));
  assert.equal(e.message.length, "Product Find: HTTP 403: ".length + 300);
  assert.equal((e as Error & { status?: number }).status, 403);
  assertNoKey(e);

  const noDetail = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(500, '{"message":"boom"}') });
  assert.equal((await errorOf(noDetail("Product", "Find", []))).message, 'Product Find: HTTP 500: {"message":"boom"}');
});

test("a network error becomes '<table> <action>: network error' without the URL", async () => {
  const failing: FetchLike = async (url) => {
    throw new TypeError(`fetch failed for ${url}`);
  };
  const call = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: failing });
  const e = await errorOf(call("Product Support", "Add", []));
  assert.equal(e.message, "Product Support Add: network error");
  assertNoKey(e);
});

test("a call that outlasts the timeout is aborted", async () => {
  const hanging: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error(`aborted ${_url}`)));
    });
  const call = createAppSheetCall({ appId: APP, key: KEY, fetchImpl: hanging, timeoutMs: 20 });
  const e = await errorOf(call("Product", "Find", []));
  assert.equal(e.message, "Product Find: timed out after 20 ms");
  assertNoKey(e);
});

test("a missing key or app id throws without echoing anything", () => {
  assert.throws(() => createAppSheetCall({ appId: APP, key: "" }), /API key is missing/);
  assert.throws(() => createAppSheetCall({ appId: "", key: KEY }), (e: unknown) => {
    assertNoKey(e);
    return /app id is missing/.test((e as Error).message);
  });
});

test("request parsing: valid bodies, trimmed key and App Id", () => {
  assert.deepEqual(parseAppSheetPushRequest({ mode: "preview", key: ` ${KEY} `, appId: ` ${APP} ` }), {
    ok: true,
    request: { mode: "preview", key: KEY, appId: APP },
  });
  assert.deepEqual(parseAppSheetPushRequest({ appId: APP, key: KEY, mode: "apply" }), {
    ok: true,
    request: { mode: "apply", key: KEY, appId: APP },
  });
  const sixtyFour = "a".repeat(64);
  assert.deepEqual(parseAppSheetPushRequest({ mode: "apply", key: KEY, appId: sixtyFour }), {
    ok: true,
    request: { mode: "apply", key: KEY, appId: sixtyFour },
  });
});

test("request parsing: shape errors, including any extra key, never echo the key or App Id", () => {
  const bad: unknown[] = [
    null,
    [KEY, APP],
    KEY,
    { mode: "delete", key: KEY, appId: APP },
    { mode: "apply", appId: APP },
    { mode: "apply", key: KEY },
    { mode: "apply", key: 42, appId: APP },
    { mode: "apply", key: KEY, appId: 42 },
    { mode: "apply", key: KEY, appId: APP, extra: KEY },
    { mode: "apply", key: KEY, appId: APP, [APP]: APP },
  ];
  for (const body of bad) {
    const r = parseAppSheetPushRequest(body);
    assert.deepEqual(r, { ok: false, error: REQUEST_SHAPE_ERROR });
    assertNoSecrets(r);
  }
});

test("request parsing: empty App Id, invalid characters, over 64 characters, empty key", () => {
  const cases: Array<[string, string, string]> = [
    ["   ", KEY, APP_ID_EMPTY_ERROR],
    ["", KEY, APP_ID_EMPTY_ERROR],
    ["abc def", KEY, APP_ID_INVALID_ERROR],
    ["abc/../def", KEY, APP_ID_INVALID_ERROR],
    ["abc_def", KEY, APP_ID_INVALID_ERROR],
    ["a".repeat(65), KEY, APP_ID_INVALID_ERROR],
    [`${APP}?x=1`, KEY, APP_ID_INVALID_ERROR],
    [APP, "   ", KEY_EMPTY_ERROR],
  ];
  for (const [appId, key, error] of cases) {
    const r = parseAppSheetPushRequest({ mode: "preview", key, appId });
    assert.deepEqual(r, { ok: false, error }, appId);
    assertNoSecrets(r);
  }
});

test("403 and 404 become messages that say what to check; other statuses keep the adapter's form", async () => {
  const detail = `No access for ${APP} with ${KEY}`;
  const call403 = withStatusMessages(createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(403, JSON.stringify({ detail })) }));
  const e403 = await errorOf(call403("Product", "Find", []));
  assert.equal(e403.message, KEY_REJECTED_ERROR);
  assert.equal(
    KEY_REJECTED_ERROR,
    "AppSheet rejected the request (HTTP 403). Check that the key belongs to the app whose App Id you entered.",
  );
  assertNoSecrets(e403);

  const call404 = withStatusMessages(createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(404, JSON.stringify({ detail })) }));
  const e404 = await errorOf(call404("ACR", "Find", []));
  assert.equal(e404.message, APP_NOT_FOUND_ERROR);
  assert.equal(APP_NOT_FOUND_ERROR, "AppSheet could not find that app (HTTP 404). Check the App Id.");
  assertNoSecrets(e404);

  const call500 = withStatusMessages(createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(500, JSON.stringify({ detail })) }));
  const e500 = await errorOf(call500("Product", "Add", []));
  assert.ok(e500 instanceof AppSheetHttpError);
  assert.equal(e500.message, "Product Add: HTTP 500: No access for [redacted] with [redacted]");
  assertNoSecrets(e500);
});

test("a 400 saying the app was not found gets the not-found message and keeps status 400", async () => {
  const detail = `REST API invoke request failed: App with id ${APP} not found.`;
  const call = withStatusMessages(createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(400, JSON.stringify({ detail })) }));
  const e = await errorOf(call("Product", "Find", []));
  assert.ok(e instanceof AppSheetHttpError);
  assert.equal(e.message, APP_NOT_FOUND_ERROR);
  assert.equal(e.status, 400);
  assertNoSecrets(e);
});

test("an unrelated 400 keeps the adapter's form, scrubbed of the App Id and key", async () => {
  const detail = `Bad request for app ${APP}: column "Status" is not valid. Key ${KEY}`;
  const call = withStatusMessages(createAppSheetCall({ appId: APP, key: KEY, fetchImpl: fakeFetch(400, JSON.stringify({ detail })) }));
  const e = await errorOf(call("Product", "Add", []));
  assert.ok(e instanceof AppSheetHttpError);
  assert.equal(e.message, 'Product Add: HTTP 400: Bad request for app [redacted]: column "Status" is not valid. Key [redacted]');
  assert.equal(e.status, 400);
  assertNoSecrets(e);
});
