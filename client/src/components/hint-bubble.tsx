import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

const GAP_PX = 6;
const EDGE_PX = 8;

/** The bubble of a <Hint>: centred below its button (above it when there is no room), kept inside the window. */
export default function HintBubble({ text, anchor }: { text: string; anchor: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const b = ref.current?.getBoundingClientRect();
    if (!a || !b) return;
    const below = a.bottom + GAP_PX;
    const left = a.left + a.width / 2 - b.width / 2;
    setPos({
      left: Math.max(EDGE_PX, Math.min(left, document.documentElement.clientWidth - b.width - EDGE_PX)),
      top: below + b.height > window.innerHeight ? a.top - GAP_PX - b.height : below,
    });
  }, [anchor, text]);

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      style={pos ?? { left: 0, top: 0, visibility: "hidden" }}
      className="pointer-events-none fixed z-50 whitespace-nowrap rounded-md border border-pi-border bg-pi-card px-3 py-1.5 text-sm text-pi-text shadow-md"
    >
      {text}
    </div>,
    document.body,
  );
}
