import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/theme-provider";

/**
 * Pre-resolved class list: exactly `twMerge(buttonVariants({ variant: "outline",
 * size: "sm", className }))` for the className this component passes (locked by
 * tests/unit/theme-toggle.test.ts). A plain <button> with these classes renders
 * identically to ui/Button, but keeps tailwind-merge + cva off the public
 * landing path (S8): the landing page then never loads the utils chunk.
 * Callers may only pass classes already present here (duplicates are harmless).
 */
export const THEME_TOGGLE_CLASSES =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 border hover:text-accent-foreground h-9 p-2 bg-transparent hover:bg-pi-card-hover border-pi-border text-pi-text";

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { resolvedTheme, toggleTheme } = useTheme();
  const next = resolvedTheme === "dark" ? "light" : "dark";
  return (
    <button
      onClick={toggleTheme}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      data-testid="theme-toggle"
      className={`${THEME_TOGGLE_CLASSES} ${className}`}
    >
      {resolvedTheme === "dark" ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
    </button>
  );
}
