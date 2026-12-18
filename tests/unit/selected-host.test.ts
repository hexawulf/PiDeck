import { describe, expect, it } from "vitest";
import { isFleetPage, selectHost } from "@/hosts/selected-host";

describe("selectHost", () => {
  it("a host's page selects that host, whatever is remembered", () => {
    expect(selectHost("logs", "pi-media", "nas", ["local", "pi-media", "nas"])).toBe("pi-media");
    expect(selectHost("cron", "local", "nas", ["local", "nas"])).toBe("local");
  });
  it("a fleet-wide page keeps the remembered host, also while the host list loads", () => {
    expect(selectHost("hosts", "local", "nas", ["local", "nas"])).toBe("nas");
    expect(selectHost("alerts", "local", "nas", undefined)).toBe("nas");
  });
  it("a host removed from the hub falls back to the hub", () => {
    expect(selectHost("settings", "local", "gone", ["local", "nas"])).toBe("local");
  });
  it("only Fleet, Alerts and Settings belong to no host", () => {
    expect(["dashboard", "apps", "logs", "cron", "hosts", "alerts", "settings"].filter(isFleetPage)).toEqual(["hosts", "alerts", "settings"]);
  });
});
