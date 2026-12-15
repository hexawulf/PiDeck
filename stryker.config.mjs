// Mutation testing for the security-critical server modules (runbook C9):
// the same-origin CSRF guard, the agent path allowlist, the notification
// egress (SSRF) guard and remote-log redaction. `npm run mutation`.
// The score floor in thresholds.break is the baseline measured on
// integration/3.3.0-foundation (see the phase-1 run folder); a drop below it
// fails the weekly workflow.
// No PIDECK_TEST_PG_URL is set for these runs: the DB-gated suites skip
// (tests/db/pg-helpers.ts), so no Postgres service is needed.
/** @type {import('@stryker-mutator/core').StrykerOptions} */
export default {
  packageManager: "npm",
  mutate: [
    "server/middleware/sameOrigin.ts",
    "server/agent-api.ts",
    "server/services/notifications/egress.ts",
    "server/services/agent-logs/redact.ts",
  ],
  testRunner: "vitest",
  vitest: {
    // Run only the test files related to the mutated file (vitest related mode).
    related: true,
  },
  reporters: ["clear-text", "json", "html"],
  // json → reports/mutation/mutation.json, html → reports/mutation/html/ (defaults)
  thresholds: {
    high: 80,
    low: 60,
    // Floor = baseline measured on integration/3.3.0-foundation: final mutation
    // score 64.20 (evidence 14-c9-stryker-baseline2.log), rounded down.
    break: 64,
  },
  concurrency: 4,
};
