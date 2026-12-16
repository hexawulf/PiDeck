// 4.0 host header (G4): slim header above the dashboard grid on /dashboard and
// /h/<id>/dashboard — name, shared tileState() badge, OS, uptime, sample age —
// and the "Problems on this host" strip only when the host has problems.
import { expect, pollingOnly, test } from "./fixtures";

test.describe("4.0 host header", () => {
  test("local dashboard shows name, state badge, OS, uptime, sample age; no problems strip when healthy", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // a fully healthy hub: no open alerts, no failed services, fresh sample
    await page.route("**/api/overview", async (route) => {
      const res = await route.fetch();
      const overview = await res.json();
      overview.hosts = overview.hosts.map((h: { id: string; alerts: unknown[]; servicesSummary: unknown; sample: unknown }) =>
        h.id === "local" ? { ...h, alerts: [], servicesSummary: { listed: 1, ok: 1, failed: [], down: [] }, sample: { at: overview.generatedAt, cpu: 10, memory: 20, temperature: 40, diskUsage: 30, rxKBs: null, txKBs: null } } : h,
      );
      await route.fulfill({ response: res, json: overview });
    });
    await page.goto("/dashboard");
    await expect(page.getByTestId("host-header")).toBeVisible();
    await expect(page.getByTestId("host-header-name")).not.toBeEmpty();
    const badge = page.getByTestId("host-header").locator("[data-state]");
    await expect(badge).toHaveAttribute("data-state", "healthy");
    await expect(page.getByTestId("host-header")).toContainText(/Up \d/);
    await expect(page.getByTestId("host-header-sample")).toContainText(/Sample .* old/);
    // healthy hub: no problems strip
    await expect(page.getByTestId("host-problems")).toHaveCount(0);
  });

  test("remote dashboard header names the agent", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/h/e2e-agent/dashboard");
    await expect(page.getByTestId("host-header-name")).toContainText("E2E agent");
    await expect(page.getByTestId("host-header").locator("[data-state]")).toHaveAttribute("data-state", /^(healthy|attention)$/);
    await expect(page.getByTestId("host-header")).toContainText(/Up \d|Sample|No sample/);
  });

  test("problems strip appears with an open alert and links to /alerts", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/overview", async (route) => {
      const res = await route.fetch();
      const overview = await res.json();
      overview.hosts = overview.hosts.map((h: { id: string; alerts: unknown[] }) =>
        h.id === "local"
          ? { ...h, alerts: [{ id: 4242, hostId: "local", hostLabel: "hub", type: "disk", severity: "critical", message: "Disk usage above 90% (93.9%)", startedAt: new Date().toISOString(), resolvedAt: null }], servicesSummary: { listed: 1, ok: 1, failed: [], down: [] } }
          : h,
      );
      await route.fulfill({ response: res, json: overview });
    });
    await page.goto("/dashboard");
    const strip = page.getByTestId("host-problems");
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("Problems on this host");
    await expect(strip).toContainText("Disk usage above 90% (93.9%)");
    await expect(page.getByTestId("host-header").locator("[data-state]")).toHaveAttribute("data-state", "attention");
    await strip.getByRole("link", { name: "Alerts" }).click();
    await expect(page).toHaveURL(/\/alerts$/);
  });

  test("offline host: problems strip names it, badge is offline", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/h/e2e-offline/dashboard");
    await expect(page.getByTestId("host-header-name")).toContainText("e2e-offline");
    await expect(page.getByTestId("host-header").locator("[data-state]")).toHaveAttribute("data-state", "offline");
    await expect(page.getByTestId("host-problems")).toContainText("offline");
  });

  test("quiet window hides the problems strip", async ({ page }) => {
    await pollingOnly(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/api/overview", async (route) => {
      const res = await route.fetch();
      const overview = await res.json();
      overview.hosts = overview.hosts.map((h: { id: string; alerts: unknown[]; quietUntil?: string }) =>
        h.id === "local"
          ? { ...h, sample: { at: overview.generatedAt, cpu: 1, memory: 1, temperature: 40, diskUsage: 1, rxKBs: 0, txKBs: 0 }, quietUntil: new Date(Date.now() + 3600_000).toISOString(), alerts: [{ id: 4243, hostId: "local", hostLabel: "hub", type: "disk", severity: "critical", message: "Disk usage above 90%", startedAt: new Date().toISOString(), resolvedAt: null }], servicesSummary: { listed: 1, ok: 1, failed: [], down: [] } }
          : h,
      );
      await route.fulfill({ response: res, json: overview });
    });
    await page.goto("/dashboard");
    await expect(page.getByTestId("host-header")).toBeVisible();
    await expect(page.getByTestId("host-problems")).toHaveCount(0);
  });
});
