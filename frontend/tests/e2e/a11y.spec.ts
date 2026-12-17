// frontend/tests/e2e/a11y.spec.ts
/**
 * Automated WCAG 2.2 A/AA smoke scan of every top-level page with
 * @axe-core/playwright. It catches regressions between manual screen-reader
 * passes; it does not replace them (axe finds roughly a third to a half of
 * real issues, and none of the "does this make sense when announced" kind).
 *
 * HOW TO RUN (developer, locally):
 *   1. Start the app: start_local
 *   2. Sign in at http://localhost:3000 in your normal browser.
 *   3. DevTools > Application > Cookies > http://localhost:3000 > copy the
 *      value of __session into .scratch/e2e-session.txt at the repo root
 *      (gitignored), or export it as NERD_E2E_SESSION.
 *   4. cd frontend && npx playwright test tests/e2e/a11y.spec.ts
 *
 * WHY A COPIED COOKIE: sign-in is a real Google popup (lib/firebase.ts has no
 * Auth emulator), and Google refuses sign-in from automated browsers. Reusing
 * the HttpOnly session cookie the app itself minted exercises the real auth
 * path with no test-only code in the app. The cookie lasts 8 hours
 * (SESSION_TTL_MS); when it expires the test fails with a message saying so.
 * It is a real session for the real Firebase project, so keep the file in
 * .scratch/ and never commit it.
 *
 * Without a cookie, only /login is scanned and the rest are skipped.
 */

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const AUTHED_ROUTES = [
  "/editor/candidates",
  "/editor/added",
  "/editor/published",
  "/editor/vendors",
  "/records/candidates",
  "/records/added",
  "/records/published",
  "/records/vendors",
  "/vendors",
];

function sessionCookieValue(): string | null {
  const fromEnv = process.env.NERD_E2E_SESSION?.trim();
  if (fromEnv) return fromEnv;
  const file = path.resolve(__dirname, "../../../.scratch/e2e-session.txt");
  if (!existsSync(file)) return null;
  const value = readFileSync(file, "utf8").trim();
  return value || null;
}

async function scan(page: Page, route: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => n.target.join(" ")),
  }));
  await test.info().attach(`axe-${route.replace(/\//g, "_") || "root"}.json`, {
    body: JSON.stringify(summary, null, 2),
    contentType: "application/json",
  });
  expect(summary, `axe violations on ${route}`).toEqual([]);
}

test("login page has no axe violations", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();
  await scan(page, "/login");
});

test.describe("signed-in pages", () => {
  const cookie = sessionCookieValue();

  test.skip(!cookie, "No session cookie: set NERD_E2E_SESSION or write .scratch/e2e-session.txt (see file header).");

  test.beforeEach(async ({ context, baseURL }) => {
    const url = new URL(baseURL ?? "http://localhost:3000");
    await context.addCookies([
      {
        name: "__session",
        value: cookie as string,
        domain: url.hostname,
        path: "/",
        httpOnly: true,
        secure: false,
        sameSite: "Lax",
      },
    ]);
    // The listing preview iframes load ncademi.org's theme CSS, which can
    // take 10+ s per file and holds the page's load event for ~30 s. Block
    // the site so the scan depends only on NERD. The preview's markup is
    // still scanned; its colors are unstyled, so contrast results inside the
    // preview reflect the NCADEMI theme's absence, not NERD's UI.
    await context.route(/^https?:\/\/([^/]*\.)?ncademi\.org\//, (route) => route.abort());
  });

  for (const route of AUTHED_ROUTES) {
    test(`${route} has no axe violations`, async ({ page }) => {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(
        new URL(page.url()).pathname,
        "Redirected to /login: the session cookie is missing, expired or not allowlisted. Copy a fresh one (see file header)."
      ).not.toBe("/login");
      await scan(page, route);
    });
  }
});
