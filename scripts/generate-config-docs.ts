// scripts/generate-config-docs.ts — regenerate .env.example and docs/CONFIG.md
// from the one env schema (server/config-schema.ts). Run: npm run generate:config-docs
// author: 0xWulf
// description: writes the two generated files; tests/unit/config-docs.test.ts fails on drift
// created: 2026-12-15
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { renderEnvExample, renderConfigMd } from "../server/config-schema";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const envExample = renderEnvExample();
const configMd = renderConfigMd();
writeFileSync(join(root, ".env.example"), envExample);
writeFileSync(join(root, "docs", "CONFIG.md"), configMd);
console.log(`generate-config-docs: wrote .env.example (${envExample.length} bytes) and docs/CONFIG.md (${configMd.length} bytes)`);
