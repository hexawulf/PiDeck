import { describe, expect, it } from "vitest";
import { seriesStats, summarizeChart, toAlignedData, yRange } from "@/components/widgets/chart-data";
import type { Point } from "@/lib/downsample";
import type { Series } from "@/components/widgets/HistoryChart";

const SERIES: Series[] = [
  { key: "read", name: "Read", field: "diskReadSpeed", color: "var(--pi-chart-1)" },
  { key: "write", name: "Write", field: "diskWriteSpeed", color: "var(--pi-chart-2)" },
];

const pts: Point[] = [
  { t: 1_000_000, read: 10, write: 1 },
  { t: 1_060_000, read: null, write: 2 }, // gap marker from downsample
  { t: 1_120_000, read: 30, write: null },
];

describe("toAlignedData", () => {
  it("converts ms to UNIX seconds and keeps nulls as gaps", () => {
    const d = toAlignedData(pts, SERIES);
    expect(d[0]).toEqual([1000, 1060, 1120]);
    expect(d[1]).toEqual([10, null, 30]);
    expect(d[2]).toEqual([1, 2, null]);
  });
  it("handles an empty series array", () => {
    expect(toAlignedData([], SERIES)).toEqual([[], [], []]);
  });
});

describe("yRange", () => {
  it("starts at zero with 5% headroom, whatever the data minimum", () => {
    expect(yRange(10, 20)).toEqual([0, 21]);
    expect(yRange(400, 500)).toEqual([0, 525]);
    expect(yRange(5, 5)).toEqual([0, 5.25]);
  });
  it("an idle (all-zero) or empty series still gets a drawable range", () => {
    expect(yRange(0, 0)).toEqual([0, 1]);
    expect(yRange(Infinity, -Infinity)).toEqual([0, 1]);
  });
  it("keeps negative values visible", () => {
    expect(yRange(-10, 10)).toEqual([-11, 11]);
    expect(yRange(-10, -5)).toEqual([-10.5, 0]);
  });
});

describe("seriesStats / summarizeChart", () => {
  it("computes min/max/last and counts nulls per series", () => {
    expect(seriesStats(pts, "read")).toEqual({ min: 10, max: 30, last: 30, nulls: 1 });
    expect(seriesStats(pts, "write")).toEqual({ min: 1, max: 2, last: 2, nulls: 1 });
    expect(seriesStats([{ t: 1, read: null }], "read")).toEqual({ min: 0, max: 0, last: null, nulls: 1 });
  });
  it("summary names every series, the range and the gap count", () => {
    const s = summarizeChart("Disk I/O", pts, SERIES, [1_000_000, 1_120_000], "KB/s", (t) => `T${t}`);
    expect(s).toContain("Disk I/O");
    expect(s).toContain("Read min 10 KB/s, max 30 KB/s, last 30 KB/s");
    expect(s).toContain("Write min 1 KB/s, max 2 KB/s, last 2 KB/s");
    expect(s).toContain("T1000000");
    expect(s).toContain("2 missing values");
  });
});
