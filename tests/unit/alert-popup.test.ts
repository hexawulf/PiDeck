import { describe, expect, it } from "vitest";
import type { AlertView } from "@/hooks/use-alerts";
import { alertPopup } from "@/lib/alert-popup";
import { freeSpot, type Box } from "@/lib/free-spot";

const alert = (id: number, severity = "warning"): AlertView => ({ id, hostId: `h${id}`, hostLabel: `h${id}`, type: "disk", severity, message: "Disk usage above 90%", startedAt: "2026-12-24T08:00:00Z", resolvedAt: null });

describe("alertPopup", () => {
  it("names one, sums up many, and a critical one is read at once", () => {
    expect(alertPopup([], [])).toBeNull();
    expect(alertPopup([alert(1)], [])).toMatchObject({ title: "System Alert", description: "h1: disk usage above 90%", type: "background" });
    expect(alertPopup([alert(1, "critical")], [])).toMatchObject({ title: "Host alert", type: "foreground" });
    const many = alertPopup([...Array.from({ length: 8 }, (_, i) => alert(i)), alert(99, "critical")], [])!;
    expect(many).toMatchObject({ title: "9 alerts (1 critical)", type: "foreground" });
    expect(many.description.split("\n")).toEqual(["h99: disk usage above 90%", "h0: disk usage above 90%", "h1: disk usage above 90%", "and 6 more"]);
    expect(alertPopup([], [alert(1)])).toMatchObject({ title: "Resolved", description: "h1: resolved" });
    expect(alertPopup([], [alert(1), alert(2)])!.title).toBe("2 alerts resolved");
  });
});

describe("freeSpot", () => {
  const column: Box = { left: 100, right: 500, top: 0, bottom: 600 };
  it("takes the lowest free place, then the next column, then none", () => {
    expect(freeSpot({ height: 60, columns: [column], taken: [] })).toEqual({ left: 100, right: 500, top: 540, bottom: 600 });
    expect(freeSpot({ height: 60, columns: [column], taken: [{ left: 480, right: 560, top: 580, bottom: 610 }] })!.bottom).toBe(574);
    expect(freeSpot({ height: 60, columns: [column], taken: [{ left: 510, right: 560, top: 580, bottom: 610 }] })!.bottom).toBe(600); // beside it
    const wall = Array.from({ length: 12 }, (_, i) => ({ left: 100, right: 200, top: i * 50, bottom: i * 50 + 30 }));
    expect(freeSpot({ height: 60, columns: [column], taken: wall })).toBeNull();
    expect(freeSpot({ height: 60, columns: [column, { ...column, left: 600, right: 1000 }], taken: wall })!.left).toBe(600);
  });
  it("never covers anything, and finds a place whenever there is one", () => {
    let seed = 1;
    const rnd = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let round = 0; round < 3000; round++) {
      const taken = Array.from({ length: Math.floor(rnd() * 14) }, () => {
        const [left, top] = [rnd() * 600, rnd() * 600];
        return { left, right: left + 10 + rnd() * 150, top, bottom: top + 10 + rnd() * 40 };
      });
      const height = 40 + Math.floor(rnd() * 80);
      const gap = 6;
      const covers = (bottom: number, g: number) => taken.some((b) => b.left - g < column.right && column.left < b.right + g && bottom - height - g < b.bottom && b.top < bottom + g);
      const spot = freeSpot({ height, columns: [column], taken, gap });
      if (spot) {
        expect(covers(spot.bottom, 0)).toBe(false);
        expect(spot.top).toBeGreaterThanOrEqual(column.top);
      }
      let lowest: number | null = null;
      for (let bottom = column.bottom; bottom - height >= column.top; bottom--) if (!covers(bottom, gap + 1)) { lowest = bottom; break; }
      if (lowest !== null) expect(spot!.bottom).toBeGreaterThanOrEqual(lowest - 1);
    }
  });
});
