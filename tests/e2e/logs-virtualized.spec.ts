// Virtualized 50,000-line log viewer: DOM node bound (<= 300), scroll & find timing,
// Enter / Shift+Enter match stepping, wrap toggle, follow auto-pause + Jump to latest,
// keyboard reachability, and axe-core clean.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

test.use({ viewport: { width: 1280, height: 900 } });

function build50kFixture(): string {
  const lines = new Array<string>(50_000);
  const needles = new Set([50, 12_500, 25_000, 37_500, 49_950]);
  for (let i = 0; i < 50_000; i++) {
    if (needles.has(i)) {
      lines[i] = `2026-12-05T12:00:00Z ERROR 192.0.2.10 line=${i} CRITICAL_NEEDLE token=[REDACTED]`;
    } else {
      lines[i] = `2026-12-05T12:00:00Z INFO 192.0.2.10 line=${i} worker heartbeat ok`;
    }
  }
  return lines.join("\n");
}

test("50,000-line log stays <= 300 DOM nodes with fast scroll, match stepping, wrap, follow pause, and axe clean", async ({ page }) => {
  const payload = build50kFixture();

  await page.route("**/api/hostlogs", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "virtual_50k",
          name: "virtual-50k.log",
          label: "Virtual 50k",
          path: "/var/log/virtual-50k.log",
          size: payload.length,
          mtime: "2026-12-05T12:00:00.000Z",
          source: "project",
        },
      ]),
    });
  });

  await page.route("**/api/hostlogs/virtual_50k*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/plain; charset=utf-8",
      headers: {
        "X-PiDeck-Redacted": "5",
        "X-PiDeck-Truncated": "0",
      },
      body: payload,
    });
  });

  await page.goto("/logs?log=virtual_50k");
  await expect(page.getByTestId("log-line-count")).toContainText("50,000 lines");

  const viewport = page.getByTestId("virtual-log-viewport");
  await expect(viewport).toBeVisible();

  // Assert DOM line node bound at initial render.
  const initialNodes = await viewport.locator("[data-testid='log-line']").count();
  expect(initialNodes).toBeGreaterThan(5);
  expect(initialNodes).toBeLessThanOrEqual(300);

  // Scroll deep into the 50k-line file and measure latency + DOM node bound.
  const scrollDurationMs = await viewport.evaluate(async (el) => {
    const start = performance.now();
    el.scrollTop = Math.floor(el.scrollHeight * 0.5);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - start;
  });
  expect(scrollDurationMs).toBeLessThan(1500);
  const midNodes = await viewport.locator("[data-testid='log-line']").count();
  expect(midNodes).toBeLessThanOrEqual(300);

  // Find-in-lines match highlighting + Enter / Shift+Enter stepping.
  const findInput = page.getByTestId("log-find-input");
  const filterStart = Date.now();
  await findInput.fill("CRITICAL_NEEDLE");
  await expect(page.getByTestId("match-counter")).toHaveText("1 / 5");
  expect(Date.now() - filterStart).toBeLessThan(2000);
  await expect(viewport.locator("mark[data-match-active='true']").first()).toBeVisible();

  await findInput.press("Enter");
  await expect(page.getByTestId("match-counter")).toHaveText("2 / 5");
  await findInput.press("Shift+Enter");
  await expect(page.getByTestId("match-counter")).toHaveText("1 / 5");

  // Wrap toggle switches aria-pressed.
  const wrapBtn = page.getByTestId("toggle-wrap-lines");
  await expect(wrapBtn).toHaveAttribute("aria-pressed", "true");
  await wrapBtn.click();
  await expect(wrapBtn).toHaveAttribute("aria-pressed", "false");
  await wrapBtn.click();
  await expect(wrapBtn).toHaveAttribute("aria-pressed", "true");

  // Follow mode -> scroll up pauses follow and surfaces "Jump to latest" pill.
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await viewport.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  const jumpPill = page.getByTestId("jump-to-latest");
  await expect(jumpPill).toBeVisible();
  await expect(jumpPill).toContainText("Follow paused");
  await jumpPill.click();
  await expect(jumpPill).toBeHidden();

  // Keyboard reachability: viewport is focusable.
  await viewport.focus();
  await expect(viewport).toBeFocused();

  // Accessibility check: 0 serious/critical axe findings.
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
});
