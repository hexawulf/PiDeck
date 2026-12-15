// scripts/generate-openapi.ts — build docs/openapi.json from the route registry
// (server/openapi-registry.ts) with Zod 4 z.toJSONSchema (target openapi-3.0).
//   npm run generate:openapi   write docs/openapi.json
//   npm run check:openapi      drift check: exit 1 if the committed file differs
// author: 0xWulf
// description: generates/validates the OpenAPI 3.0 document at build time
// created: 2026-12-15
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { ROUTE_REGISTRY, type RouteSpec } from "../server/openapi-registry";
import { PIDECK_VERSION } from "../server/version";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Express ":param" → OpenAPI "{param}"; "{*rest}" → "{rest}". */
function openApiPath(path: string): string {
  return path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, "{$1}").replace(/\{\*([A-Za-z_][A-Za-z0-9_]*)\}/g, "{$1}");
}

function pathParams(path: string): string[] {
  return [...path.matchAll(/[:*]([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
}

function operationFor(spec: RouteSpec) {
  const params = pathParams(spec.path).map((name) => ({
    name,
    in: "path" as const,
    required: true,
    schema: { type: "string" },
  }));
  if (spec.query) {
    for (const [name, description] of Object.entries(spec.query)) {
      params.push({ name, in: "query" as const, required: false, description, schema: { type: "string" } });
    }
  }
  const op: Record<string, unknown> = {
    operationId: `${spec.method}_${spec.path.replace(/[^A-Za-z0-9]+/g, "_")}`,
    summary: spec.summary,
    // Data only in this phase: documents who may call it; nothing enforces it yet.
    "x-permission": spec.permission,
    responses: {
      [spec.status ?? 200]: {
        description: "Success",
        ...(spec.status === 204
          ? {}
          : { content: { [spec.contentType ?? "application/json"]: { schema: z.toJSONSchema(spec.responseSchema, { target: "openapi-3.0", unrepresentable: "any" }) } } }),
      },
    },
  };
  if (params.length) op.parameters = params;
  if (spec.requestSchema) {
    op.requestBody = {
      required: true,
      content: { "application/json": { schema: z.toJSONSchema(spec.requestSchema, { target: "openapi-3.0", unrepresentable: "any" }) } },
    };
  }
  if (spec.proxy) op["x-proxy"] = "forwards to the agent route with the same path suffix";
  return op;
}

export function buildOpenApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const spec of ROUTE_REGISTRY) {
    const p = openApiPath(spec.path);
    paths[p] ??= {};
    paths[p][spec.method] = operationFor(spec);
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "PiDeck API",
      version: PIDECK_VERSION,
      description:
        "Same-origin JSON API of the PiDeck hub (and its read-only agents). Generated from server/openapi-registry.ts by `npm run generate:openapi`; the E2E suite validates every real JSON response against these schemas (server/openapi-validate.ts).",
    },
    paths,
    components: {
      securitySchemes: {
        sessionCookie: { type: "apiKey", in: "cookie", name: "pideck.sid" },
        agentBearer: { type: "http", scheme: "bearer" },
      },
    },
  };
}

export function renderOpenApiJson(): string {
  return JSON.stringify(buildOpenApiDocument(), null, 2) + "\n";
}

function main(): void {
  const check = process.argv.includes("--check");
  const outPath = join(root, "docs", "openapi.json");
  // docs/ is in .dockerignore, so it does not exist in the build image; the
  // build runs this script and must not fail on a missing output directory.
  mkdirSync(dirname(outPath), { recursive: true });
  const rendered = renderOpenApiJson();
  if (check) {
    const current = existsSync(outPath) ? readFileSync(outPath, "utf8") : null;
    if (current !== rendered) {
      console.error(`check:openapi: docs/openapi.json is stale — run \`npm run generate:openapi\``);
      process.exit(1);
    }
    console.log(`check:openapi: docs/openapi.json is in sync (${ROUTE_REGISTRY.length} routes)`);
  } else {
    writeFileSync(outPath, rendered);
    console.log(`generate:openapi: wrote docs/openapi.json (${ROUTE_REGISTRY.length} routes, ${rendered.length} bytes)`);
  }
}

// Only as a script: the drift test imports renderOpenApiJson(), and writing the
// file on import would repair a stale document before the test compares it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
