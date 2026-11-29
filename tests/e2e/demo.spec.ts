// Synthetic demo isolation: fixture-only page, no API requests or signed-in data.
import { expect, test } from "./fixtures";

test("public interactive demo uses synthetic fixtures and never calls the API", async ({ page }) => {
  const apiRequests: string[] = [];
  await page.route("**/api/**", (route) => { apiRequests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`); return route.abort(); });
  await page.goto("/demo");
  await expect(page.getByTestId("demo-banner")).toContainText("Synthetic demo");
  await expect(page.getByTestId("demo-summary")).toContainText("2");
  await page.getByTestId("demo-host-nas").click();
  await expect(page.getByRole("heading", { name: "nas", level: 2 })).toBeVisible();
  await page.getByRole("tab", { name: "Services" }).click();
  await expect(page.getByTestId("demo-services")).toContainText("No synthetic services");
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  expect(apiRequests).toEqual([]);
});
