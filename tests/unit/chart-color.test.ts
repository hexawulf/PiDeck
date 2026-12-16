// withAlpha must emit canvas-parseable comma rgba() for every CSS colour syntax
// getComputedStyle can return (the dev server feeds it hsl() token values).
import { describe, expect, it } from "vitest";
import { withAlpha } from "@/components/widgets/TimeSeriesChart";

const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0(\.\d+)?|1)\)$/;

describe("withAlpha", () => {
  it("hsl() comma syntax", () => {
    expect(withAlpha("hsl(243, 75%, 59%)", 0.6)).toBe("rgba(80, 72, 229, 0.6)");
  });
  it("hsl() space syntax (what the dev server returns for tokens)", () => {
    expect(withAlpha("hsl(243 75% 59%)", 0.6)).toBe("rgba(80, 72, 229, 0.6)");
    expect(withAlpha("hsl(221, 83%, 53% / 0.5)", 0.6)).toMatch(RGBA);
  });
  it("rgb() and rgba()", () => {
    expect(withAlpha("rgb(99, 102, 241)", 0.25)).toBe("rgba(99, 102, 241, 0.25)");
    expect(withAlpha("rgba(99, 102, 241, 0.5)", 0)).toBe("rgba(99, 102, 241, 0)");
  });
  it("hex 6 and 3", () => {
    expect(withAlpha("#6366f1", 0.6)).toBe("rgba(99, 102, 241, 0.6)");
    expect(withAlpha("#fff", 1)).toBe("rgba(255, 255, 255, 1)");
  });
  it("clamps alpha and passes through unknown formats", () => {
    expect(withAlpha("#000000", 2)).toBe("rgba(0, 0, 0, 1)");
    expect(withAlpha("currentColor", 0.5)).toBe("currentColor");
  });
});
