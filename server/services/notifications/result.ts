// What became of an alert's message, over all channels (4.1).
import type { NotificationDeliveryRow, NotificationResult } from "@shared/schema";

export type Outcome = "sent" | "failed" | "rate_limited" | "suppressed";
export const outcomeOf = (row: NotificationDeliveryRow | null): Outcome => (row?.status as Outcome | undefined) ?? "sent"; // no row: it was sent before

/** One word for what the channels did with a message. */
export function resultOf(outcomes: readonly Outcome[]): NotificationResult {
  if (outcomes.length === 0) return "none";
  const sent = outcomes.filter((o) => o === "sent").length;
  if (sent > 0) return sent === outcomes.length ? "sent" : "partial";
  if (outcomes.includes("suppressed")) return "suppressed";
  return outcomes.every((o) => o === "rate_limited") ? "rate_limited" : "failed";
}
