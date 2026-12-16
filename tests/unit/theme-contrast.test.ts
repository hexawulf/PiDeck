// Computes WCAG contrast for every --pi-* token pair in both themes, from the real
// values in client/src/index.css (not hardcoded here), and pins the teal brand
// values. Text pairs must reach 4.5:1, large text / UI / control borders 3:1.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(here, "../../client/src/index.css"), "utf8");

type Rgb = [number, number, number];

function parseColor(v: string): Rgb {
  const t = v.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(t);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    const n = parseInt(h.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const fn = /^hsla?\(([^)]*)\)$/i.exec(t) || /^rgba?\(([^)]*)\)$/i.exec(t);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean);
    const nums = parts.slice(0, 3).map((p) => {
      const n = Number.parseFloat(p);
      return p.endsWith("%") && !t.startsWith("hsl") ? Math.round(n * 2.55) : n;
    });
    if (nums.every(Number.isFinite)) {
      if (/^hsl/i.test(t)) {
        const [h, s, l] = [nums[0], nums[1] / 100, nums[2] / 100];
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const m = l - c / 2;
        const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
        return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
      }
      return [nums[0], nums[1], nums[2]];
    }
  }
  throw new Error(`unparseable color: ${v}`);
}

const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
function ratio(a: Rgb, b: Rgb): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function block(selector: string): Record<string, string> {
  const m = new RegExp(`${selector.replace(/[.*]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`block not found: ${selector}`);
  const out: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = /^(--[a-z0-9-]+):\s*(.+?);?\s*(\/\*.*)?$/i.exec(line.trim());
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

const light = block(":root");
const dark = block(".dark");
const themes = { light, dark } as const;
type Tokens = Record<string, string>;
const tok = (t: Tokens, name: string): Rgb => parseColor(t[name] ?? (() => { throw new Error(`missing ${name}`); })());

// [fg, bg, min] — text 4.5, UI/graphical 3.0
const PAIRS: [string, string, number][] = [
  ["--pi-text", "--pi-card", 4.5],
  ["--pi-text", "--pi-dark", 4.5],
  ["--pi-text-muted", "--pi-card", 4.5],
  ["--pi-text-muted", "--pi-dark", 4.5],
  ["--pi-text-muted", "--pi-darker", 4.5],
  ["--pi-accent-text", "--pi-card", 4.5],
  ["--pi-accent-text", "--pi-dark", 4.5],
  ["--pi-on-accent", "--pi-accent", 4.5],
  ["--pi-success", "--pi-card", 4.5],
  ["--pi-warning", "--pi-card", 4.5],
  ["--pi-error", "--pi-card", 4.5],
  ["--pi-success", "--pi-success-soft", 4.5],
  ["--pi-warning", "--pi-warning-soft", 4.5],
  ["--pi-error", "--pi-error-soft", 4.5],
  ["--pi-chart-1", "--pi-card", 3.0],
  ["--pi-chart-2", "--pi-card", 3.0],
  ["--pi-chart-3", "--pi-card", 3.0],
  ["--pi-chart-4", "--pi-card", 3.0],
  // WCAG 1.4.11: the edge that identifies a control must reach 3:1
  ["--pi-control-border", "--pi-card", 3.0],
  ["--pi-control-border", "--pi-dark", 3.0],
];

describe("theme tokens: computed contrast, both themes", () => {
  for (const [themeName, t] of Object.entries(themes)) {
    for (const [fg, bg, min] of PAIRS) {
      it(`${themeName}: ${fg} on ${bg} >= ${min}:1`, () => {
        expect(ratio(tok(t, fg), tok(t, bg))).toBeGreaterThanOrEqual(min);
      });
    }
  }

  it("pins the teal brand values (unchanged from 3.4, both themes)", () => {
    for (const t of [light, dark]) {
      expect(t["--pi-brand"]).toBe("#0d9488");
      expect(t["--pi-accent"]).toBe("#0f766e");
      expect(t["--pi-accent-hover"]).toBe("#115e59");
      expect(t["--pi-on-accent"].toLowerCase()).toBe("#ffffff");
    }
    expect(light["--pi-accent-text"]).toBe("#0f766e");
    expect(dark["--pi-accent-text"]).toBe("#2dd4bf");
  });
});
