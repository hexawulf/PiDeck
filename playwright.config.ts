import { defineConfig, devices } from "@playwright/test";

// E2E runs against a separate build on :5017 (5007 is PiTasker) (scripts/e2e-server.sh), never prod.
// X-Forwarded-Proto mimics nginx so the `secure` session cookie is issued.
// PW_CHROMIUM: optional browser binary path to use instead of Playwright's download.
// PW_BLOB=1: emit a mergeable blob report (CI shards; merge with
//   `npx playwright merge-reports --reporter=html ./all-blob-reports`).
// PW_BLOB_DIR: blob output dir (default blob-report), so sequential local
//   shard runs don't overwrite each other.
const PORT = Number(process.env.E2E_PORT || 5017);
const baseURL = `http://localhost:${PORT}`;
const executablePath = process.env.PW_CHROMIUM || undefined;
const blob = process.env.PW_BLOB === "1";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: blob
    ? [["blob", { outputDir: process.env.PW_BLOB_DIR ?? "blob-report" }]]
    : [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL,
    extraHTTPHeaders: { "X-Forwarded-Proto": "https" },
    screenshot: "only-on-failure",
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: ".e2e/state.json" },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    command: "bash scripts/e2e-server.sh",
    url: `${baseURL}/healthz`,
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
