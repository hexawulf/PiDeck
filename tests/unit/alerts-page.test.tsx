// @vitest-environment jsdom
// Alerts in a quiet window: listed on the page, but not counted, badged or toasted (4.0.4).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AlertsPage from "@/pages/alerts";
import { useOpenAlertCount } from "@/components/page-nav";
import { useAlerts } from "@/hooks/use-alerts";
import { UiPrefsProvider } from "@/prefs/UiPrefsProvider";

const alert = { hostId: "nas", hostLabel: "nas", type: "disk", severity: "warning", startedAt: "2026-12-23T08:00:00Z", resolvedAt: null };
const quiet = { ...alert, id: 1, message: "Disk usage above 90%", suppressed: true };
const loud = { ...alert, id: 2, type: "temperature", message: "Temperature above 70 °C", suppressed: false };
let alerts: unknown[] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/api/alerts") ? alerts : url.includes("/api/quiet-windows") ? [] : null;
    return new Response(JSON.stringify(body ?? { message: "Not found" }), { status: body ? 200 : 404, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <UiPrefsProvider>{children}</UiPrefsProvider>
  </QueryClientProvider>
);

describe("alerts in a quiet window", () => {
  it("a quieted alert is listed as quieted, and the page doesn't claim all is quiet", async () => {
    alerts = [quiet];
    render(<AlertsPage />, { wrapper });
    expect(await screen.findByText(/disk usage above 90%/)).toBeTruthy();
    expect(screen.getByTestId("alerts-open-count").textContent).toBe("0 open");
    expect(screen.getByTestId("alerts-quieted-count").textContent).toBe("1 quieted");
    expect(screen.queryByTestId("alerts-none")).toBeNull();
  });
  it("loud alerts come first and only they are counted", async () => {
    alerts = [quiet, loud];
    render(<AlertsPage />, { wrapper });
    await screen.findByText(/temperature above/);
    const rows = [...screen.getByTestId("alerts-open").querySelectorAll("li")].map((li) => li.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/temperature above/);
    expect(rows[1]).toMatch(/Quieted/);
    expect(screen.getByTestId("alerts-open-count").textContent).toBe("1 open");
  });
  it("the badge and the toasts still leave quieted alerts out", async () => {
    alerts = [quiet, loud];
    const { result } = renderHook(() => ({ count: useOpenAlertCount(), toasts: useAlerts().data }), { wrapper });
    await waitFor(() => expect(result.current.count).toBe(1));
    expect(result.current.toasts!.map((a) => a.id)).toEqual([2]);
  });
});
