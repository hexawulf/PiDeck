// Paging by the last row seen (time and id), newest first: every page costs the
// same, and rows that are added meanwhile move nothing.
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { z } from "@shared/zod";

export type PagePoint = { at: Date; id: number };

/** Older than this row. Compared as a pair, so that the index leads straight to it. */
export const olderThan = (at: AnyColumn, id: AnyColumn, p: PagePoint): SQL => sql`(${at}, ${id}) < (${sql.param(p.at, at)}, ${p.id})`;

/** Times that Postgres can compare with: it has no year 0. */
const inRange = (t: number) => t >= 0 && t < Date.UTC(10_000, 0);
export const queryTime = z.iso.datetime().refine((s) => inRange(Date.parse(s)));

export const encodePoint = (p: PagePoint): string => `${p.at.getTime()}-${p.id}`;

export function decodePoint(raw: string): PagePoint | null {
  const m = /^(\d{1,15})-(\d{1,10})$/.exec(raw);
  if (!m) return null;
  const at = new Date(Number(m[1]));
  const id = Number(m[2]);
  return !inRange(at.getTime()) || id > 2_147_483_647 ? null : { at, id };
}

/** All rows for an export as text, page by page, up to `max`. */
export async function* exportRows<T extends { id: number }>(
  page: (before: PagePoint | null, limit: number) => Promise<T[]>,
  timeOf: (row: T) => Date,
  line: (row: T) => string,
  max: number,
): AsyncGenerator<string> {
  let before: PagePoint | null = null;
  for (let left = max; left > 0; ) {
    const rows: T[] = await page(before, Math.min(left, 1000));
    if (rows.length === 0) return;
    yield rows.map(line).join("");
    left -= rows.length;
    const last = rows[rows.length - 1];
    before = { at: timeOf(last), id: last.id };
  }
}
