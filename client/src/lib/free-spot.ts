// Where a pop-up can stand without covering a button.
export type Box = { left: number; right: number; top: number; bottom: number };
const hits = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The lowest free place for a box of this height in one of the columns (first
 * column first), `gap` px away from everything in `taken`. Null = there is none.
 */
export function freeSpot({ height, columns, taken, gap = 6 }: { height: number; columns: readonly Box[]; taken: readonly Box[]; gap?: number }): Box | null {
  for (const col of columns) {
    const near = taken.filter((b) => b.left - gap < col.right && col.left < b.right + gap);
    // The lowest place ends at the column's end, or right above something that is in the way.
    const ends = [col.bottom, ...near.map((b) => b.top - gap)].filter((y) => y <= col.bottom && y - height >= col.top).sort((a, b) => b - a);
    for (const bottom of ends) {
      const box = { left: col.left, right: col.right, top: bottom - height, bottom };
      const wide = { left: box.left - gap, right: box.right + gap, top: box.top - gap + 0.5, bottom: box.bottom + gap - 0.5 };
      if (!near.some((b) => hits(wide, b))) return box;
    }
  }
  return null;
}
