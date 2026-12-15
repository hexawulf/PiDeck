// server/openapi-validate.ts — E2E-only contract enforcement. When the E2E
// harness sets PIDECK_OPENAPI_VALIDATE=1 (scripts/e2e-server.sh only), every
// real JSON response is validated against the route registry
// (server/openapi-registry.ts): 2xx against the route's responseSchema, 4xx/5xx
// against { message: string }. A mismatch fails the response with a 500 that
// names the route and the issues, so a spec fails loudly instead of rendering
// garbage. Production never sets the variable, so behaviour is unchanged.
import type { NextFunction, Request, Response } from "express";
import { ERROR_RESPONSE_SCHEMA, findRoute, ROUTE_REGISTRY } from "./openapi-registry";

export function openApiValidationEnabled(): boolean {
  return process.env.PIDECK_OPENAPI_VALIDATE === "1";
}

/**
 * Full concrete path of the request (trailing slash normalized). From
 * originalUrl: inside a mounted router req.path has lost its "/api" prefix.
 */
function routePath(req: Request): string {
  const raw = req.originalUrl.split("?", 1)[0];
  return raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
}

function forwardedAgentPath(req: Request): string | null {
  return /^\/api\/hosts\/[^/]+(\/api\/.+)$/.exec(routePath(req))?.[1] ?? null;
}

export function openApiValidateMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const originalJson = res.json.bind(res);
    let validating = false;
    res.json = (body: unknown) => {
      if (validating) return originalJson(body);
      const path = routePath(req);
      let spec = findRoute(req.method, path);
      let proxied = false;
      if (spec?.proxy) {
        // The forwarded agent path owns the 2xx schema; proxy error shapes
        // ({offline|auth|badResponse}) are the hub's own, not {message}.
        proxied = true;
        if (res.statusCode >= 400) return originalJson(body);
        const forwarded = forwardedAgentPath(req);
        spec = forwarded ? findRoute(req.method, forwarded) : undefined;
      }
      if (!spec) return originalJson(body);
      const schema = res.statusCode >= 400 ? ERROR_RESPONSE_SCHEMA : spec.responseSchema;
      const result = schema.safeParse(body);
      if (result.success) return originalJson(body);
      const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
      console.error(`[openapi] ${req.method} ${path}${proxied ? " (proxied)" : ""} response does not match the registry schema: ${issues}`);
      validating = true;
      try {
        res.status(500);
        return originalJson({ message: `OpenAPI validation failed for ${req.method} ${path}`, issues: result.error.issues });
      } finally {
        validating = false;
      }
    };
    next();
  };
}

/** Every registry entry must have a schema (the completeness contract). */
export function registryIsComplete(): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const spec of ROUTE_REGISTRY) {
    const key = `${spec.method} ${spec.path}`;
    if (seen.has(key)) problems.push(`duplicate route: ${key}`);
    seen.add(key);
    if (!spec.responseSchema) problems.push(`missing responseSchema: ${key}`);
  }
  return problems;
}
