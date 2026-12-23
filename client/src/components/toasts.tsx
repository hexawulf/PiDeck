// The app's pop-ups (lazy): the toaster, and a place for it that covers no button (4.1).
import { useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { useToast } from "@/hooks/use-toast";
import { freeSpot, type Box } from "@/lib/free-spot";

const CONTROLS = "button, input, select, textarea, summary, [role=button]";
const EDGE = 8;

function boxes(selector: string, not: Element): Box[] {
  return Array.from(document.querySelectorAll(selector))
    .filter((el) => !not.contains(el))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth);
}

/** Move the pop-up to a free place. With none, only the badge and the screen reader tell of the alert. */
function place(): void {
  const toast = document.querySelector<HTMLElement>('[data-testid="toast"]');
  const list = toast?.closest("ol");
  if (!toast || !list) return;
  const height = toast.offsetHeight;
  const width = list.offsetWidth;
  const nav = Array.from(document.querySelectorAll('[data-testid="section-tabs"]')).map((n) => n.getBoundingClientRect()).find((r) => r.height > 0 && r.bottom >= innerHeight - 1);
  const main = document.querySelector("main")?.getBoundingClientRect();
  const headerEnd = Math.max(0, document.querySelector("header")?.getBoundingClientRect().bottom ?? 0);
  const right = document.documentElement.clientWidth - (nav ? EDGE : 24);
  // the lowest free place: on phones above the navigation, and never over the header
  const area = { top: headerEnd + EDGE, bottom: nav ? nav.top - EDGE : innerHeight - 24 };
  const columns: Box[] = [{ ...area, left: right - width, right }];
  const start = (main?.left ?? 0) + 16;
  if (!nav && start + width < right) columns.push({ ...area, left: start, right: start + width });
  const controls = boxes(CONTROLS, list);
  // Links too, where possible; a Fleet card is one large link, so not at any price.
  const spot = freeSpot({ height, columns, taken: [...controls, ...boxes("a[href]", list)] }) ?? freeSpot({ height, columns, taken: controls });
  list.style.visibility = spot ? "" : "hidden";
  if (!spot) return;
  // From its place at the bottom right (toast.tsx). A transform, because that is no layout shift.
  const style = getComputedStyle(list);
  const [x, y] = [spot.right - (document.documentElement.clientWidth - parseFloat(style.right)), spot.bottom - (innerHeight - parseFloat(style.bottom))];
  list.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

export default function Toasts() {
  const { toasts } = useToast();
  const open = toasts.some((t) => t.open);
  useEffect(() => {
    if (!open) return;
    let frame = requestAnimationFrame(place);
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const timer = setInterval(again, 250); // cards load and grow under it
    window.addEventListener("scroll", again, { capture: true, passive: true });
    window.addEventListener("resize", again);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
      window.removeEventListener("scroll", again, { capture: true });
      window.removeEventListener("resize", again);
    };
  }, [open, toasts]);
  return <Toaster />;
}
