// Settings -> Alert Notifications: add webhook channel, verify SSRF metadata block,
// deliver test notification to a local throwaway HTTP receiver, verify HMAC signature,
// secret masking, and clean deletion.
import crypto from "crypto";
import http from "http";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

test.use({ viewport: { width: 1280, height: 900 } });

test("configure webhook channel, block metadata SSRF, send signed test, and delete", async ({ page }) => {
  const received: Array<{ body: string; signature?: string; event?: string }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      received.push({
        body: Buffer.concat(chunks).toString("utf8"),
        signature: req.headers["x-pideck-signature-256"] as string | undefined,
        event: req.headers["x-pideck-event"] as string | undefined,
      });
      res.statusCode = 200;
      res.end("ok");
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("expected tcp address");
  const receiverUrl = `http://127.0.0.1:${addr.port}/pideck-hook`;
  const secretCanary = "e2e-webhook-secret-canary-987654";

  try {
    await page.goto("/settings");
    const panel = page.getByTestId("notifications-panel");
    await expect(panel).toBeVisible();

    // 1. Verify cloud metadata URL is rejected by SSRF guard.
    await page.getByTestId("add-notification-channel").click();
    await page.fill("#notif-name", "Blocked Metadata");
    await page.fill("#notif-url", "http://169.254.169.254/latest/meta-data/");
    await page.getByTestId("save-notification-channel").click();
    await expect(page.getByTestId("notification-feedback")).toContainText(/blocked|egress/i);

    // 2. Create real local receiver channel with HMAC secret.
    await page.fill("#notif-name", "E2E Receiver");
    await page.fill("#notif-url", receiverUrl);
    await page.fill("#notif-secret", secretCanary);
    await page.getByTestId("save-notification-channel").click();
    await expect(page.getByTestId("notification-feedback")).toContainText("Notification channel added");

    // Secret must never appear in the page DOM or /api/notifications/channels response.
    await expect(panel).not.toContainText(secretCanary);
    const channelsText = await page.evaluate(async () => (await fetch("/api/notifications/channels")).text());
    expect(channelsText).not.toContain(secretCanary);

    // 3. Send test notification and verify receiver got valid HMAC-signed JSON.
    const testBtn = panel.locator("[data-testid^='test-channel-']").first();
    await testBtn.click();
    await expect(page.getByTestId("notification-feedback")).toContainText("Test notification delivered");

    expect(received).toHaveLength(1);
    expect(received[0].event).toBe("test");
    const expectedSig = `sha256=${crypto.createHmac("sha256", secretCanary).update(received[0].body).digest("hex")}`;
    expect(received[0].signature).toBe(expectedSig);

    // Delivery appears in Recent deliveries table.
    const table = page.getByTestId("notification-deliveries-table");
    await expect(table).toContainText("E2E Receiver");
    await expect(table).toContainText("sent");
    await expect(table).toContainText("HTTP 200");

    // Accessibility check on the notifications panel.
    const axe = await new AxeBuilder({ page }).include("[data-testid='notifications-panel']").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

    // 4. Clean up channel.
    const deleteBtn = panel.locator("[data-testid^='delete-channel-']").first();
    await deleteBtn.click();
    await expect(page.getByTestId("notification-feedback")).toContainText("Notification channel removed");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("Uptime Kuma channel: pasted push URL keeps the token secret, test pushes status=up (3.2)", async ({ page }) => {
  const hits: URL[] = [];
  const server = http.createServer((req, res) => {
    hits.push(new URL(req.url ?? "/", "http://127.0.0.1"));
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end('{"ok":true}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("expected tcp address");
  const token = "e2eKumaPushToken777";
  const base = `http://127.0.0.1:${addr.port}/api/push/`;

  try {
    await page.goto("/settings");
    const panel = page.getByTestId("notifications-panel");
    await page.getByTestId("add-notification-channel").click();
    await page.fill("#notif-name", "E2E Kuma");
    await page.selectOption("#notif-type", "kuma");
    await expect(page.getByTestId("kuma-help")).toContainText("180 seconds");
    await expect(page.locator("label[for='notif-secret']")).toHaveText("Push token (taken from the URL)");
    await page.fill("#notif-url", `${base}${token}?status=up&msg=OK&ping=`);
    await page.getByTestId("save-notification-channel").click();
    await expect(page.getByTestId("notification-feedback")).toContainText("Notification channel added");

    const item = panel.locator("li", { hasText: "E2E Kuma" });
    await expect(item).toContainText(base);
    await expect(item).toContainText("Secret set");
    await expect(panel).not.toContainText(token);
    const channelsText = await page.evaluate(async () => (await fetch("/api/notifications/channels")).text());
    expect(channelsText).not.toContain(token);

    await item.locator("[data-testid^='test-channel-']").click();
    await expect(page.getByTestId("notification-feedback")).toContainText("Test notification delivered");
    const test = hits.find((u) => u.searchParams.get("msg")?.startsWith("Test notification"));
    expect(test?.pathname).toBe(`/api/push/${token}`);
    expect(test?.searchParams.get("status")).toBe("up");

    const axe = await new AxeBuilder({ page }).include("[data-testid='notifications-panel']").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

    await item.locator("[data-testid^='delete-channel-']").click();
    await expect(page.getByTestId("notification-feedback")).toContainText("Notification channel removed");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
