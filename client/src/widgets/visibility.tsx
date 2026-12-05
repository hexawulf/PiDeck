// Shared IntersectionObserver visibility tracking for dashboard widgets (WP5).
// Widgets outside the viewport pause steady-state polling and resume as soon as
// they scroll back into view. Defaults to `true` when IntersectionObserver is
// absent (jsdom / unit tests) or outside a WidgetFrame.
import { createContext, useContext, useEffect, useState, type RefObject } from "react";

type Listener = (visible: boolean) => void;

const listeners = new WeakMap<Element, Listener>();
let sharedObserver: IntersectionObserver | null = null;

function getObserver(): IntersectionObserver | null {
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return null;
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          listeners.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: "80px 0px", threshold: 0 },
    );
  }
  return sharedObserver;
}

/** Observe whether `ref.current` intersects the viewport (+80px vertical margin). */
export function useElementVisible(ref: RefObject<Element | null>): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    const obs = getObserver();
    if (!el || !obs) return;
    listeners.set(el, setVisible);
    obs.observe(el);
    return () => {
      obs.unobserve(el);
      listeners.delete(el);
    };
  }, [ref]);
  return visible;
}

export const WidgetVisibilityContext = createContext<boolean>(true);

/** True when the enclosing WidgetFrame is visible in the viewport (or outside a frame). */
export function useWidgetVisible(): boolean {
  return useContext(WidgetVisibilityContext);
}
