import { describe, expect, it } from "vitest";
import { twMerge } from "tailwind-merge";
import { THEME_TOGGLE_CLASSES } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

// theme-toggle renders a plain <button> instead of ui/Button so tailwind-merge
// stays off the landing path. This test locks the hand-written class list to the
// exact twMerge output of Button variant="outline" size="sm" with the className
// ThemeToggle passes — for every call site (app-shell passes none, landing passes
// "rounded-md border"). If buttonVariants or the toggle's own classes change, this fails.
const OWN = "p-2 bg-transparent hover:bg-pi-card-hover border-pi-border text-pi-text";

describe("THEME_TOGGLE_CLASSES", () => {
  it.each(["", "rounded-md border"])("matches twMerge(buttonVariants(outline, sm)) for className %j", (extra) => {
    const rendered = cn(buttonVariants({ variant: "outline", size: "sm", className: `${OWN} ${extra}` }));
    const asSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
    expect(asSet(THEME_TOGGLE_CLASSES)).toEqual(asSet(rendered));
    // appending a caller className with only duplicate classes must not change the set
    expect(asSet(twMerge(`${THEME_TOGGLE_CLASSES} ${extra}`))).toEqual(asSet(THEME_TOGGLE_CLASSES));
  });

  it("does not import tailwind-merge into the toggle module graph (source check)", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../../client/src/components/theme-toggle.tsx", import.meta.url), "utf8"),
    );
    expect(src).not.toMatch(/lib\/utils/);
    expect(src).not.toMatch(/ui\/button/);
  });
});
