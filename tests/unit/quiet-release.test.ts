// Alerts that opened in a quiet window and are still open when it ends (4.1, LOGIC-003).
import { beforeEach, describe, expect, it } from "vitest";
import type { QuietWindowView } from "../../server/services/alert-policies";
import { createAlertManager, memoryAlertStore, type AlertType } from "../../server/services/alerts";
import { createNotificationDispatcher } from "../../server/services/notifications/dispatcher";
import { resultOf } from "../../server/services/notifications/result";
import { memoryNotificationStore } from "../../server/services/notifications/store";

let nowMs = 0;
let windows: QuietWindowView[] = [];
let sent: { channel: string; text: string }[] = [];
let answer: (url: string) => boolean = () => true;
const quiet = (hostId: string | null = null): QuietWindowView => ({ id: 1, hostId, startsAt: new Date(0), endsAt: new Date(1e15) });

function setup(channels = 1) {
  const store = memoryAlertStore();
  const notes = memoryNotificationStore();
  const notifications = createNotificationDispatcher({
    store: notes, now: () => new Date(nowMs), loadQuietWindows: async () => windows, retryDelaysMs: [0, 0], egressOptions: () => ({}) as never,
    logger: { info() {}, warn() {}, error() {} },
    send: async (url, input) => {
      const ok = answer(url);
      if (ok) sent.push({ channel: url, text: input.body });
      return { ok, status: ok ? 200 : 500, error: ok ? null : "HTTP 500", retryable: false } as never;
    },
  });
  const pending: Promise<unknown>[] = [];
  const alerts = createAlertManager({ store, now: () => new Date(nowMs), onTransition: (event, a) => void pending.push(notifications.dispatchAlert(event, a)) });
  notifications.onResult((id, result) => alerts.setNotification(id, result));
  const add = Promise.all(Array.from({ length: channels }, (_, i) => notes.createChannel({ name: `c${i}`, type: "webhook", url: `https://c${i}.example.org/x`, secret: null, enabled: true }, new Date(0))));
  const set = async (host: string, type: AlertType, active: boolean, severity: "warning" | "critical" = "warning") => {
    await add;
    await alerts.evaluate(host, type, active, { severity, message: `${type} on ${host}` });
    await Promise.all(pending.splice(0));
  };
  /** What the sampler does once a minute. */
  const tick = async () => {
    nowMs += 60_000;
    await notifications.retryUndelivered(alerts.openAlerts());
    await notifications.releaseQuieted(alerts.openAlerts());
  };
  return { store, notes, notifications, alerts, set, tick, result: () => store.rows.map((r) => r.notification) };
}
beforeEach(() => {
  nowMs = Date.parse("2026-12-24T08:00:00Z");
  windows = [];
  sent = [];
  answer = () => true;
});

