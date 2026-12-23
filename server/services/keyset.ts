// Paging by the last row seen (time and id), newest first: every page costs the
// same, and rows that are added meanwhile move nothing.
export type PagePoint = { at: Date; id: number };

export const encodePoint = (p: PagePoint): string => `${p.at.getTime()}-${p.id}`;

export function decodePoint(raw: string): PagePoint | null {
  const m = /^(\d{1,15})-(\d{1,10})$/.exec(raw);
  if (!m) return null;
  const at = new Date(Number(m[1]));
  const id = Number(m[2]);
  return Number.isNaN(at.getTime()) || id > 2_147_483_647 ? null : { at, id };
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
