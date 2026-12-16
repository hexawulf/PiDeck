/*
 * /demo/styleguide — PiDeck 4.0 styleguide (lazy chunk, noindex, not linked).
 *
 * Two design directions A ("Ledger") and B ("Console") with a switch: direction tokens
 * are injected scoped to `.sg[data-direction=…]` (tokens.ts), so no existing screen can
 * change. Screens are built from real components and the demo fleet data (demo adapter:
 * zero real /api requests).
 */
import { useEffect, useState } from "react";
import { Laptop } from "lucide-react";
import { cn } from "@/lib/utils";
import { directionsCss, type DirectionId } from "./tokens";
import { Section } from "./parts";
import { TokensSection, ComponentsSection, StatesSection } from "./sections";
import { ShellMock, FleetHomeMock, HostOverviewMock, AlertsMock, LogsMock } from "./screens";
import { ScreenFrame } from "./parts";

const SG_DIR_KEY = "pideck.demo.sg-direction";

function useDirection(): [DirectionId, (d: DirectionId) => void] {
  const [dir, setDir] = useState<DirectionId>(() => {
    try {
      const v = sessionStorage.getItem(SG_DIR_KEY);
      return v === "a" || v === "b" ? v : "a";
    } catch {
      return "a";
    }
  });
  return [dir, (d) => { try { sessionStorage.setItem(SG_DIR_KEY, d); } catch { /* not remembered */ } setDir(d); }];
}

/** Inject the scoped direction tokens once per mount. */
function useDirectionCss() {
  useEffect(() => {
    const el = document.createElement("style");
    el.setAttribute("data-sg-tokens", "");
    el.textContent = directionsCss();
    document.head.appendChild(el);
    return () => el.remove();
  }, []);
}

const themeOf = (): "light" | "dark" =>
  typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";

export default function Styleguide() {
  const embedPhone = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("embed") === "phone";
  if (embedPhone) return <EmbedPhone />;
  return <StyleguidePage />;
}

function EmbedPhone() {
  const [dir] = useDirection();
  return (
    <div className="sg min-h-screen bg-pi-dark text-pi-text" data-direction={dir} data-testid="styleguide-embed-phone">
      <FleetHomeMock dir={dir} />
    </div>
  );
}

function StyleguidePage() {
  const [dir, setDir] = useDirection();
  useDirectionCss();
  const [, setThemeTick] = useState(0);
  useEffect(() => {
    const mo = new MutationObserver(() => setThemeTick((t) => t + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  const theme = themeOf();

  return (
    <div className="sg min-h-screen bg-pi-dark text-pi-text" data-direction={dir} data-testid="styleguide">
      <header className="border-b border-pi-border bg-pi-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-[calc(var(--radius)/1.5)] bg-pi-brand">
              <Laptop className="h-4 w-4 text-pi-on-accent" aria-hidden />
            </span>
            <div>
              <h1 className="text-base font-bold">4.0 styleguide</h1>
              <p className="text-xs text-pi-text-muted">4.0 styleguide · noindex · synthetic demo data · 0 API requests</p>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2" role="radiogroup" aria-label="Design direction" data-testid="sg-direction-switch">
            {(["a", "b"] as DirectionId[]).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={dir === d}
                onClick={() => setDir(d)}
                data-testid={`sg-dir-${d}`}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent",
                  dir === d ? "border-pi-accent bg-pi-accent text-pi-on-accent" : "border-pi-border bg-pi-card text-pi-text",
                )}
              >
                {d === "a" ? "A · Ledger" : "B · Console"}
              </button>
            ))}
            <span className="text-xs text-pi-text-muted">theme: {theme}</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-4 py-6">
        <Section id="sg-tokens" title="Tokens" note={`${dir === "a" ? "A · Ledger" : "B · Console"} · both themes · computed contrast`}>
          <TokensSection dir={dir} />
        </Section>
        <Section id="sg-components" title="Components" note="real ui primitives under the current direction">
          <ComponentsSection />
        </Section>
        <Section id="sg-states" title="States" note="loading / empty / error / data age / toast (G5) — each has a test">
          <StatesSection />
        </Section>
        <Section id="sg-screen-shell" title="Screen · Shell" note="sidebar + top bar mockup (G2)">
          <ScreenFrame title="Shell — direction A/B via the switch">
            <ShellMock dir={dir} />
          </ScreenFrame>
        </Section>
        <Section id="sg-screen-fleet" title="Screen · Fleet home" note="problems first, then host cards (G3)">
          <ScreenFrame title="Fleet home">
            <FleetHomeMock dir={dir} />
          </ScreenFrame>
        </Section>
        <Section id="sg-screen-host" title="Screen · Host overview" note="curated page at /dashboard (G4)">
          <ScreenFrame title="Host overview — hub">
            <HostOverviewMock />
          </ScreenFrame>
        </Section>
        <Section id="sg-screen-alerts" title="Screen · Alerts" note="/alerts (G2)">
          <ScreenFrame title="Alerts">
            <AlertsMock />
          </ScreenFrame>
        </Section>
        <Section id="sg-screen-logs" title="Screen · Logs" note="list + terminal pane">
          <ScreenFrame title="Logs">
            <LogsMock />
          </ScreenFrame>
        </Section>
        <Section id="sg-screen-phone" title="Screen · Phone fleet home" note="open in a real 390 px viewport">
          <div className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-4 text-sm text-pi-text-muted" data-testid="sg-phone-frame">
            A narrow div is not a phone: breakpoints follow the browser window. Open the phone preview in a real
            390 px viewport (tests do exactly that):
            <div className="mt-2">
              <a href="/demo/styleguide?embed=phone" className="font-medium text-pi-accent-text underline underline-offset-4" data-testid="sg-phone-link">
                /demo/styleguide?embed=phone
              </a>
            </div>
          </div>
        </Section>
      </main>
    </div>
  );
}