describe("the end of a quiet window", () => {
  it("sends an alert that is still open, once", async () => {
    const s = setup();
    windows = [quiet("nas")];
    await s.set("nas", "disk", true);
    await s.tick();
    expect(sent).toEqual([]);
    expect(s.result()).toEqual(["suppressed"]);
    windows = [];
    await s.tick();
    await s.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("disk on nas");
    expect(s.result()).toEqual(["sent"]);
    await s.set("nas", "disk", false);
    expect(sent).toHaveLength(2); // it was announced, so its end is too
  });
  it("sends nothing for an alert that came and went in the window, also when it is over later", async () => {
    const s = setup();
    windows = [quiet()];
    await s.set("nas", "disk", true);
    await s.set("nas", "disk", false);
    await s.set("nas", "temperature", true);
    windows = [];
    await s.set("nas", "temperature", false); // over before the next tick
    await s.tick();
    expect(sent).toEqual([]);
  });
  it("leaves out alerts that were sent before the window, and hosts still in one", async () => {
    const s = setup();
    await s.set("nas", "disk", true);
    windows = [quiet("nas"), { ...quiet("vps"), id: 2 }];
    await s.set("vps", "disk", true);
    windows = [{ ...quiet("vps"), id: 2 }];
    await s.tick();
    expect(sent).toHaveLength(1);
    expect(s.result()).toEqual(["sent", "suppressed"]);
  });
  it("survives a restart of the hub", async () => {
    const s = setup();
    windows = [quiet()];
    await s.set("nas", "disk", true);
    windows = [];
    const again = createAlertManager({ store: s.store });
    await again.load();
    expect(await s.notifications.releaseQuieted(again.openAlerts())).toBe(1);
    expect(sent).toHaveLength(1);
  });
  it("keeps the limit per host, critical first; the rest follows and other hosts are not held up", async () => {
    const s = setup();
    windows = [quiet()];
    for (let i = 0; i < 25; i++) await s.set("nas", `service:u${i}`, true, i === 24 ? "critical" : "warning");
    await s.set("vps", "disk", true);
    windows = [];
    await s.tick();
    const of = (host: string) => sent.filter((m) => m.text.includes(`on ${host}`)).length;
    expect([of("nas"), of("vps")]).toEqual([10, 1]);
    expect(sent[0].text).toContain("u24");
    nowMs += 1; // the limit counts a full minute
    await s.tick();
    expect(of("nas")).toBe(20);
    nowMs += 1;
    await s.tick();
    expect(of("nas")).toBe(25);
    expect(new Set(sent.map((m) => m.text)).size).toBe(26);
    expect(new Set(s.result())).toEqual(new Set(["sent"]));
  });
  it("a channel that failed first and then met the window gets it at the end, the other one not twice", async () => {
    const s = setup(2);
    answer = (url) => url.includes("c0");
    await s.set("nas", "disk", true);
    windows = [quiet()];
    answer = () => true;
    await s.tick();
    expect(sent.map((m) => new URL(m.channel).hostname)).toEqual(["c0.example.org"]);
    windows = [];
    await s.tick();
    await s.tick();
    expect(sent.map((m) => new URL(m.channel).hostname)).toEqual(["c0.example.org", "c1.example.org"]);
    expect(s.result()).toEqual(["sent"]);
  });
  it("alerts that end while the held ones are being sent: no message for one whose turn is still to come, a second one for the other", async () => {
    const s = setup();
    windows = [quiet()];
    await s.set("nas", "disk", true);
    await s.set("vps", "disk", true);
    windows = [];
    let over: Promise<unknown> | undefined;
    answer = () => {
      over ??= Promise.all([s.set("nas", "disk", false), s.set("vps", "disk", false)]); // while the first is on its way
      return true;
    };
    await s.tick();
    await over;
    expect(sent.map((m) => /nas|vps/.exec(m.text)![0])).toEqual(["nas", "nas"]);
    expect(sent[1].text).toMatch(/resolved/i);
    expect(s.result()).toEqual(["sent", "suppressed"]);
  });
  it("two at once (a tick, and a window ended by hand) send it once", async () => {
    const s = setup();
    windows = [quiet()];
    await s.set("nas", "disk", true);
    windows = [];
    const open = s.alerts.openAlerts();
    await Promise.all([s.notifications.releaseQuieted(open), s.notifications.releaseQuieted(open)]);
    expect(sent).toHaveLength(1);
  });
});

describe("notification result", () => {
  it("no channel, some, none, and later all of them", async () => {
    const none = setup(0);
    await none.set("nas", "disk", true);
    expect(none.result()).toEqual(["none"]);
    const s = setup(2);
    answer = (url) => url.includes("c0");
    await s.set("nas", "disk", true);
    expect(s.result()).toEqual(["partial"]);
    answer = () => true;
    await s.tick();
    expect(s.result()).toEqual(["sent"]);
    answer = () => false;
    await s.set("nas", "temperature", true);
    expect(s.result()).toEqual(["sent", "failed"]);
  });
  it.each([
    [[], "none"], [["sent"], "sent"], [["sent", "failed"], "partial"], [["failed", "rate_limited"], "failed"], [["rate_limited"], "rate_limited"], [["suppressed", "suppressed"], "suppressed"],
  ] as const)("%j → %s", (outcomes, want) => {
    expect(resultOf([...outcomes])).toBe(want);
  });
});
