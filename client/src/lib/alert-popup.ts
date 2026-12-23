// One pop-up for whatever changed: a single alert by its name, several as a summary (4.1).
import { alertText, resolvedText, type AlertView } from "@/hooks/use-alerts";

const MAX_NAMED = 3;
export type AlertPopup = { title: string; description: string; type: "foreground" | "background"; duration: number; variant?: "alert" };

const several = (texts: string[]) => [...texts.slice(0, MAX_NAMED), ...(texts.length > MAX_NAMED ? [`and ${texts.length - MAX_NAMED} more`] : [])].join("\n");

/** `type`: a screen reader reads "foreground" at once (critical alerts), "background" when it is idle. */
export function alertPopup(opened: readonly AlertView[], resolved: readonly AlertView[]): AlertPopup | null {
  const news = [...opened].sort((a, b) => Number(b.severity === "critical") - Number(a.severity === "critical"));
  if (news.length === 0) {
    if (resolved.length === 0) return null;
    return { title: resolved.length === 1 ? "Resolved" : `${resolved.length} alerts resolved`, description: several(resolved.map(resolvedText)), type: "background", duration: 6000 };
  }
  const critical = news.filter((a) => a.severity === "critical").length;
  const done = resolved.length > 0 ? `, ${resolved.length} resolved` : "";
  const title = news.length === 1 && !done
    ? (critical ? "Host alert" : "System Alert")
    : `${news.length} ${news.length === 1 ? "alert" : "alerts"}${critical ? ` (${critical} critical)` : ""}${done}`;
  return { title, description: several(news.map(alertText)), type: critical ? "foreground" : "background", duration: 10_000, variant: "alert" };
}
