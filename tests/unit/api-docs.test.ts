// Contract guard: fails if any registered hub or agent API route is missing from docs/API.md.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const apiDoc = fs.readFileSync(path.join(root, "docs/API.md"), "utf8");

function extractPaths(filePath: string, prefix = ""): string[] {
  const src = fs.readFileSync(path.join(root, filePath), "utf8");
  const found: string[] = [];
  // Match app.get/post/put/delete("/path") and router.get/post/put/delete("/path")
  const direct = /\b(?:app|router|r|[a-zA-Z]+Router)\.(get|post|put|delete|patch)\s*(?:<[^>]+>)?\(\s*["'`]([^"'`]+)["'`]/g;
  let m: RegExpExecArray | null;
  while ((m = direct.exec(src)) !== null) {
    const raw = m[2];
    if (raw.includes("${action}")) {
      // Expanded below for pm2 restart/stop loop
      found.push(raw.replace("${action}", "restart"));
      found.push(raw.replace("${action}", "stop"));
      continue;
    }
    const full = prefix ? (raw === "/" ? prefix : `${prefix}${raw}`) : raw;
    if (full.startsWith("/api/") || full === "/healthz") {
      found.push(full);
    }
  }
  return found;
}

describe("docs/API.md completeness", () => {
  it("documents every registered hub and agent route", () => {
    const registered = new Set<string>([
      "/healthz",
      ...extractPaths("server/routes.ts"),
      ...extractPaths("server/routes/auth.ts"),
      ...extractPaths("server/routes/apps.ts"),
      ...extractPaths("server/routes/cron.ts"),
      ...extractPaths("server/routes/hosts.ts"),
      ...extractPaths("server/routes/fleet.ts"),
      ...extractPaths("server/routes/alert-policies.ts"),
      ...extractPaths("server/routes/notifications.ts"),
      ...extractPaths("server/routes/inventory.ts"),
      ...extractPaths("server/routes/diagnostics.ts"),
      ...extractPaths("server/routes/system.ts", "/api"),
      ...extractPaths("server/routes/metrics.ts", "/api"),
      ...extractPaths("server/routes/network.ts", "/api"),
      ...extractPaths("server/routes/docker.ts", "/api"),
      ...extractPaths("server/routes/pm2.ts", "/api"),
      ...extractPaths("server/routes/hostLogs.ts", "/api/hostlogs"),
      ...extractPaths("server/routes/nvme.ts"),
      ...extractPaths("server/routes/thermalZones.ts"),
      ...extractPaths("server/routes/powerStatus.ts"),
      ...extractPaths("server/agent.ts"),
    ]);

    expect(registered.size).toBeGreaterThanOrEqual(40);
    const missing = [...registered].filter((route) => !apiDoc.includes(`\`${route}\``));
    expect(missing, `Routes missing from docs/API.md: ${missing.join(", ")}`).toEqual([]);
  });
});
