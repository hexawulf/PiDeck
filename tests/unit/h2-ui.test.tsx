// @vitest-environment jsdom
// H2 UI: host-named alert toasts, the /hosts overview tiles, g o, palette.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

import { alertText, ALERTS_URL, resolvedText, type AlertView } from "@/hooks/use-alerts";
import { AlertToasts } from "@/components/app-shell";
import HostsOverview from "@/pages/hosts";
import { hostStatusText, needsAgentUpdate, tabOnHost } from "@/components/host-switcher";
import { offlineSinceText } from "@/components/offline-since";
import { resolveKey } from "@/shortcuts/shortcuts";
import { buildActions, type PaletteContext } from "@/palette/actions";
import { UiPrefsProvider } from "@/prefs/UiPrefsProvider";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.mockReset();
  localStorage.clear();
});

const alert = (over: Partial<AlertView>): AlertView => ({
  id: 1, hostId: "pi-media", hostLabel: "pi-media", type: "temperature", severity: "warning",
  message: "Temperature above 70 °C (75.0 °C)", startedAt: "2026-09-29T00:12:00.000Z", resolvedAt: null, ...over,
});

describe("alert texts name the host", () => {
  it("temperature and offline", () => {
    expect(alertText(alert({}))).toBe("pi-media: temperature above 70 °C (75.0 °C)");
    const off = alertText(alert({ type: "offline", severity: "critical", message: "x" }));
    expect(off).toMatch(/^pi-media: offline since \d\d:\d\d/);
  });
  it("resolved", () => {
    expect(resolvedText(alert({ type: "offline" }))).toBe("pi-media: back online");
    expect(resolvedText(alert({}))).toBe("pi-media: temperature back to normal");
  });
});

describe("AlertToasts", () => {
  it("toasts a new alert once with the host's name, then once when it resolves", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { queryFn: () => new Promise(() => {}), retry: false } } });
    client.setQueryData([ALERTS_URL], [alert({})]);
    render(<QueryClientProvider client={client}><AlertToasts /></QueryClientProvider>);
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast.mock.calls[0][0].description).toBe("pi-media: temperature above 70 °C (75.0 °C)");
    act(() => client.setQueryData([ALERTS_URL], [alert({})]));
    expect(toast).toHaveBeenCalledTimes(1);
    act(() => client.setQueryData([ALERTS_URL], [alert({ resolvedAt: "2026-09-29T00:20:00.000Z" })]));
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
    expect(toast.mock.calls[1][0].description).toBe("pi-media: temperature back to normal");
  });
  it("several alerts are one pop-up, critical ones first; one that comes later joins them (4.1)", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { queryFn: () => new Promise(() => {}), retry: false } } });
    const disk = alert({ id: 2, hostId: "nas", hostLabel: "nas", type: "disk", message: "Disk usage above 90%" });
    const off = alert({ id: 3, hostId: "vps", hostLabel: "vps", type: "offline", severity: "critical", message: "x" });
    client.setQueryData([ALERTS_URL], [alert({}), disk, off]);
    render(<QueryClientProvider client={client}><AlertToasts /></QueryClientProvider>);
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast.mock.calls[0][0]).toMatchObject({ title: "3 alerts (1 critical)", type: "foreground" });
    expect(toast.mock.calls[0][0].description.split("\n")).toEqual([expect.stringMatching(/^vps: offline since/), "pi-media: temperature above 70 °C (75.0 °C)", "nas: disk usage above 90%"]);
    act(() => client.setQueryData([ALERTS_URL], [alert({}), { ...disk, resolvedAt: "2026-09-29T00:20:00.000Z" }, off, alert({ id: 4, hostLabel: "pi-2" })]));
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
    expect(toast.mock.calls[1][0].title).toBe("3 alerts (1 critical), 1 resolved");
    expect(toast.mock.calls[1][0].description).toContain("pi-2: temperature above");
    expect(toast.mock.calls[1][0].description).not.toContain("nas");
  });
  it("never toasts 'resolved' for an alert it didn't see open", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { queryFn: () => new Promise(() => {}) } } });
    client.setQueryData([ALERTS_URL], [alert({ resolvedAt: "2026-09-29T00:20:00.000Z" })]);
    render(<QueryClientProvider client={client}><AlertToasts /></QueryClientProvider>);
    await new Promise((r) => setTimeout(r, 20));
    expect(toast).not.toHaveBeenCalled();
  });
});

const summary = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id, label: id, local: id === "local", status, version: "2.5.0", lastSeen: "2026-09-29T00:00:00.000Z", history: "ok", sample: null, alerts: [], ...over,
});

