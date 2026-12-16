// knip.config.ts — dead-code gate (npm run check:knip, runs in CI).
// Entry points beyond the auto-detected ones (package.json scripts, vite,
// vitest, playwright, eslint, drizzle): the pm2 ecosystem file, the Docker
// bootstrap, the Playwright global setup and the installer test harness
// (run.sh executes the fake-*.mjs stubs through PATH).
import type { KnipConfig } from "knip";

const config: KnipConfig = {
  entry: [
    "ecosystem.config.cjs",
    "scripts/docker-bootstrap-admin.mjs",
    "tests/e2e/auth.setup.ts",
    "server/openapi-contract.ts", // types only: checked by tsc, imported by nothing
    "tests/install/run.sh",
    "tests/install/fake-helper.mjs",
    "tests/install/fake-migrate.mjs",
    // visual regression gate: run directly with node inside the pinned
    // Playwright image (locally via docker, in CI job `visual`)
    "scripts/visual/shots.mjs",
    "scripts/visual/diff.mjs",
    "scripts/visual/run-check.mjs",
    // showcase assets (README/Docker Hub/OG/hero/WebM), run inside the same image
    "scripts/visual/showcase.mjs",
  ],
  ignore: [
    // hand-written .d.mts siblings of the .mjs scripts (knip flags them as files)
    "scripts/migrate-core.d.mts",
    "scripts/prune-dist.d.mts",
  ],
  ignoreBinaries: [
    "pg_dump", // external system binary used by scripts/install-helper.mjs
    "shellcheck", // external linter invoked by the check:shell npm script
  ],
  // shadcn-generated components (client/src/components/ui/**) are never edited
  // by hand; their unused upstream exports are not ours to delete.
  ignoreIssues: {
    "client/src/components/ui/**": ["exports", "types"],
  },
  rules: {
    // shadcn-generated components under client/src/components/ui keep their
    // upstream exports (some unused locally); the directory is never edited.
    files: "error",
    dependencies: "error",
    devDependencies: "error",
    binaries: "error",
    exports: "error",
    types: "error",
    duplicates: "error",
  },
};

export default config;
