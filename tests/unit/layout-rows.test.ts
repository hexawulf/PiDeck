// Row packing of the dashboard grid (client/src/prefs/layout-rows.ts).
import { describe, expect, it } from "vitest";
import { dropOrder, moveInOrder, packRows, resizeInRow, visibleLayout, withOrder } from "@/prefs/layout-rows";
import { defaultLayout, loadPrefs, PREFS_KEY, reconcile, remoteRegistry, type LayoutItem, type WidgetSizing } from "@/prefs/prefs";
import { WIDGETS } from "@/widgets/registry";

const REG: WidgetSizing[] = [
  { id: "a", defaultSize: { w: 3, h: 4 }, minSize: { w: 2, h: 3 }, maxSize: { w: 6, h: 8 } },
  { id: "b", defaultSize: { w: 3, h: 4 }, minSize: { w: 2, h: 3 }, maxSize: { w: 6, h: 8 } },
  { id: "c", defaultSize: { w: 6, h: 4 }, minSize: { w: 3, h: 4 } },
  { id: "d", defaultSize: { w: 6, h: 8 }, minSize: { w: 4, h: 7 } },
  { id: "e", defaultSize: { w: 6, h: 8 }, minSize: { w: 4, h: 7 } },
  { id: "f", defaultSize: { w: 12, h: 8 }, minSize: { w: 12, h: 4 } },
];

/** "a3 b3 c6 | d6 e6": the rows as drawn, checked to be full and of one height. */
function rows(layout: readonly LayoutItem[]): string {
  const byY = new Map<number, LayoutItem[]>();
  for (const l of layout) byY.set(l.y, [...(byY.get(l.y) ?? []), l]);
  let y = 0;
  const out: string[] = [];
  for (const [top, row] of [...byY].sort((p, q) => p[0] - q[0])) {
    expect(top, "no gap or overlap between rows").toBe(y);
    let x = 0;
    for (const l of row) {
      expect(l.x, `${l.i} follows its neighbour`).toBe(x);
      expect(l.h, `${l.i} has the row's height`).toBe(row[0].h);
      x += l.w;
    }
    expect(x, `row ${row.map((l) => l.i).join()} fills 12 columns`).toBe(12);
    y += row[0].h;
    out.push(row.map((l) => `${l.i}${l.w}`).join(" "));
  }
  return out.join(" | ");
}
const saved = (hidden: string[] = [], reg: readonly WidgetSizing[] = REG) => ({ layout: defaultLayout(reg), hidden });
const ids = (layout: readonly LayoutItem[]) => layout.map((l) => l.i);

describe("packRows", () => {
  it("keeps rows that already add up to 12 columns", () => {
    expect(rows(visibleLayout(saved(), REG))).toBe("a3 b3 c6 | d6 e6 | f12");
  });

  it("stretches what is left of a row, and a lone card to the whole row", () => {
    expect(rows(visibleLayout(saved(["c", "d", "e"]), REG))).toBe("a6 b6 | f12");
    expect(rows(visibleLayout(saved(["e"]), REG))).toBe("a3 b3 c6 | d12 | f12");
    expect(rows(visibleLayout(saved(["a", "b"]), REG))).toBe("c12 | d6 e6 | f12");
  });

  it("lets the next card join a row it completes", () => {
    expect(rows(visibleLayout(saved(["c", "e"]), REG))).toBe("a3 b3 d6 | f12");
  });

  it("treats unavailable cards like hidden ones", () => {
    expect(visibleLayout(saved(), REG, new Set(["c", "e"]))).toEqual(visibleLayout(saved(["c", "e"]), REG));
  });

  it("gives every card in a row the tallest card's height", () => {
    const [p, q] = packRows([{ i: "a", x: 0, y: 0, w: 6, h: 4 }, { i: "d", x: 6, y: 0, w: 6, h: 8 }], REG);
    expect([p.h, q.h]).toEqual([8, 8]);
  });

  it("puts nothing on screen for an empty layout", () => {
    expect(packRows([], REG)).toEqual([]);
  });
});

