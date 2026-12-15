// The stream must be at least as fresh as polling: each topic's cadence equals
// the interval of the hook that shows it, and every polled endpoint is either a
// topic or listed here as deliberately polled.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIVE_TOPICS, liveTopicOfUrl, liveTopicSpec, liveTopicUrl, type LiveTopic } from "@shared/live-topics";
import { AGENT_PATHS } from "../../server/agent-api";
import { findRoute } from "../../server/openapi-registry";
import { ALERTS_INTERVAL_MS, ALERTS_URL } from "@/hooks/use-alerts";

const topics = Object.keys(LIVE_TOPICS) as LiveTopic[];
const read = (f: string) => fs.readFileSync(path.resolve("client/src", f), "utf8");
const num = (s: string) => Number(s.replace(/_/g, ""));

describe("live topics", () => {
  it("match the widgets' polling intervals", () => {
    const files = fs.readdirSync("client/src", { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
    const calls = files.flatMap((f) => [...read(f).matchAll(/useWidgetQuery\("([^"]+)", ([\d_]+)/g)].map((m) => [m[1], num(m[2])] as const));
    expect(calls.length).toBeGreaterThanOrEqual(12);
    for (const [url, ms] of calls) {
      const topic = liveTopicOfUrl(url);
      expect(topic, url).toBeDefined();
      expect(liveTopicSpec(topic!).ms, url).toBe(ms);
    }
  });

  it("match the other polling hooks", () => {
    for (const [file, topic] of [
      ["hooks/use-docker.ts", "docker/containers"], ["hooks/use-pm2.ts", "pm2/processes"],
      ["components/services-card.tsx", "services"], ["hosts/HostProvider.tsx", "hosts"], ["hosts/overview.ts", "overview"],
    ] as const) {
      expect(num(/useRefetch\(([\d_]+)\)/.exec(read(file))![1]), file).toBe(LIVE_TOPICS[topic].ms);
    }
    expect(LIVE_TOPICS.alerts.ms).toBe(ALERTS_INTERVAL_MS);
    expect(liveTopicUrl("alerts")).toBe(ALERTS_URL);
  });

  it("are read-only GETs the API already has, and host topics are on the agent allowlist", () => {
    for (const t of topics) {
      const p = liveTopicUrl(t).split("?")[0];
      expect(findRoute("get", p), p).toBeDefined();
      if (liveTopicSpec(t).scope === "host") expect(AGENT_PATHS, p).toContain(p);
    }
  });
});