describe("/hosts overview", () => {
  it("one tile per host: online with numbers, wrong token, unreachable (grey, last seen), old agent (amber)", async () => {
    const body = {
      generatedAt: "2026-09-29T00:00:00.000Z",
      historyHours: 24,
      hosts: [
        summary("local", "online", { sample: { at: "x", cpu: 12.4, memory: 40, temperature: 51.2, diskUsage: 63, rxKBs: 1, txKBs: 2 } }),
        summary("badtoken", "auth-error", { lastSeen: null }),
        summary("gone", "offline", { alerts: [alert({ id: 9, hostId: "gone", hostLabel: "gone", type: "offline", severity: "critical" })] }),
        summary("old", "online", { history: "unsupported", version: "2.4.0" }),
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { hook } = memoryLocation({ path: "/hosts" });
    render(
      <QueryClientProvider client={client}>
        <UiPrefsProvider>
          <Router hook={hook}><HostsOverview /></Router>
        </UiPrefsProvider>
      </QueryClientProvider>,
    );
    const local = await screen.findByTestId("host-tile-local");
    expect(local.getAttribute("href")).toBe("/dashboard");
    expect(local.textContent).toContain("12%");
    expect(local.textContent).toContain("51°");
    expect(local.textContent).toContain("63%");
    expect(screen.getByTestId("host-tile-badtoken").textContent).toContain("can't authenticate");
    const gone = screen.getByTestId("host-tile-gone");
    expect(gone.getAttribute("href")).toBe("/h/gone/dashboard");
    expect(gone.textContent).toMatch(/offline, last seen/);
    expect(gone.textContent).toContain("1 alert");
    expect(gone.className).toContain("bg-pi-darker");
    const old = screen.getByTestId("host-tile-old");
    expect(old.textContent).toContain("update the agent for history");
    expect(old.className).toContain("border-pi-warning");
  });
});

describe("workstations on the Fleet page", () => {
  const show = async (hosts: unknown[]) => {
    const body = { generatedAt: "2026-09-29T00:00:00.000Z", historyHours: 24, hosts };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { hook } = memoryLocation({ path: "/hosts" });
    render(<QueryClientProvider client={client}><UiPrefsProvider><Router hook={hook}><HostsOverview /></Router></UiPrefsProvider></QueryClientProvider>);
    return screen.findByTestId("host-tile-local");
  };
  const local = summary("local", "online", { sample: { at: "2026-09-29T00:00:00.000Z", cpu: 1, memory: 1, temperature: 40, diskUsage: 1, rxKBs: 1, txKBs: 2 } });

  it("off: calm state, a counter since the last contact, its own count", async () => {
    const lastSeen = new Date(Date.now() - (3 * 60 + 5) * 60_000).toISOString();
    await show([local, summary("desk", "offline", { workstation: true, lastSeen })]);
    const desk = screen.getByTestId("host-tile-desk");
    expect(desk.querySelector("[data-state]")?.getAttribute("data-state")).toBe("away");
    expect(screen.getByTestId("offline-since").textContent).toMatch(/^Offline since .+ · 3 h 5 min$/);
    expect(screen.getByTestId("fleet-summary").textContent).toBe("Healthy1Attention0Offline0Off1");
    expect(screen.getByRole("button", { name: "Off (1)" })).toBeTruthy();
    expect(document.body.textContent).toContain("Switched off. That is normal for a workstation.");
    expect(document.body.textContent).not.toContain("confirm the agent service is running");
  });
  it("no workstation: three counts, as before", async () => {
    await show([local, summary("gone", "offline")]);
    expect(screen.getByTestId("fleet-summary").textContent).toBe("Healthy1Attention0Offline1");
    expect(screen.queryByTestId("offline-since")).toBeNull();
  });
  it("the counter text", () => {
    const now = Date.parse("2026-09-29T12:00:00.000Z");
    expect(offlineSinceText(null, now)).toBe("Offline, not seen yet");
    expect(offlineSinceText("nonsense", now)).toBe("Offline, not seen yet");
    expect(offlineSinceText("2026-09-27T08:00:00.000Z", now)).toMatch(/ · 2 d 4 h$/);
    expect(offlineSinceText("2026-09-29T12:00:30.000Z", now)).toMatch(/ · under 1 min$/); // clocks differ
  });
});

describe("navigation", () => {
  it("amber status for an old agent; wrong token is not offline", () => {
    const h = { id: "p", label: "p", local: false, status: "online" as const, version: "2.4.0", lastSeen: null, history: "unsupported" as const };
    expect(needsAgentUpdate(h)).toBe(true);
    expect(hostStatusText(h)).toBe("online — update the agent for history");
    expect(needsAgentUpdate({ ...h, status: "offline" })).toBe(false);
  });
  it("switching host from /hosts opens its dashboard", () => {
    expect(tabOnHost("hosts", "local")).toBe("dashboard");
    expect(tabOnHost("hosts", "pi-media")).toBe("dashboard");
  });
  it("g o goes to the overview", () => {
    expect(resolveKey({ key: "o", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, "g", { typing: false, dialogOpen: false }).action).toBe("go-overview");
  });
  it("the palette offers Fleet when there are remote hosts", () => {
    const navigate = vi.fn();
    const hosts = [{ id: "local", label: "hub", status: "online" }, { id: "p2", label: "pi-media", status: "online" }];
    const actions = buildActions({
      navigate, path: "/hosts", canEdit: false, editing: false, setEditing: vi.fn(), resolvedTheme: "light", toggleTheme: vi.fn(),
      density: "comfortable", setDensity: vi.fn(), paused: false, setPaused: vi.fn(), refresh: vi.fn(), logs: [], pins: [],
      requestUpdate: vi.fn(), showHelp: vi.fn(), hosts, hostId: "local",
    } as PaletteContext);
    const a = actions.find((x) => x.id === "go-overview")!;
    expect(a.hint).toBe("current");
    a.perform();
    expect(navigate).toHaveBeenCalledWith("/hosts");
    actions.find((x) => x.id === "host:p2")!.perform();
    expect(navigate).toHaveBeenLastCalledWith("/h/p2/dashboard");
  });
});