describe("the real widgets", () => {
  it("default dashboards", () => {
    const noPi = new Set(["nvme", "thermal-zones", "power-status"]);
    const remote = remoteRegistry(WIDGETS);
    const top = "cpu3 memory3 temperature3 network3 | system-info6 top-processes6 | disk-io6 net-bandwidth6";
    const tail = "filesystems12 | mounts12 | ip-config4 listening-ports4 firewall4";
    expect(rows(visibleLayout(saved([], WIDGETS), WIDGETS))).toBe(`${top} | cpu-freq3 nvme3 thermal-zones3 power-status3 | ram4 swap4 quick-actions4 | ${tail}`);
    expect(rows(visibleLayout(saved([], WIDGETS), WIDGETS, noPi))).toBe(`${top} | cpu-freq3 ram3 swap3 quick-actions3 | ${tail}`);
    // a Synology NAS: an agent (no Quick Actions) without the Pi sensors
    expect(rows(visibleLayout(saved([], remote), WIDGETS, noPi))).toBe(`${top} | cpu-freq4 ram4 swap4 | ${tail}`);
  });

  it("any set of visible widgets: full rows, order kept, minimum widths kept, storage tables alone", () => {
    const layout = defaultLayout(WIDGETS);
    const min = new Map(WIDGETS.map((w) => [w.id, w.minSize?.w ?? 1]));
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647; // fixed sequence
    for (let n = 0; n < 2000; n++) {
      const hidden = WIDGETS.filter(() => random() < 0.45).map((w) => w.id);
      const drawn = visibleLayout({ layout, hidden }, WIDGETS);
      rows(drawn);
      expect(ids(drawn)).toEqual(ids(layout).filter((i) => !hidden.includes(i)));
      for (const l of drawn) {
        expect(l.w).toBeGreaterThanOrEqual(min.get(l.i)!);
        if (l.i === "mounts" || l.i === "filesystems") expect(l.w).toBe(12);
      }
    }
  });

  it("widens storage cards saved at half width by 4.0", () => {
    const half = [{ i: "filesystems", x: 0, y: 0, w: 6, h: 8 }, { i: "mounts", x: 6, y: 0, w: 6, h: 8 }];
    const store = { getItem: (k: string) => (k === PREFS_KEY ? JSON.stringify({ version: 3, layout: half, hidden: [] }) : null), setItem: () => {} };
    const { prefs, issue } = loadPrefs(store, WIDGETS);
    expect(issue).toBeNull();
    expect(rows(visibleLayout(prefs, WIDGETS))).toMatch(/^filesystems12 \| mounts12 \| /);
  });
});

describe("layouts saved by 4.0", () => {
  it("a half-width storage card that becomes full width keeps its place after its left neighbour", () => {
    // Listed in registry order, as 4.0 saved them; on screen: swap, then mounts | ram, then filesystems.
    const old = [
      { i: "filesystems", x: 6, y: 8, w: 6, h: 8 }, { i: "mounts", x: 6, y: 0, w: 6, h: 8 },
      { i: "ram", x: 0, y: 8, w: 4, h: 5 }, { i: "swap", x: 0, y: 0, w: 4, h: 5 },
    ];
    expect(ids(reconcile(old, [], WIDGETS).layout).slice(0, 4)).toEqual(["swap", "mounts", "ram", "filesystems"]);
  });
});

