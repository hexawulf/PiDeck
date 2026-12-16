// Unit tests for the on-demand 24 h heatmap buckets (hosts-overview/heatmap.tsx).
import { describe, expect, it } from "vitest";
import { heatmapCells } from "@/components/hosts-overview/heatmap";

const row = (ts: string, cpu: number | null) => ({ timestamp: ts, cpuUsage: cpu });

describe("heatmapCells", () => {
  it("buckets minute rows into 24 hourly cells, oldest → newest, averaging cpu", () => {
    const rows = [
      row("2026-06-15 10:05:00", 10),
      row("2026-06-15 10:35:00", 30), // same hour → avg 20
      row("2026-06-15 11:00:00", 50),
      row("2026-06-15 11:59:00", null), // no cpu → no contribution
    ];
    const cells = heatmapCells(rows);
    expect(cells.map((c) => c.label)).toEqual(["10:00", "11:00"]);
    expect(cells.map((c) => c.value)).toEqual([20, 50]);
  });
  it("keeps at most the last 24 hours", () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`2026-06-14 ${String(i).padStart(2, "0")}:00:00`, i));
    const cells = heatmapCells(rows);
    expect(cells).toHaveLength(24);
    expect(cells[0].label).toBe("06:00");
    expect(cells[23].value).toBe(29);
  });
  it("empty history → no cells", () => {
    expect(heatmapCells([])).toEqual([]);
  });
});
