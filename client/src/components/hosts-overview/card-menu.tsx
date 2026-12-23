// The "⋮" menu on a Fleet card (4.1): arrow keys, Home/End, Escape and Tab as in the ARIA menu pattern.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, MoreVertical } from "lucide-react";
import { cn } from "@/lib/utils";

export type CardMenuItem = {
  label: string;
  testId?: string;
  disabled?: boolean;
  /** Given = a check box in the menu; choosing it leaves the menu open. */
  checked?: boolean;
  onSelect: () => void;
};

export function CardMenu({ label, items, testId }: { label: string; items: CardMenuItem[]; testId?: string }) {
  const [open, setOpen] = useState<false | "first" | "last">(false);
  const [below, setBelow] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const entries = () => Array.from(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? []);

  // Up over its own card; down when the header is in the way.
  useLayoutEffect(() => {
    if (!open || !menu.current || !button.current) return;
    const top = button.current.getBoundingClientRect().top;
    const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    setBelow(top - menu.current.offsetHeight - 8 < header);
    const all = entries();
    all[open === "last" ? all.length - 1 : 0]?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") return setOpen(false); // and on to the next control
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (e.key !== "Escape" && to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    if (to === undefined) close();
    else all[to]?.focus();
  };

  return (
    <div ref={root} className="relative ml-auto">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!open}
        data-testid={testId}
        onClick={() => setOpen((o) => (o ? false : "first"))}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          setOpen(e.key === "ArrowUp" ? "last" : "first");
        }}
        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-pi-border bg-pi-card text-pi-text hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
      >
        <MoreVertical className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          onKeyDown={onKeyDown}
          className={cn("absolute right-0 z-30 w-72 max-w-[calc(100vw-4rem)] rounded-lg border border-pi-border bg-pi-card p-1 shadow-lg", below ? "top-full mt-1" : "bottom-full mb-1")}
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={it.checked}
              aria-disabled={it.disabled || undefined}
              tabIndex={-1}
              data-testid={it.testId}
              onClick={() => {
                if (it.disabled) return;
                it.onSelect();
                if (it.checked === undefined) close();
              }}
              className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-pi-text hover:bg-pi-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pi-accent aria-disabled:opacity-60"
            >
              <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center", it.checked !== undefined && "rounded border border-pi-text-muted")}>
                {it.checked && <Check className="h-3 w-3" aria-hidden />}
              </span>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
