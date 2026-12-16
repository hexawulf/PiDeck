// 4.0 fleet home (G3): cards by default, dense table as a remembered choice at
// ≥768 px (not offered below), problems-first ordering with the shared
// tileState(), and the 24 h heatmap that fetches /api/history ONLY when opened.
import { expect, pollingOnly, test } from "./fixtures";

test.describe("4.0 fleet home", () => {
  test("cards by default at 1440; toggle to table; remembered across reload", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/hosts");
    await expect(page.getByTestId("hosts-overview")).toBeVisible();
    await expect(page.getByTestId("hosts-table")).toHaveCount(0);
    await expect(page.getByTestId("fleet-view-cards")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("fleet-view-table").click();
    await expect(page.getByTestId("hosts-table")).toBeVisible();
    await expect(page.getByTestId("hosts-overview")).toHaveCount(0);
    await expect(page.getByTestId("fleet-view-table")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("host-row-local")).toBeVisible();
    // row click-through goes to the host dashboard
    await page.getByTestId("host-row-link-e2e-agent").click();
    await expect(page).toHaveURL(/\/h\/e2e-agent\/dashboard$/);
    // remembered
    await page.goto("/hosts");
    await expect(page.getByTestId("hosts-table")).toBeVisible();
    // back to cards for other tests
    await page.getByTestId("fleet-view-cards").click();
    await expect(page.getByTestId("hosts-overview")).toBeVisible();
    await page.evaluate(() => localStorage.removeItem("pideck:fleet-view:v1"));
  });

  test("below 768 px the toggle is not offered and cards render", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/hosts");
    await expect(page.getByTestId("fleet-view-toggle")).toHaveCount(0);
    await expect(page.getByTestId("hosts-overview")).toBeVisible();
    await expect(page.getByTestId("host-tile-local")).toBeVisible();
  });

  test("problems first with the shared tileState(); state icon in every card", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/overview", async (route) => {
      const res = await route.fetch();
      const overview = await res.json();
      // fully deterministic: every host's state is set here, not inherited from
      // whatever the shared test server currently reports
      const clean = { alerts: [], servicesSummary: { listed: 1, ok: 1, failed: [], down: [] } };
      const freshSample = { at: overview.generatedAt, cpu: 10, memory: 20, temperature: 40, diskUsage: 30, rxKBs: null, txKBs: null };
      overview.hosts = overview.hosts.map((h: { id: string; status: string }) => {
        if (h.id === "e2e-agent") return { ...h, status: "online", ...clean, sample: freshSample, alerts: [{ id: 7, hostId: "e2e-agent", hostLabel: "E2E agent", type: "temperature", severity: "warning", message: "Temperature above threshold", startedAt: new Date().toISOString(), resolvedAt: null }] };
        if (h.id === "e2e-offline") return { ...h, status: "offline", ...clean, sample: null };
        return { ...h, status: "online", ...clean, sample: freshSample }; // fresh sample: not "stale sample" attention in the sampler-off E2E hub
      });
      await route.fulfill({ response: res, json: overview });
    });
    await page.goto("/hosts");
    const tiles = page.getByTestId("hosts-overview").locator("a[data-testid^='host-tile-']");
    // offline first, then the host with an open alert, then healthy ones
    await expect(tiles.first()).toHaveAttribute("data-testid", "host-tile-e2e-offline");
    await expect(tiles.nth(1)).toHaveAttribute("data-testid", "host-tile-e2e-agent");
    await expect(page.getByTestId("host-tile-e2e-agent").locator('[data-state="attention"]')).toBeVisible();
    await expect(page.getByTestId("host-tile-e2e-offline").locator('[data-state="offline"]')).toBeVisible();
    await expect(page.getByTestId("host-tile-local").locator('[data-state="healthy"]')).toBeVisible();
  });

  test("heatmap fetches /api/history only after it is opened", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const asked: string[] = [];
    await page.route("**/api/history**", (route) => {
      asked.push(new URL(route.request().url()).search);
      return route.fulfill({
        json: Array.from({ length: 48 }, (_, i) => ({
          id: i + 1,
          timestamp: new Date(Date.now() - (48 - i) * 1800_000).toISOString().replace("T", " ").slice(0, 19),
          cpuUsage: 20 + i, memoryUsage: 40, temperature: 50, diskReadSpeed: 1, diskWriteSpeed: 1, networkRx: 1, networkTx: 1,
        })),
      });
    });
    await page.goto("/hosts");
    await expect(page.getByTestId("host-tile-local")).toBeVisible();
    await page.waitForTimeout(1200);
    expect(asked.filter((s) => s.includes("host=local"))).toEqual([]); // nothing before opening
    await expect(page.getByTestId("heatmap-local")).toHaveCount(0);
    await page.getByTestId("heatmap-toggle-local").click();
    await expect(page.getByTestId("heatmap-local")).toBeVisible();
    expect(asked).toContain("?host=local&range=24h"); // exactly one on-demand read
    await expect(page.getByTestId("heatmap-local").locator('[data-testid^="heatmap-cell-local-"]')).toHaveCount(24);
    // closing does not refetch; reopening reuses the cached query (staleTime 5 min)
    await page.getByTestId("heatmap-toggle-local").click();
    await page.getByTestId("heatmap-toggle-local").click();
    await expect(page.getByTestId("heatmap-local")).toBeVisible();
    expect(asked.filter((s) => s.includes("host=local"))).toHaveLength(1);
  });
});
