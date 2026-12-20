/*
 * Row packing for the dashboard grid (≥ md).
 * ────────────────────────────────────────────────────────────────────
 * Saved prefs hold each card's place in the reading order and its preferred
 * size. What the grid draws is computed from them on every render:
 *
 *   saved layout ── drop hidden + unavailable ── reading order (y, then x)
 *        │
 *        ▼
 *   breakRows()  cut the order into rows, cheapest total cost wins:
 *        │         stretch²  columns a row is short of 12
 *        │         2·shrink² columns it is over (never below minSize.w)
 *        │         3·Σ height difference to the row's tallest card
 *        ▼
 *   fitWidths()  make the row exactly 12 columns: the narrowest card grows
 *        │       first, the widest shrinks first (4+4 → 6+6, 3+4+4 → 4+4+4)
 *        ▼
 *   every card in a row gets the same y and the row's height
 *
 * So every row is full, its cards share top and bottom edges, and a card that
 * is not shown can't leave a hole. The order never changes, and a row whose
 * sizes already add up to 12 columns is kept as it is.
 *
 * Pure module: no React, no react-grid-layout.
 */
import { GRID_COLS, packInOrder, readingOrder, type LayoutItem, type WidgetSizing } from "./prefs";

type Registry = readonly WidgetSizing[];
type SavedLayout = { layout: readonly LayoutItem[]; hidden: readonly string[] };

const SHRINK_WEIGHT = 2;
const HEIGHT_WEIGHT = 3;

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);

type Limits = { minW: number; maxW: number; minH: number; maxH: number };

function limitsOf(registry: Registry): (id: string) => Limits {
  const defs = new Map(registry.map((d) => [d.id, d]));
  return (id) => {
    const d = defs.get(id);
    return { minW: d?.minSize?.w ?? 1, maxW: d?.maxSize?.w ?? GRID_COLS, minH: d?.minSize?.h ?? 1, maxH: d?.maxSize?.h ?? Infinity };
  };
}

/**
 * Change widths one column at a time until they add up to `total`. Cards never
 * go below their minimum; they pass their maximum only when all have reached it
 * (a full row matters more than a maximum).
 */
function fitWidths(widths: readonly number[], limits: readonly Limits[], total: number): number[] {
  const out = [...widths];
  for (let spare = total - sum(out); spare > 0; spare--) {
    const growable = out.filter((w, k) => w < limits[k].maxW);
    const w = Math.min(...(growable.length ? growable : out));
    out[out.findIndex((v, k) => v === w && (!growable.length || v < limits[k].maxW))]++;
  }
  for (let over = sum(out) - total; over > 0; over--) {
    const shrinkable = out.map((w, k) => (w > limits[k].minW ? w : 0));
    const w = Math.max(...shrinkable);
    if (w === 0) break;
    out[shrinkable.lastIndexOf(w)]--;
  }
  return out;
}

function rowCost(row: readonly LayoutItem[], limits: (id: string) => Limits): number {
  if (row.length > 1 && sum(row.map((l) => limits(l.i).minW)) > GRID_COLS) return Infinity;
  const spare = GRID_COLS - sum(row.map((l) => l.w));
  const tallest = Math.max(...row.map((l) => l.h));
  return (spare >= 0 ? spare ** 2 : SHRINK_WEIGHT * spare ** 2) + HEIGHT_WEIGHT * sum(row.map((l) => tallest - l.h));
}

/** Cut the cards, in their order, into the cheapest rows; on a tie the earlier row takes more cards. */
function breakRows(items: readonly LayoutItem[], limits: (id: string) => Limits): LayoutItem[][] {
  const best: { cost: number; end: number }[] = [];
  best[items.length] = { cost: 0, end: items.length };
  for (let start = items.length - 1; start >= 0; start--) {
    best[start] = { cost: Infinity, end: start + 1 };
    for (let end = start + 1; end <= Math.min(items.length, start + GRID_COLS); end++) {
      const cost = rowCost(items.slice(start, end), limits) + best[end].cost;
      if (cost <= best[start].cost) best[start] = { cost, end };
    }
  }
  const rows: LayoutItem[][] = [];
  for (let at = 0; at < items.length; at = best[at].end) rows.push(items.slice(at, best[at].end));
  return rows;
}

/** Full rows for these cards: 12 columns each, one top and one height per row, in reading order. */
export function packRows(items: readonly LayoutItem[], registry: Registry): LayoutItem[] {
  const limits = limitsOf(registry);
  const out: LayoutItem[] = [];
  let y = 0;
  for (const row of breakRows(readingOrder(items), limits)) {
    const widths = fitWidths(row.map((l) => l.w), row.map((l) => limits(l.i)), GRID_COLS);
    const h = Math.max(...row.map((l) => l.h));
    let x = 0;
    row.forEach((l, k) => {
      out.push({ i: l.i, x, y, w: widths[k], h });
      x += widths[k];
    });
    y += h;
  }
  return out;
}

