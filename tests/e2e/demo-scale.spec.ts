// S6: /demo?hosts=N scale mode (clamped, deterministic) and batched tile
// rendering on /hosts above 30 hosts. Synthetic data only.
import { expect, test } from "./fixtures";

test.describe("demo scale mode ?hosts=N (S6)", () => {
  test("?hosts=50 lists 50 hosts and renders tiles in batches of 30", async ({ page }) => {
    await page.goto("/demo/hosts?hosts=50");
    await expect(page.getByTestId("hosts-overview")).toBeVisible();
    // Which hosts come first depends on the time of day: hosts with an incident sort
    // to the top and the demo's incidents follow the clock. Check names after expanding.
    // "All (50)" filter label reflects the clamped count
    await expect(page.getByRole("button", { name: "All (50)" })).toBeVisible();
    // Batched rendering: only the first 30 tiles are in the DOM initially
    await expect(page.locator('[data-testid="hosts-overview"] [data-testid^="host-tile-"]')).toHaveCount(30);
    await expect(page.getByTestId("hosts-sentinel")).toContainText("Showing 30 of 50");
    // Scrolling the sentinel into view reveals the rest
    await page.getByTestId("hosts-sentinel").scrollIntoViewIfNeeded();
    await expect(page.locator('[data-testid="hosts-overview"] [data-testid^="host-tile-"]')).toHaveCount(50);
    for (const id of ["local", "demo-05", "demo-50"]) await expect(page.getByTestId(`host-tile-${id}`)).toBeVisible();
    await expect(page.getByTestId("hosts-sentinel")).toHaveCount(0);
  });

  test("bad ?hosts= values clamp: 0, -1, text -> 4 hosts; 1e9 -> 100", async ({ page }) => {
    for (const [param, count] of [["0", 4], ["-1", 4], ["abc", 4], ["1e9", 100]] as const) {
      await page.goto(`/demo/hosts?hosts=${param}`);
      await expect(page.getByTestId("hosts-overview")).toBeVisible();
      await expect(page.getByRole("button", { name: `All (${count})` })).toBeVisible();
      await expect(page.locator('[data-testid="hosts-overview"] [data-testid^="host-tile-"]')).toHaveCount(Math.min(count, 30));
    }
  });

  test("same N gives the same host list (deterministic)", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z")); // an incident may start between the two loads
    const first: string[] = [];
    await page.goto("/demo/hosts?hosts=8");
    await expect(page.getByTestId("host-tile-demo-08")).toBeVisible();
    first.push(...(await page.locator('[data-testid^="host-tile-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!))));
    await page.goto("/demo/hosts?hosts=8");
    await expect(page.getByTestId("host-tile-demo-08")).toBeVisible();
    const second = await page.locator('[data-testid^="host-tile-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!));
    expect(second).toEqual(first);
    expect(first).toContain("host-tile-local");
    expect(first).toContain("host-tile-demo-05");
  });

  test("a scale host deep link serves its fixture model's dashboard", async ({ page }) => {
    await page.goto("/demo/hosts?hosts=6");
    await expect(page.getByTestId("host-tile-demo-06")).toBeVisible();
    await page.getByTestId("host-tile-demo-06").click();
    await expect(page).toHaveURL(/\/demo\/h\/demo-06\/dashboard$/);
    await expect(page.locator('[data-widget="system-info"]')).toBeVisible();
  });
});
