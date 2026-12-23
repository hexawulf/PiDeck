// Shared E2E fixture. SAFETY (E15): any request that could change the host —
// system update, docker/pm2 actions, running a cron job — is aborted and fails
// the test. Read-only GETs (e.g. listing containers) pass through.
import { test as base, expect, type Page } from "@playwright/test";

const DESTRUCTIVE = [/\/api\/system\/update\b/, /\/api\/docker\//, /\/api\/pm2\//, /\/api\/cron\/run\b/];

export const test = base.extend<{ destructiveGuard: void }>({
  destructiveGuard: [
    async ({ page }, use) => {
      const attempts: string[] = [];
      await page.route(
        (url) => DESTRUCTIVE.some((re) => re.test(url.pathname)),
        (route) => {
          const req = route.request();
          if (req.method() === "GET") return route.continue();
          attempts.push(`${req.method()} ${new URL(req.url()).pathname}`);
          return route.abort("blockedbyclient");
        },
      );
      await use();
      expect(attempts, "test attempted a destructive request").toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Block the live channel (S3), so the page polls. For specs that stub polled
 * endpoints with page.route (the stream would deliver the real values) or that
 * test polling itself. The stream has its own spec: live.spec.ts.
 */
export const pollingOnly = (page: Page) => page.route((url) => url.pathname === "/api/stream", (route) => route.abort());

/**
 * Answer a polled endpoint with the server's real JSON, read once now and changed by `edit`.
 * Don't call route.fetch() inside a route handler of a polled endpoint: a poll that is still being
 * fetched when the test ends fails it with "Response has been disposed".
 */
export async function stubFromServer<T>(page: Page, path: string, edit: (body: T) => T): Promise<void> {
  const res = await page.request.get(path);
  expect(res.ok(), `GET ${path}`).toBe(true);
  const json = edit((await res.json()) as T);
  await page.route((url) => url.pathname === path, (route) => route.fulfill({ json }));
}

/** What the specs change in /api/overview. */
export type OverviewStub = {
  generatedAt: string;
  hosts: { id: string; status: string; version: string | null; sample: { at: string } | null; alerts: unknown[]; servicesSummary: unknown }[];
};

export { expect };
