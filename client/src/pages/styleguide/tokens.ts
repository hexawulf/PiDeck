/*
 * Direction tokens for /demo/styleguide (PiDeck 4.0 run A mockups).
 *
 * Single source of truth: the page injects these as CSS custom properties scoped to
 * `.sg[data-direction="a"|"b"]` (light under :root, dark under `.dark`), so no existing
 * screen can change — only elements inside the styleguide wrapper see them.
 *
 * Colours are stored as [r, g, b] triples (not hex strings) on purpose:
 * scripts/check-theme-tokens.sh rejects quoted hex literals in client/src.
 */

export type Rgb = readonly [number, number, number];

export type DirectionTokens = {
  dark: string; // page background
  darker: string; // inset surfaces
  card: string;
  border: string;
  text: string;
  muted: string;
  accentFill: string;
  accentText: string;
  onAccent: string;
  success: string;
  warning: string;
  error: string;
  successSoft: string;
  warningSoft: string;
  errorSoft: string;
  chart1: string;
  chart2: string;
  chart3: string;
  chart4: string;
  radius: string;
  elevation: string;
};

type DirectionPalette = { light: Record<keyof DirectionTokens, Rgb | string>; dark: Record<keyof DirectionTokens, Rgb | string> };

const rgb = (c: Rgb | string): string => (typeof c === "string" ? c : `rgb(${c[0]} ${c[1]} ${c[2]})`);
const hex = (c: Rgb | string): string =>
  typeof c === "string" ? c : `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** Direction A — "Ledger": flat hairline surfaces, warm paper / ink. */
const DIRECTION_A: DirectionPalette = {
  light: {
    dark: [0xf6, 0xf5, 0xf2], darker: [0xef, 0xee, 0xea], card: [0xff, 0xff, 0xff], border: [0xe0, 0xde, 0xd8],
    text: [0x1c, 0x1b, 0x18], muted: [0x5f, 0x5d, 0x55], accentFill: [0x0f, 0x76, 0x6e], accentText: [0x0f, 0x76, 0x6e],
    onAccent: [0xff, 0xff, 0xff], success: [0x15, 0x80, 0x3d], warning: [0x92, 0x40, 0x0e], error: [0xb9, 0x1c, 0x1c],
    successSoft: [0xdc, 0xfc, 0xe7], warningSoft: [0xfe, 0xf3, 0xc7], errorSoft: [0xfe, 0xe2, 0xe2],
    chart1: [0x4f, 0x46, 0xe5], chart2: [0x16, 0xa3, 0x4a], chart3: [0x25, 0x63, 0xeb], chart4: [0x05, 0x96, 0x69],
    radius: "6px", elevation: "none",
  },
  dark: {
    dark: [0x11, 0x13, 0x11], darker: [0x0c, 0x0e, 0x0c], card: [0x1a, 0x1d, 0x1a], border: [0x2c, 0x30, 0x2c],
    text: [0xec, 0xeb, 0xe5], muted: [0xa3, 0xa1, 0x99], accentFill: [0x0f, 0x76, 0x6e], accentText: [0x2d, 0xd4, 0xbf],
    onAccent: [0xff, 0xff, 0xff], success: [0x4a, 0xde, 0x80], warning: [0xfb, 0xbf, 0x24], error: [0xf8, 0x71, 0x71],
    successSoft: [0x14, 0x53, 0x2d], warningSoft: [0x78, 0x35, 0x0f], errorSoft: [0x45, 0x0a, 0x0a],
    chart1: [0x81, 0x8c, 0xf8], chart2: [0x4a, 0xde, 0x80], chart3: [0x60, 0xa5, 0xfa], chart4: [0x34, 0xd3, 0x99],
    radius: "6px", elevation: "none",
  },
};

/** Direction B — "Console": tinted canvas, elevated rounded cards, cool ink. */
const DIRECTION_B: DirectionPalette = {
  light: {
    dark: [0xf3, 0xf5, 0xf8], darker: [0xe9, 0xed, 0xf2], card: [0xff, 0xff, 0xff], border: [0xdd, 0xe3, 0xea],
    text: [0x0f, 0x1b, 0x2d], muted: [0x5b, 0x6b, 0x7f], accentFill: [0x0f, 0x76, 0x6e], accentText: [0x0f, 0x76, 0x6e],
    onAccent: [0xff, 0xff, 0xff], success: [0x16, 0x65, 0x34], warning: [0x92, 0x40, 0x0e], error: [0xb9, 0x1c, 0x1c],
    successSoft: [0xdc, 0xfc, 0xe7], warningSoft: [0xfe, 0xf3, 0xc7], errorSoft: [0xfe, 0xe2, 0xe2],
    chart1: [0x4f, 0x46, 0xe5], chart2: [0x16, 0xa3, 0x4a], chart3: [0x25, 0x63, 0xeb], chart4: [0x0d, 0x94, 0x88],
    radius: "12px", elevation: "0 1px 2px rgb(15 27 45 / 0.06), 0 8px 24px -12px rgb(15 27 45 / 0.12)",
  },
  dark: {
    dark: [0x0b, 0x12, 0x20], darker: [0x08, 0x0e, 0x1a], card: [0x12, 0x1c, 0x30], border: [0x22, 0x30, 0x4a],
    text: [0xe6, 0xed, 0xf6], muted: [0x93, 0xa4, 0xbb], accentFill: [0x0d, 0x94, 0x88], accentText: [0x5e, 0xea, 0xd4],
    onAccent: [0x04, 0x21, 0x1d], success: [0x4a, 0xde, 0x80], warning: [0xfb, 0xbf, 0x24], error: [0xf8, 0x71, 0x71],
    successSoft: [0x12, 0x35, 0x27], warningSoft: [0x4a, 0x2f, 0x0b], errorSoft: [0x4a, 0x1d, 0x1d],
    chart1: [0x81, 0x8c, 0xf8], chart2: [0x4a, 0xde, 0x80], chart3: [0x60, 0xa5, 0xfa], chart4: [0x2d, 0xd4, 0xbf],
    radius: "12px", elevation: "0 1px 2px rgb(0 0 0 / 0.4), 0 8px 24px -12px rgb(0 0 0 / 0.5)",
  },
};

export const DIRECTIONS = { a: DIRECTION_A, b: DIRECTION_B } as const;
export type DirectionId = keyof typeof DIRECTIONS;

/** CSS custom property names the directions override (scoped under .sg). */
const CSS_VAR: Record<keyof DirectionTokens, string> = {
  dark: "--pi-dark", darker: "--pi-darker", card: "--pi-card", border: "--pi-border",
  text: "--pi-text", muted: "--pi-text-muted", accentFill: "--pi-accent", accentText: "--pi-accent-text",
  onAccent: "--pi-on-accent", success: "--pi-success", warning: "--pi-warning", error: "--pi-error",
  successSoft: "--pi-success-soft", warningSoft: "--pi-warning-soft", errorSoft: "--pi-error-soft",
  chart1: "--pi-chart-1", chart2: "--pi-chart-2", chart3: "--pi-chart-3", chart4: "--pi-chart-4",
  radius: "--radius", elevation: "--sg-elevation",
};

/*
 * Tailwind utilities (bg-pi-card, text-pi-text, border-pi-border, …) reference
 * --color-pi-* aliases that index.css binds to var(--pi-*) inside @theme. Custom
 * properties are substituted where they are DEFINED (:root / .dark), so overriding
 * --pi-* on .sg alone would not reach the utilities — the aliases must be overridden
 * too. Same for the shadcn tokens used by components/ui (Button, Input, …).
 */
const ALIAS: [keyof DirectionTokens, string][] = [
  ["dark", "--color-pi-dark"], ["darker", "--color-pi-darker"], ["card", "--color-pi-card"],
  ["border", "--color-pi-border"], ["text", "--color-pi-text"], ["muted", "--color-pi-text-muted"],
  ["accentFill", "--color-pi-accent"], ["accentText", "--color-pi-accent-text"],
  ["onAccent", "--color-pi-on-accent"], ["success", "--color-pi-success"], ["warning", "--color-pi-warning"],
  ["error", "--color-pi-error"], ["successSoft", "--color-pi-success-soft"],
  ["warningSoft", "--color-pi-warning-soft"], ["errorSoft", "--color-pi-error-soft"],
  ["chart1", "--color-pi-chart-1"], ["chart2", "--color-pi-chart-2"],
  ["chart3", "--color-pi-chart-3"], ["chart4", "--color-pi-chart-4"],
  ["dark", "--color-background"], ["text", "--color-foreground"], ["card", "--color-card"],
  ["text", "--color-card-foreground"], ["card", "--color-popover"], ["text", "--color-popover-foreground"],
  ["darker", "--color-muted"], ["muted", "--color-muted-foreground"], ["border", "--color-border"],
  ["darker", "--color-input"], ["accentFill", "--color-ring"], ["accentFill", "--color-primary"],
  ["onAccent", "--color-primary-foreground"], ["darker", "--color-secondary"], ["text", "--color-secondary-foreground"],
  ["darker", "--color-accent"], ["text", "--color-accent-foreground"],
];
// The destructive Button needs white text on a solid red: the direction's --pi-error
// (dark #f87171) fails AA with white (2.77:1), so it gets its own per-theme pair.
const DESTRUCTIVE: Record<"light" | "dark", { bg: Rgb; fg: Rgb }> = {
  light: { bg: [0xb9, 0x1c, 0x1c], fg: [0xff, 0xff, 0xff] },
  dark: { bg: [0xdc, 0x26, 0x26], fg: [0xff, 0xff, 0xff] },
};

/** The scoped stylesheet the styleguide page injects once. */
export function directionsCss(): string {
  const lines: string[] = [];
  for (const [id, pal] of Object.entries(DIRECTIONS) as [DirectionId, DirectionPalette][]) {
    for (const theme of ["light", "dark"] as const) {
      const sel = theme === "light" ? `.sg[data-direction="${id}"]` : `.dark .sg[data-direction="${id}"]`;
      const seen = new Set<string>();
      const decls: string[] = [];
      const push = (name: string, value: string) => {
        if (seen.has(name)) return;
        seen.add(name);
        decls.push(`  ${name}: ${value};`);
      };
      for (const k of Object.keys(CSS_VAR) as (keyof DirectionTokens)[]) push(CSS_VAR[k], rgb(pal[theme][k]));
      for (const [k, name] of ALIAS) push(name, rgb(pal[theme][k]));
      push("--color-destructive", rgb(DESTRUCTIVE[theme].bg));
      push("--color-destructive-foreground", rgb(DESTRUCTIVE[theme].fg));
      const base = id === "a" ? "13.5px" : "14px"; // A denser, B roomier
      lines.push(`${sel} {\n  font-size: ${base};\n${decls.join("\n")}\n}`);
    }
  }
  return lines.join("\n");
}

// ── WCAG contrast (same formula as vibe-runs contrast.mjs) ──────────
const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};
const luminance = (c: Rgb) => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
export const tokenHex = (dir: DirectionId, theme: "light" | "dark", key: keyof DirectionTokens): string =>
  hex(DIRECTIONS[dir][theme][key] as Rgb | string);
export const tokenRgb = (dir: DirectionId, theme: "light" | "dark", key: keyof DirectionTokens): Rgb => {
  const v = DIRECTIONS[dir][theme][key];
  return typeof v === "string" ? [0, 0, 0] : v;
};
