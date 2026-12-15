// Re-export shim: the response schemas moved to shared/api-schemas.ts so the
// server route registry (server/openapi-registry.ts) and the client widgets
// validate against ONE source. Import from "@shared/api-schemas" in new code.
export * from "@shared/api-schemas";
