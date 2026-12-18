import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { useLocation } from "wouter";
import type { Store } from "@/prefs/prefs";

// 4.0 five-step demo tour. It renders ONLY in a real browser session:
// navigator.webdriver is true under Playwright, so the tour never starts in
// tests or in the CI/visual screenshots (scripts/visual). Dismissal is stored
// in the isolated demo prefs store (pideck.demo.*), never the real prefs.

const TOUR_KEY = "tour-dismissed";

const STEPS = [
  {
    target: '[data-testid="demo-banner"]',
    title: "Synthetic demo",
    text: "This is the real PiDeck app running on a synthetic 4-host fleet. No login, no server — no data leaves your browser.",
  },
  {
    target: '[data-testid="section-tabs"]',
    title: "One navigation",
    text: "Every page, always here: Dashboard, Apps and Logs of the selected host, then the fleet-wide pages. On a phone the fleet-wide ones are in the bottom bar.",
  },
  {
    target: '[data-testid="host-switcher"]',
    title: "Switch hosts",
    text: "Pick a machine here or in the command palette; the page you are on stays. Each host keeps its own dashboard layout.",
  },
  {
    target: "[data-widget]",
    title: "Live widgets",
    text: "CPU, memory, temperature, disks, network and more — drag to rearrange, resize, hide, and zoom charts from 15 minutes to 90 days.",
  },
  {
    target: '[data-testid="palette-button"]',
    title: "Ctrl/⌘+K for the rest",
    text: "Search, every action, every page. Press ? for the full shortcut list.",
  },
] as const;

function isRealBrowser(): boolean {
  return typeof navigator !== "undefined" && !navigator.webdriver;
}

export default function DemoTour({ store }: { store: Store }) {
  const [dismissed, setDismissed] = useState(() => store.getItem(TOUR_KEY) === "1");
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);

  const [path] = useLocation();
  const active = isRealBrowser() && !path.startsWith("/styleguide") && !dismissed && step < STEPS.length;

  const dismiss = useCallback(() => {
    try {
      store.setItem(TOUR_KEY, "1");
    } catch {
      // storage blocked: tour just stays for this session
    }
    setDismissed(true);
    restoreFocus.current?.focus();
  }, [store]);

  // Track the target element of the current step.
  useEffect(() => {
    if (!active) return;
    const update = () => {
      const el = document.querySelector(STEPS[step].target);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setRect(r);
          return;
        }
      }
      setRect(null); // target hidden (e.g. phone layout): centered card
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const t = window.setTimeout(update, 300); // after first paint settles
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      window.clearTimeout(t);
    };
  }, [active, step]);

  // Focus the card on every step, Escape dismisses.
  useEffect(() => {
    if (!active) return;
    restoreFocus.current ??= document.activeElement as HTMLElement | null; // the opener, not the previous step's button
    cardRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, step, dismiss]);

  if (!active) return null;

  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  // Card placement: next to the spotlight when there is room, else centered.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let style: CSSProperties;
  if (rect) {
    const cardW = Math.min(340, vw - 32);
    const below = rect.bottom + 12 + 180 < vh;
    const top = below ? rect.bottom + 12 : Math.max(12, rect.top - 12 - 180);
    let left = rect.left + rect.width / 2 - cardW / 2;
    left = Math.max(12, Math.min(left, vw - cardW - 12));
    style = { position: "fixed", top, left, width: cardW, zIndex: 60 };
  } else {
    style = {
      position: "fixed",
      left: "50%",
      top: "50%",
      transform: "translate(-50%, -50%)",
      width: Math.min(340, vw - 32),
      zIndex: 60,
    };
  }

  return (
    <>
      {rect && (
        <div
          aria-hidden
          data-testid="tour-spotlight"
          className="fixed rounded-lg ring-2 ring-pi-accent-text"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
            zIndex: 55,
            pointerEvents: "none",
            transition: "none",
          }}
        />
      )}
      {/* a dimming scrim is black in both themes */}
      {!rect && <div aria-hidden className="fixed inset-0 bg-black/45" style={{ zIndex: 55 }} />} {/* theme-ok */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-label={`Demo tour, step ${step + 1} of ${STEPS.length}: ${s.title}`}
        data-testid="tour-card"
        tabIndex={-1}
        className="rounded-xl border border-pi-border bg-pi-card p-4 text-pi-text shadow-2xl outline-none"
        style={style}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-sm font-semibold" data-testid="tour-title">
            {s.title}
          </h2>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss tour"
            data-testid="tour-skip"
            className="rounded-md p-1 text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <p className="mt-2 text-sm text-pi-text-muted" data-testid="tour-text">
          {s.text}
        </p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-xs text-pi-text-muted" data-testid="tour-step-indicator">
            {step + 1} / {STEPS.length}
          </span>
          <button
            type="button"
            data-testid="tour-next"
            onClick={() => (last ? dismiss() : setStep(step + 1))}
            className="rounded-md bg-pi-accent px-3 py-1.5 text-sm font-semibold text-pi-on-accent hover:bg-pi-accent-hover"
          >
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </>
  );
}
