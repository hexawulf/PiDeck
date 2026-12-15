// @vitest-environment jsdom
// S3 live channel, browser side: when it streams, when it polls.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/mini";
import { createLiveClient, READY_TIMEOUT_MS, SILENCE_TIMEOUT_MS } from "@/live/live-client";
import { pushToQuery } from "@/live/LiveProvider";
import { LiveCtx } from "@/live/use-live";
import { HostProvider } from "@/hosts/HostProvider";
import { RefreshCtx } from "@/prefs/refresh-context";
import { useWidgetQuery } from "@/widgets/useWidgetQuery";

class FakeSource {
  static all: FakeSource[] = [];
  closed = false;
  private on = new Map<string, (e: MessageEvent) => void>();
  constructor(readonly url: string) { FakeSource.all.push(this); }
  addEventListener(name: string, fn: never) { this.on.set(name, fn); }
  close() { this.closed = true; }
  emit(name: string, data: unknown = {}) { this.on.get(name)?.({ data: JSON.stringify(data) } as MessageEvent); }
}
const last = () => FakeSource.all.at(-1)!;
const topicsOf = (s: FakeSource) => new URL(s.url, "http://x").searchParams.get("topics");
let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.all = [];
  hidden = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const make = (push = vi.fn()) => {
  const client = createLiveClient({ push, open: (u) => new FakeSource(u) as never, hidden: () => hidden, random: () => 0.5 });
  return { client, push };
};

describe("live client", () => {
  it("opens one stream for everything on screen and delivers update and same", () => {
    const { client, push } = make();
    client.start();
    client.want("pi-media", "metrics/ram");
    client.want("pi-media", "system/info");
    client.want("local", "alerts");
    expect(FakeSource.all).toHaveLength(0);
    vi.advanceTimersByTime(250);
    expect(FakeSource.all).toHaveLength(1);
    expect(last().url).toBe("/api/stream?host=pi-media&speed=live&topics=alerts,metrics/ram,system/info");
    expect(client.healthy()).toBe(false);
    last().emit("ready");
    expect(client.healthy()).toBe(true);
    last().emit("update", { t: "metrics/ram", s: 200, b: { used: 1 } });
    last().emit("same", { t: "metrics/ram" });
    last().emit("update", { t: "alerts", s: 200, b: [] });
    expect(push.mock.calls).toEqual([
      ["pi-media", "metrics/ram", { status: 200, body: { used: 1 } }],
      ["pi-media", "metrics/ram", { status: 200, body: { used: 1 } }],
      ["local", "alerts", { status: 200, body: [] }],
    ]);
    client.stop();
    expect(last().closed).toBe(true);
  });

  it("reopens for a new topic, waits before dropping one, and ignores values nobody wants any more", () => {
    const { client, push } = make();
    client.start();
    client.want("local", "alerts");
    const ram = client.want("local", "metrics/ram");
    vi.advanceTimersByTime(250);
    last().emit("ready");
    ram();
    last().emit("update", { t: "metrics/ram", s: 200, b: {} }); // paused a moment ago
    expect(push).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_900);
    expect(FakeSource.all).toHaveLength(1);
    client.want("local", "metrics/swap");
    vi.advanceTimersByTime(250);
    expect(topicsOf(last())).toBe("alerts,metrics/swap");
    expect(FakeSource.all[0].closed).toBe(true);
    expect(client.healthy()).toBe(true); // a planned swap doesn't restart polling
    client.stop();
  });

  it.each([
    ["an error", (s: FakeSource) => s.emit("error")],
    ["no ready (a buffering proxy)", () => vi.advanceTimersByTime(READY_TIMEOUT_MS)],
    ["silence", (s: FakeSource) => { s.emit("ready"); vi.advanceTimersByTime(SILENCE_TIMEOUT_MS); }],
    ["garbage", (s: FakeSource) => { s.emit("ready"); (s as never as { on: Map<string, (e: unknown) => void> }).on.get("update")!({ data: "{" }); }],
  ])("falls back to polling after %s and retries with growing gaps", (_name, breakIt) => {
    const { client } = make();
    client.start();
    client.want("local", "alerts");
    vi.advanceTimersByTime(250);
    breakIt(last());
    expect(client.healthy()).toBe(false);
    expect(last().closed).toBe(true);
    for (const gap of [2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]) {
      const n = FakeSource.all.length;
      vi.advanceTimersByTime(gap - 1);
      expect(FakeSource.all).toHaveLength(n);
      vi.advanceTimersByTime(1);
      expect(FakeSource.all).toHaveLength(n + 1);
      last().emit("ready"); // up for a moment, but no ping yet: the gap still grows
      last().emit("error");
    }
    client.stop();
  });

  it("closes while the tab is hidden and comes straight back, also out of a backoff", () => {
    const { client } = make();
    client.start();
    client.want("local", "alerts");
    vi.advanceTimersByTime(250);
    last().emit("ready");
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(last().closed).toBe(true);
    vi.advanceTimersByTime(600_000);
    expect(FakeSource.all).toHaveLength(1);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(FakeSource.all).toHaveLength(2);
    last().emit("error");
    window.dispatchEvent(new Event("online"));
    expect(FakeSource.all).toHaveLength(3);
    client.stop();
  });
});

describe("useWidgetQuery on the live channel", () => {
  it("stops polling while live, shows pushed values and errors like fetched ones, and polls again after a drop", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ n: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const { client } = make(vi.fn((h, t, v) => pushToQuery(qc, h, t, v)));
    client.start();
    function Probe() {
      const q = useWidgetQuery("/api/metrics/cpu-freq", 5000, z.object({ n: z.number() }));
      return <output>{q.isError ? `error ${q.error.message}` : `n=${q.data?.n}`}</output>;
    }
    const ui = (paused: boolean) => (
      <QueryClientProvider client={qc}>
        <LiveCtx.Provider value={client}>
          <RefreshCtx.Provider value={{ speed: "live", paused }}>
            <HostProvider hostId="local"><Probe /></HostProvider>
          </RefreshCtx.Provider>
        </LiveCtx.Provider>
      </QueryClientProvider>
    );
    const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const { rerender } = render(ui(false));
    await tick(300);
    await act(async () => last().emit("ready"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const push = async (s: number, b: unknown) => {
      await act(async () => last().emit("update", { t: "metrics/cpu-freq", s, b }));
      await tick(10);
      return screen.getByRole("status").textContent;
    };
    expect(await push(200, { n: 2 })).toBe("n=2");
    expect(await push(200, { n: "two" })).toContain("error /api/metrics/cpu-freq: n ");
    expect(await push(502, { offline: true, lastSeen: null })).toBe('error 502: {"offline":true,"lastSeen":null}');
    expect(await push(200, { n: 3 })).toBe("n=3");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender(ui(true)); // Pause: nothing is wanted, so nothing is shown
    expect(await push(200, { n: 4 })).toBe("n=3");
    rerender(ui(false));
    await tick(300);

    await tick(6_000);
    await act(async () => last().emit("error"));
    await tick(10);
    expect(fetchMock).toHaveBeenCalledTimes(2); // stale by now: refreshed at once
    await tick(5_100);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
    client.stop();
  });
});