/** The cards to draw. `unavailable`: ids this host can't provide; they take no space, like hidden ones. */
export function visibleLayout(saved: SavedLayout, registry: Registry, unavailable?: ReadonlySet<string>): LayoutItem[] {
  const hidden = new Set(saved.hidden);
  return packRows(saved.layout.filter((l) => !hidden.has(l.i) && !unavailable?.has(l.i)), registry);
}

// ── changes ──────────────────────────────────────────────────────────

/** Put the shown cards in this order; cards that aren't shown keep their place among them. Sizes stay. */
export function withOrder(all: readonly LayoutItem[], shown: readonly string[]): LayoutItem[] {
  const byId = new Map(all.map((l) => [l.i, l]));
  const isShown = new Set(shown);
  let next = 0;
  return packInOrder(readingOrder(all).map((l) => (isShown.has(l.i) ? byId.get(shown[next++])! : l)));
}

/** Keyboard reordering: move a card one place earlier/later among the visible cards. */
export function moveInOrder(saved: SavedLayout, id: string, dir: -1 | 1): LayoutItem[] {
  const hidden = new Set(saved.hidden);
  const ids = readingOrder(saved.layout).map((l) => l.i).filter((i) => !hidden.has(i));
  const from = ids.indexOf(id);
  const to = from + dir;
  if (from < 0 || to < 0 || to >= ids.length) return saved.layout.slice();
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return withOrder(saved.layout, ids);
}

/** The order after dropping card `id` with its top left corner at column x, row y of the drawn layout. */
export function dropOrder(drawn: readonly LayoutItem[], id: string, x: number, y: number): string[] {
  const order = drawn.map((l) => l.i);
  const me = drawn.find((l) => l.i === id);
  if (!me) return order;
  const row = drawn.filter((l) => y >= l.y && y < l.y + l.h);
  const rest = order.filter((i) => i !== id);
  if (row.length === 0) return [...rest, id]; // below the last row
  const others = row.filter((l) => l.i !== id);
  if (others.length === 0) return order; // still in its own row, alone
  const last = others[others.length - 1];
  const block = me.w === GRID_COLS || others[0].w === GRID_COLS; // a full-width card: above or below the row, never inside it
  const before = block
    ? (y < last.y + last.h / 2 ? others[0] : undefined)
    : others.find((l) => x + me.w / 2 < l.x + l.w / 2);
  const at = before ? rest.indexOf(before.i) : rest.indexOf(last.i) + 1;
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/**
 * New preferred sizes after resizing card `id` to w × h. The other cards in its
 * row take up the difference, so the row stays full and the size sticks. A width
 * that leaves them too little room becomes the widest that fits, or the whole row,
 * whichever is nearer. A new height goes to the whole row.
 */
export function resizeInRow(all: readonly LayoutItem[], drawn: readonly LayoutItem[], id: string, w: number, h: number, registry: Registry): LayoutItem[] {
  const me = drawn.find((l) => l.i === id);
  if (!me) return all.slice();
  const others = drawn.filter((l) => l.y === me.y && l.i !== id);
  const limits = others.map((l) => limitsOf(registry)(l.i));
  const size = new Map(all.map((l) => [l.i, { w: l.w, h: l.h }]));
  if (w !== me.w) {
    const widest = GRID_COLS - sum(limits.map((m) => m.minW));
    const narrowest = GRID_COLS - sum(limits.map((m) => m.maxW));
    if (others.length === 0) {
      size.get(id)!.w = w;
    } else if (w - widest > GRID_COLS - w) {
      size.get(id)!.w = GRID_COLS;
    } else {
      const mine = Math.min(Math.max(w, narrowest), widest);
      size.get(id)!.w = mine;
      fitWidths(others.map((l) => l.w), limits, GRID_COLS - mine).forEach((ow, k) => { size.get(others[k].i)!.w = ow; });
    }
  }
  if (h !== me.h) {
    const row = [me, ...others].map((l) => ({ i: l.i, ...limitsOf(registry)(l.i) }));
    const rowH = Math.max(h, ...row.map((l) => l.minH));
    for (const l of row) size.get(l.i)!.h = Math.min(rowH, l.maxH);
  }
  return packInOrder(readingOrder(all).map((l) => ({ i: l.i, ...size.get(l.i)! })));
}