describe("moving cards", () => {
  it("moves a card one place in reading order, both ways", () => {
    const moved = (id: string, dir: -1 | 1) => ids(visibleLayout({ layout: moveInOrder(saved(), id, dir), hidden: [] }, REG));
    expect(moved("b", -1)).toEqual(["b", "a", "c", "d", "e", "f"]);
    expect(moved("a", 1)).toEqual(["b", "a", "c", "d", "e", "f"]);
    expect(moved("c", 1)).toEqual(["a", "b", "d", "c", "e", "f"]); // other size, other row
    expect(moved("f", -1)).toEqual(["a", "b", "c", "d", "f", "e"]);
  });

  it("is a no-op at the ends and skips hidden neighbours", () => {
    expect(moveInOrder(saved(), "a", -1)).toEqual(saved().layout);
    expect(moveInOrder(saved(), "f", 1)).toEqual(saved().layout);
    const layout = moveInOrder(saved(["b"]), "c", -1);
    expect(ids(visibleLayout({ layout, hidden: ["b"] }, REG))).toEqual(["c", "a", "d", "e", "f"]);
    expect(ids(layout)).toEqual(["c", "b", "a", "d", "e", "f"]); // b keeps its slot
  });

  it("keeps preferred sizes, and the order survives a reload", () => {
    const layout = withOrder(saved().layout, ["d", "a", "e", "b", "c", "f"]); // mixed heights in a row
    const size = (l: LayoutItem[]) => Object.fromEntries(l.map((i) => [i.i, [i.w, i.h]]));
    expect(size(layout)).toEqual(size(saved().layout));
    expect(ids(reconcile(layout, [], REG).layout)).toEqual(["d", "a", "e", "b", "c", "f"]);
  });

  it("drops a card where the pointer is: between cards, above/below a full-width card, at the end", () => {
    const drawn = visibleLayout(saved(), REG); // a3 b3 c6 (y 0) | d6 e6 (y 4) | f12 (y 12)
    expect(dropOrder(drawn, "a", 2, 0)).toEqual(["a", "b", "c", "d", "e", "f"]); // not past b's middle
    expect(dropOrder(drawn, "a", 3, 0)).toEqual(["b", "a", "c", "d", "e", "f"]);
    expect(dropOrder(drawn, "a", 9, 1)).toEqual(["b", "c", "a", "d", "e", "f"]);
    expect(dropOrder(drawn, "a", 0, 13)).toEqual(["b", "c", "d", "e", "a", "f"]);
    expect(dropOrder(drawn, "a", 0, 17)).toEqual(["b", "c", "d", "e", "f", "a"]);
    expect(dropOrder(drawn, "a", 0, 99)).toEqual(["b", "c", "d", "e", "f", "a"]);
    expect(dropOrder(drawn, "f", 0, 5)).toEqual(["a", "b", "c", "f", "d", "e"]); // full width: never splits a row
    expect(dropOrder(drawn, "f", 0, 10)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});

describe("resizing", () => {
  const resize = (id: string, w: number, h: number) => {
    const { layout } = saved();
    const next = resizeInRow(layout, visibleLayout({ layout, hidden: [] }, REG), id, w, h, REG);
    const reloaded = reconcile(next, [], REG).layout;
    expect(visibleLayout({ layout: reloaded, hidden: [] }, REG)).toEqual(visibleLayout({ layout: next, hidden: [] }, REG));
    return visibleLayout({ layout: next, hidden: [] }, REG);
  };

  it("the rest of the row takes up the difference and the size sticks", () => {
    expect(rows(resize("d", 8, 8))).toBe("a3 b3 c6 | d8 e4 | f12");
    expect(rows(resize("a", 5, 4))).toBe("a5 b3 c4 | d6 e6 | f12");
    expect(rows(resize("c", 3, 4))).toBe("a5 b4 c3 | d6 e6 | f12");
  });

  it("too wide for the neighbours: the widest that fits, or the whole row", () => {
    expect(rows(resize("d", 9, 8))).toBe("a3 b3 c6 | d8 e4 | f12");
    expect(rows(resize("d", 12, 8))).toBe("a3 b3 c6 | d12 | e12 | f12");
  });

  it("a new height goes to the whole row, within each card's minimum", () => {
    expect(resize("c", 6, 6).filter((l) => l.y === 0).map((l) => l.h)).toEqual([6, 6, 6]);
    expect(resize("a", 3, 3).filter((l) => l.y === 0).map((l) => l.h)).toEqual([4, 4, 4]); // c needs 4
  });
});
