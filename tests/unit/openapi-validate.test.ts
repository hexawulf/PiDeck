// The E2E-only validator must see every JSON route, however it is mounted, and
// the generated document must carry the real paths.
import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openApiValidateMiddleware } from "../../server/openapi-validate";
import { findRoute, ROUTE_REGISTRY } from "../../server/openapi-registry";
import { buildOpenApiDocument } from "../../scripts/generate-openapi";

describe("openApiValidateMiddleware coverage", () => {
  let server: ReturnType<express.Express["listen"]>;
  let base = "";

  beforeAll(async () => {
    const app = express();
    app.use(openApiValidateMiddleware());
    const router = express.Router();
    router.get("/system/info", (_req, res) => void res.json({ wrong: true }));
    app.use("/api", router);
    app.get("/api/alerts", (_req, res) => void res.json({ wrong: true }));
    app.get("/api/hosts/:id/{*rest}", (req, res) => {
      if (req.params.id === "down") return void res.status(502).json({ offline: true, host: "down" });
      res.json({ wrong: true });
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it.each([
    ["a route on the app", "/api/alerts"],
    ["a route on a mounted router", "/api/system/info?x=1"],
    ["an agent answer through the hub proxy", "/api/hosts/node2/api/system/info"],
  ])("rejects a wrong body from %s", async (_name, path) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await fetch(base + path)).status).toBe(500);
    expect(error).toHaveBeenCalledOnce();
  });

  it("passes the proxy's own error shapes through", async () => {
    const res = await fetch(`${base}/api/hosts/down/api/system/info`);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ offline: true, host: "down" });
  });
});

describe("response schemas match what the routes send", () => {
  it("accepts a container with an exposed but unpublished port", () => {
    const container = {
      id: "abc", name: "db", image: "postgres:18", state: "running", status: "Up 2 hours",
      ports: [{ private: 5432, type: "tcp" }, { private: 80, public: 8080, ip: "127.0.0.1", type: "tcp" }], createdAt: 1, labels: {},
    };
    const ports = (findRoute("get", "/api/docker/containers")!.responseSchema).safeParse({ containers: [container] });
    expect(ports.error?.issues.filter((i) => i.path.includes("ports")) ?? []).toEqual([]);
  });
});

describe("generated OpenAPI paths", () => {
  const paths = buildOpenApiDocument().paths as Record<string, Record<string, { parameters?: { name: string; in: string }[] }>>;

  it("keep every separator of the Express path", () => {
    expect(Object.keys(paths)).toEqual(expect.arrayContaining(["/api/docker/containers/{id}/restart", "/api/hosts/{id}/{rest}"]));
    for (const spec of ROUTE_REGISTRY) {
      const expected = spec.path.split("/").map((s) => s.replace(/^:(\w+)$/, "{$1}").replace(/^\{\*(\w+)\}$/, "{$1}")).join("/");
      expect(Object.keys(paths)).toContain(expected);
    }
  });

  it("document the real success status and body type", () => {
    const responses = (path: string, method: string) => (buildOpenApiDocument().paths[path][method] as { responses: Record<string, { content?: object }> }).responses;
    expect(responses("/healthz", "get")).toEqual({ 204: { description: "Success" } });
    expect(Object.keys(responses("/api/quiet-windows", "post"))).toEqual(["201"]);
    expect(Object.keys(responses("/api/system/update", "post"))).toEqual(["202"]);
    expect(Object.keys(responses("/api/hostlogs/{id}", "get")[200].content!)).toEqual(["text/plain"]);
  });

  it("declare exactly the parameters in the path", () => {
    for (const [path, ops] of Object.entries(paths)) {
      const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const op of Object.values(ops)) {
        expect((op.parameters ?? []).filter((p) => p.in === "path").map((p) => p.name), path).toEqual(inPath);
      }
    }
  });
});
