// Alert history routes and CSV (4.1).
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { registerAlertHistoryRoutes } from "../../server/routes/alert-history";
import type { AlertFilter, AlertHistory } from "../../server/services/alert-history";
import type { Alert } from "../../server/services/alerts";
import { decodePoint, encodePoint } from "../../server/services/keyset";
import { alertHistoryResponseSchema } from "@shared/api-schemas";
import { csvCell, csvLine } from "@shared/csv";

const T0 = Date.parse("2026-12-24T08:00:00Z");
const rows: Alert[] = Array.from({ length: 120 }, (_, i) => ({
  id: 120 - i, hostId: i % 2 ? "nas" : "gone", type: "disk", severity: "warning", message: i === 0 ? '=HYPERLINK("http://x")' : `disk ${i}`,
  startedAt: new Date(T0 - i * 60_000), resolvedAt: i === 0 ? null : new Date(T0 - i * 60_000 + 30_500), notification: i === 1 ? "suppressed" : null,
}));
const filters: AlertFilter[] = [];
let fail: Error | null = null;
const history: AlertHistory = {
  async page(filter, before, limit) {
    filters.push(filter);
    if (fail && before) throw fail;
    return rows.filter((r) => !before || r.startedAt < before.at || (+r.startedAt === +before.at && r.id < before.id)).slice(0, limit);
  },
  count: async () => rows.length,
  hosts: async () => ["gone", "nas"],
};
let server: http.Server;
let base = "";
beforeAll(async () => {
  const app = express();
  registerAlertHistoryRoutes(app, (req, res, next) => (req.headers.authorization ? next() : res.status(401).end()), { label: (id) => (id === "nas" ? "NAS (LAN)" : id) }, { history, now: () => T0 });
  server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/alerts/history`;
});
afterAll(() => new Promise((r) => server.close(r)));
const get = (query = "") => fetch(base + query, { headers: { authorization: "x" } });

describe("GET /api/alerts/history", () => {
  it("needs a session", async () => {
    for (const p of ["", ".csv"]) expect((await fetch(base + p)).status).toBe(401);
  });
  it("pages through everything once; the first page has the total and the hosts, also removed ones", async () => {
    const first = alertHistoryResponseSchema.parse(await (await get("?limit=50")).json());
    expect(first).toMatchObject({ total: 120, hosts: [{ id: "gone", label: "gone" }, { id: "nas", label: "NAS (LAN)" }] });
    expect(first.items[1]).toMatchObject({ hostLabel: "NAS (LAN)", notification: "suppressed", resolvedAt: "2026-12-24T07:59:30.500Z" });
    const ids = first.items.map((i) => i.id);
    let next = first.next;
    while (next) {
      const page = alertHistoryResponseSchema.parse(await (await get(`?limit=50&before=${next}`)).json());
      expect(page).toMatchObject({ total: null, hosts: null });
      ids.push(...page.items.map((i) => i.id));
      next = page.next;
    }
    expect(ids).toEqual(rows.map((r) => r.id));
  });
  it("passes the filters on, and refuses what it doesn't know", async () => {
    filters.length = 0;
    await get("?host=nas&type=service&severity=critical&from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00.000Z");
    expect(filters[0]).toEqual({ host: "nas", type: "service", severity: "critical", from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-02T00:00:00Z") });
    for (const bad of ["host=../x", "host=a&host=b", "type=x", "severity=info", "from=yesterday", "limit=0", "limit=201", "before=x", "before=1-99999999999", "before=999999999999999-1", "from=0000-01-01T00:00:00Z", "to=0000-01-01T00:00:00Z", "sql=1"]) expect((await get(`?${bad}`)).status, bad).toBe(400);
    expect((await get(".csv?before=1-1")).status).toBe(400);
  });
});

describe("CSV", () => {
  it("has every row, with a formula made harmless", async () => {
    const res = await get(".csv");
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="pideck-alerts-2026-12-24.csv"');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = bytes.toString("utf8").slice(1).split("\r\n");
    expect(lines).toHaveLength(122);
    expect(lines[0]).toBe("started,ended,duration_seconds,host,host_name,type,severity,message,notification");
    expect(lines[1]).toBe(`2026-12-24T08:00:00.000Z,,,gone,gone,disk,warning,"'=HYPERLINK(""http://x"")",`);
    expect(lines[2]).toBe("2026-12-24T07:59:00.000Z,2026-12-24T07:59:30.500Z,31,nas,NAS (LAN),disk,warning,disk 1,suppressed");
  });
  it("a database error is an answer before the first row, and a broken connection after it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fail = new Error("db gone");
    const res = await get(".csv");
    expect(res.status).toBe(200);
    await expect(res.text()).rejects.toThrow();
    fail = null;
  });
  it.each([
    ["=1+1", "'=1+1"], ["+1", "'+1"], ["-1", "'-1"], ["@SUM(A1)", "'@SUM(A1)"], ["\t=1", "'\t=1"], ["\r=1", `"'\r'=1"`], ["\n=1", `"'\n'=1"`], [" =1", "' =1"],
    ["a\nb", '"a\nb"'], ['say "hi"', '"say ""hi"""'], ["a,b", '"a,b"'], ["a;=b", `"a;'=b"`], ['x;"=1', `"x;""'=1"`], ["x\n -1", `"x\n '-1"`], ["a; b", '"a; b"'], ["plain -1", "plain -1"], ["", ""], ["\0=1", "'=1"],
  ])("cell %j", (raw, want) => {
    expect(csvCell(raw)).toBe(want);
  });
  it("numbers and empty values", () => {
    expect(csvLine([-5, null, "x"])).toBe("-5,,x\r\n");
  });
});

it("a page point survives the round trip; nonsense doesn't", () => {
  const p = { at: new Date(T0), id: 7 };
  expect(decodePoint(encodePoint(p))).toEqual(p);
  for (const bad of ["", "1", "-1-1", "1-1-1", "1e3-1", "99999999999999999-1"]) expect(decodePoint(bad), bad).toBeNull();
});

describe("a formula in the middle of a cell", () => {
  it("gets its apostrophe, however much blank space is in front of it, and a long run stays fast", () => {
    expect(csvCell(`x;${" ".repeat(25)}=1+1`)).toBe(`"x;${" ".repeat(25)}'=1+1"`);
    expect(csvCell("x;;=1;\n@y;z")).toBe(`"x;;'=1;\n'@y;z"`);
    const t = performance.now();
    csvCell("x" + "\n".repeat(200_000));
    expect(performance.now() - t).toBeLessThan(500);
  });
});
