import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

const HintBubble = lazy(() => import("@/components/hint-bubble"));
const DELAY_MS = 500;

/**
 * The name of an icon button, shown on mouse hover and on keyboard focus.
 * The button carries its own aria-label; the bubble is for sighted users.
 * Its code loads with the first hint: the header needs none to start.
 */
export function Hint({ text, children }: { text: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState(false);

  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <span
      ref={ref}
      className="inline-flex"
      onPointerEnter={(e) => {
        if (e.pointerType === "touch") return;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setOpen(true), DELAY_MS);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => e.target.matches(":focus-visible") && setOpen(true)}
      onBlur={hide}
      onKeyDown={(e) => e.key === "Escape" && hide()}
    >
      {children}
      {open && (
        <Suspense fallback={null}>
          <HintBubble text={text} anchor={ref} />
        </Suspense>
      )}
    </span>
  );
}
