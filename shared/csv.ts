// CSV for a spreadsheet (alert history, audit log). Shared with /demo.

/**
 * One cell. A spreadsheet runs a cell that starts with = + - or @ (also after a
 * tab or a line break) as a formula, and these texts come from hosts and people
 * who sign in: an apostrophe in front makes it plain text. Also in the middle of
 * a cell: where the list separator is ";", this file is split there and at line
 * breaks, whatever the quotes say.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const text = value.replace(/\0/g, "");
  const start = /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(text) ? `'${text}` : text;
  const safe = start.replace(/([;\r\n][\s\uFEFF"]*)([=+\-@])?/g, (_all, before: string, sign?: string) => (sign ? `${before}'${sign}` : before));
  return /[",\r\n;]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A line, CRLF at its end (RFC 4180). */
export const csvLine = (cells: readonly (string | number | null)[]): string => `${cells.map(csvCell).join(",")}\r\n`;

/** Without it Excel reads "°C" and names in the wrong character set. */
export const CSV_BOM = "\uFEFF";
