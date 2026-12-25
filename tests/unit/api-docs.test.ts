// tests/unit/api-docs.test.ts — route-registry guard (replaces the old prose
// guard that only checked docs/API.md). Every hub/agent route registered in the
// server sources must be present in server/openapi-registry.ts with a response
// schema, docs/openapi.json must be in sync with the registry, and the registry
// itself must be well-formed. The registry's `permission` field is data only.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTE_REGISTRY, findRoute } from "../../server/openapi-registry";
import { registryIsComplete } from "../../server/openapi-validate";
import { renderOpenApiJson } from "../../scripts/generate-openapi";

const root = path.resolve(__dirname, "../..");

function extractPaths(filePath: string, prefix = ""): string[] {
  const src = fs.readFileSync(path.join(root, filePath), "utf8");
  const found: string[] = [];
  const direct = /\b(?:app|router|r|[a-zA-Z]+Router)\.(get|post|put|delete|patch)\s*(?:<[^>]+>)?\(\s*["'`]([^"'`]+)["'`]/g;
  let m: RegExpExecArray | null;
  while ((m = direct.exec(src)) !== null) {
    const raw = m[2];
    const methods = ["get", "post", "put", "delete", "patch"];
    const method = m[1].toLowerCase();
    if (!methods.includes(method)) continue;
    if (raw.includes("${action}")) {
      for (const action of ["restart", "stop"]) {
        const full = prefix ? `${prefix}${raw.replace("${action}", action)}` : raw.replace("${action}", action);
        if (full.startsWith("/api/") || full === "/healthz") found.push(`${method.toUpperCase()} ${full.replace(/\/+$/, "") || full}`);
      }
      continue;
    }
    const full = prefix ? (raw === "/" ? prefix : `${prefix}${raw}`) : raw;
    if (full.startsWith("/api/") || full === "/healthz") {
      found.push(`${method.toUpperCase()} ${full.replace(/\/+$/, "") || full}`);
    }
  }
  return found;
}

function registeredRoutes(): string[] {
  return [
    "GET /healthz",
    ...extractPaths("server/routes.ts"),
    ...extractPaths("server/routes/auth.ts"),
    ...extractPaths("server/routes/apps.ts"),
    ...extractPaths("server/routes/cron.ts"),
    ...extractPaths("server/routes/hosts.ts"),
    ...extractPaths("server/routes/fleet.ts"),
    ...extractPaths("server/routes/alert-policies.ts"),
    ...extractPaths("server/routes/alert-history.ts"),
    ...extractPaths("server/routes/audit.ts"),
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
  ];
}

describe("route registry (replaces the docs/API.md prose guard)", () => {
  it("covers every route registered in the server sources, with schemas", () => {
    const registered = [...new Set(registeredRoutes())];
    expect(registered.length).toBeGreaterThanOrEqual(40);
    const missing = registered.filter((route) => {
      const [method, ...rest] = route.split(" ");
      return !findRoute(method, rest.join(" "));
    });
    expect(missing, `routes missing from the OpenAPI registry: ${missing.join(", ")}`).toEqual([]);
  });

  it("has no duplicates and every entry has a response schema", () => {
    expect(registryIsComplete()).toEqual([]);
  });

  it("docs/openapi.json is in sync with the registry (drift check)", () => {
    const committed = fs.readFileSync(path.join(root, "docs", "openapi.json"), "utf8");
    expect(committed).toBe(renderOpenApiJson());
  });

  it("importing the generator never writes docs/openapi.json (it would hide drift)", () => {
    const src = fs.readFileSync(path.join(root, "scripts/generate-openapi.ts"), "utf8");
    expect(src.slice(src.indexOf("function main()"))).toContain("writeFileSync(outPath");
    expect(src).toMatch(/^if \(process\.argv\[1\][^\n]*import\.meta\.url\)\) main\(\);$/m);
  });

  it("permission is recorded as data for every route", () => {
    for (const spec of ROUTE_REGISTRY) {
      expect(typeof spec.permission, `${spec.method} ${spec.path}`).toBe("string");
      expect(["public", "session", "session+rate-limited", "agent-bearer"]).toContain(spec.permission);
    }
  });
});
