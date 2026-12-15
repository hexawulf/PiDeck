// Classic zod for SERVER-ONLY shared modules (shared/schema.ts via drizzle-zod,
// shared/request-schemas.ts). Browser code must not import this: it would pull
// the classic runtime (500 KB) into the client bundle and its parser compiles
// with `new Function`, which the CSP without `unsafe-eval` blocks (every page
// load would report a violation to /csp-report).
//
// Browser code builds schemas with `import { z } from "zod/mini"` instead
// (shared/api-schemas.ts, client prefs/hosts/widgets). Mini is jitless by
// design, so no CSP issue and no probe. Type-only imports
// (`import type { z } from "zod"`) are fine anywhere — they are erased.
//
// The guard below stays for safety: if a classic schema is ever constructed in
// a browser bundle again, `jitless` keeps it working and CSP-clean.
import { z } from "zod";

if (typeof window !== "undefined") z.config({ jitless: true });

export { z };
