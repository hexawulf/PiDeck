// Unit tests for the on-demand 24 h heatmap cells (hosts-overview/heatmap.tsx).
import { describe, expect, it } from "vitest";
import { heatmapCells } from "@/components/hosts-overview/heatmap";
import { formatClock } from "@/lib/format";

const NOW = Date.parse("2026-06-15T12:00:00.000Z");
const HOUR = 3_600_000;
const row = (ts: string, cpu: number | null) => ({ timestamp: ts, cpuUsage: cpu });

describe("heatmapCells", () => {
  it("averages cpu per hour; zone-less database timestamps are UTC", () => {
    const cells = heatmapCells([row("2026-06-15 10:05:00", 10), row("2026-06-15T10:35:00.000Z", 30), row("2026-06-15 11:00:00", 50), row("2026-06-15 11:59:00", null)], NOW);
    expect(cells).toHaveLength(24);
    expect(cells.slice(-2).map((c) => c.value)).toEqual([20, 50]);
  });
  it("labels are local clock times", () => {
    expect(heatmapCells([], NOW).at(-1)?.label).toBe(`${formatClock(NOW - HOUR)}–${formatClock(NOW)}`);
  });
  it("an outage stays in place as cells without data", () => {
    const values = heatmapCells([row("2026-06-14 12:30:00", 5), row("2026-06-15 11:30:00", 7)], NOW).map((c) => c.value);
    expect(values[0]).toBe(5);
    expect(values[23]).toBe(7);
    expect(values.slice(1, 23).every((v) => v === null)).toBe(true);
  });
  it("ignores rows older than 24 hours", () => {
    expect(heatmapCells([row("2026-06-14 11:59:00", 99)], NOW).every((c) => c.value === null)).toBe(true);
  });
});
