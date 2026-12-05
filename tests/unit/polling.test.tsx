// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "@shared/zod";
import { HostProvider } from "@/hosts/HostProvider";
import { RefreshCtx } from "@/prefs/refresh-context";
import { WidgetVisibilityContext } from "@/widgets/visibility";
import { effectivePollInterval, OFFLINE_BACKOFF_MAX_MS, useWidgetQuery } from "@/widgets/useWidgetQuery";
import { activeTickBucketCount } from "@/hooks/useAlignedTick";

const simpleSchema = z.object({ ok: z.boolean() });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("effectivePollInterval (WP5)", () => {
  it("disables polling when paused or off-screen", () => {
    expect(effectivePollInterval(false, true, false)).toBe(false);
    expect(effectivePollInterval(5000, false, false)).toBe(false);
    expect(effectivePollInterval(5000, false, true)).toBe(false);
  });

  it("keeps live cadence when visible and online, and backs off toward 60s when offline", () => {
    expect(effectivePollInterval(5000, true, false, 0)).toBe(5000);
    expect(effectivePollInterval(5000, true, true, 1)).toBe(10_000);
    expect(effectivePollInterval(5000, true, true, 2)).toBe(20_000);
    expect(effectivePollInterval(5000, true, true, 4)).toBe(OFFLINE_BACKOFF_MAX_MS);
    expect(effectivePollInterval(5000, true, false, 4)).toBe(5000); // resumes on reconnect
  });
});

describe("useWidgetQuery visibility gating and aligned ticks", () => {
  it("pauses steady-state polling when off-screen, shares one timer bucket per cadence, and refreshes on view", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    function Probe({ url }: { url: string }) {
      useWidgetQuery(url, 5000, simpleSchema);
      return null;
    }

    function Harness({ visible }: { visible: boolean }) {
      return (
        <QueryClientProvider client={qc}>
          <RefreshCtx.Provider value={{ speed: "live", paused: false }}>
            <HostProvider hostId="local">
              <WidgetVisibilityContext.Provider value={visible}>
                <Probe url="/api/metrics/ram" />
                <Probe url="/api/metrics/swap" />
              </WidgetVisibilityContext.Provider>
            </HostProvider>
          </RefreshCtx.Provider>
        </QueryClientProvider>
      );
    }

    const { rerender } = render(<Harness visible={true} />);
    await act(async () => {
      await Promise.resolve();
    });
    // Both 5000ms widgets share ONE aligned timer bucket (plus /api/hosts 30s bucket)
    expect(activeTickBucketCount()).toBe(1);
    const initialCalls = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith("/api/metrics/")).length;
    expect(initialCalls).toBe(2);

    // Scroll off-screen: steady-state polling stops completely
    rerender(<Harness visible={false} />);
    await act(async () => {
      vi.advanceTimersByTime(20_000);
      await Promise.resolve();
    });
    const callsWhileHidden = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith("/api/metrics/")).length;
    expect(callsWhileHidden).toBe(initialCalls);

    // Scroll back into view after 20s (> 5s cadence): immediately refreshes both widgets
    rerender(<Harness visible={true} />);
    await act(async () => {
      await Promise.resolve();
    });
    const callsAfterReturn = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith("/api/metrics/")).length;
    expect(callsAfterReturn).toBe(initialCalls + 2);
  });
});
