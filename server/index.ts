// server/index.ts — entry point. PIDECK_MODE=agent starts the read-only
// agent (server/agent.ts); anything else the full hub (server/hub.ts).
// Both are dynamic imports so the agent never loads the hub's modules
// (sessions, ./storage, Postgres); esbuild keeps them lazy in the bundle.
import "./env";
import { agentConfig, agentFixtureHost, isAgentMode } from "./config";

if (isAgentMode()) {
  const cfg = agentConfig();
  if ("error" in cfg) {
    console.error(`[agent] refusing to start: ${cfg.error}`);
    process.exit(1);
  }
  const fixtureHost = agentFixtureHost();
  if (fixtureHost && typeof fixtureHost === "object" && "error" in fixtureHost) {
    console.error(`[agent] refusing to start: ${fixtureHost.error}`);
    process.exit(1);
  }
  const { startAgent } = await import("./agent");
  startAgent({ ...cfg, fixtureHost });
} else {
  const fixtureErr = agentFixtureHost();
  if (fixtureErr && typeof fixtureErr === "object" && "error" in fixtureErr) {
    console.error(`[hub] refusing to start: ${fixtureErr.error}`);
    process.exit(1);
  }
  await import("./hub");
}
