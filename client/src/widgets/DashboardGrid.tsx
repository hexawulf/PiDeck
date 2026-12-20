/*
 * Dashboard layout (E4). This module is lazy-loaded by pages/dashboard.tsx,
 * so react-grid-layout and its CSS stay out of the main chunk (E23).
 * ────────────────────────────────────────────────────────────────────
 *                        prefs.layout + prefs.hidden
 *                                  │ visibleLayout() (prefs/layout-rows.ts): drop
 *                                  │ hidden + unavailable, then full 12-column rows
 *               ┌──────────────────┴──────────────────┐
 *        viewport ≥ md (768px)                 viewport < md
 *   <DashboardGrid> (this file)            <StackedDashboard> (dashboard.tsx)
 *     useContainerWidth → skeleton          one CSS column in reading order,
 *     until the width is measured, then     natural card heights; no grid,
 *     GridLayout: 12 cols, one layout       no drag/resize handles, no Edit
 *     locked unless Edit mode:
 *       drag by .pi-drag-handle, resize ↘
 *       onDragStop / onResizeStop → setLayout (never onLayoutChange, E21)
 *
 * react-grid-layout only compacts upwards, which leaves holes to the side, so
 * the grid brings its own compactor: while a card is dragged or resized it
 * shows the packed rows the drop would give.
 */
import { useMemo, useRef, type RefObject } from "react";
import GridLayout, { useContainerWidth, type Compactor, type Layout, type LayoutItem as RglItem } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import type { Density, LayoutItem } from "@/prefs/prefs";
import { GRID_COLS } from "@/prefs/prefs";
import { dropOrder, resizeInRow, withOrder } from "@/prefs/layout-rows";
import { DashboardCard, type EditAction } from "./DashboardCard";
import { GridSkeleton } from "./GridSkeleton";
import { WIDGETS } from "./registry";

/** JS twin of the density tokens in index.css (RGL needs numbers, not CSS vars). */
const GRID_METRICS: Record<Density, { rowHeight: number; margin: number }> = {
  comfortable: { rowHeight: 30, margin: 16 },
  compact: { rowHeight: 26, margin: 8 },
};

const DEFS = new Map(WIDGETS.map((d) => [d.id, d]));

/** A drag or resize in progress: the card as last drawn, and what would be saved now (null: no change yet). */
type Gesture = { kind: "drag" | "resize"; drawn: LayoutItem; saved: LayoutItem[] | null };

/** Drawn cards plus each widget's size limits; those live in the registry, not in prefs. */
const toRgl = (layout: readonly LayoutItem[]): Layout =>
  layout.map((l): RglItem => {
    const d = DEFS.get(l.i);
    return {
      ...l,
      minW: d?.minSize?.w ?? 1,
      minH: d?.minSize?.h ?? 1,
      // A stretched card may be past its maximum; RGL would cut it back as soon as it is touched.
      maxW: Math.max(d?.maxSize?.w ?? GRID_COLS, l.w),
      maxH: Math.max(d?.maxSize?.h ?? Infinity, l.h),
    };
  });

export default function DashboardGrid({
  saved,
  layout,
  draw,
  editing,
  density,
  onCommit,
  onEdit,
}: {
  /** The saved layout, hidden cards included. */
  saved: LayoutItem[];
  /** draw(saved): the visible cards in full rows, in reading order. */
  layout: LayoutItem[];
  draw: (saved: readonly LayoutItem[]) => LayoutItem[];
  editing: boolean;
  density: Density;
  onCommit: (saved: LayoutItem[]) => void;
  onEdit: (id: string, action: EditAction) => void;
}) {
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  const { rowHeight, margin } = GRID_METRICS[density];
  const gesture = useRef<Gesture | null>(null);

  const rglLayout = useMemo(() => toRgl(layout), [layout]);

  // RGL calls compact() on every step of a drag or resize, with only that card
  // changed. Each step starts from `layout` (the rows before the gesture), so
  // the result depends on the pointer alone and can't flicker between two rows.
  const compactor = useMemo<Compactor>(
    () => ({
      type: null,
      allowOverlap: true, // don't push neighbours aside first
      compact(next) {
        const g = gesture.current;
        const item = g && next.find((l) => l.i === g.drawn.i);
        if (!item) return next;
        const { x, y, w, h } = g.drawn;
        if (item.x === x && item.y === y && item.w === w && item.h === h) return next; // where it is drawn already
        g.saved =
          g.kind === "drag"
            ? withOrder(saved, dropOrder(layout, item.i, item.x, item.y))
            : resizeInRow(saved, layout, item.i, item.w, item.h, WIDGETS);
        const preview = draw(g.saved);
        g.drawn = preview.find((l) => l.i === item.i)!;
        return toRgl(preview);
      },
    }),
    [saved, layout, draw],
  );

  const start = (kind: Gesture["kind"], item: RglItem | null) => {
    gesture.current = item && { kind, drawn: item, saved: null };
  };
  const stop = () => {
    const next = gesture.current?.saved;
    gesture.current = null;
    if (next) onCommit(next);
  };

  return (
    // RGL types the ref for React 19 (RefObject<T | null>); same object at runtime.
    <div ref={containerRef as RefObject<HTMLDivElement>} className="pi-grid" data-testid="dashboard-grid">
      {!mounted ? (
        <GridSkeleton />
      ) : (
        <GridLayout
          width={width}
          layout={rglLayout}
          gridConfig={{ cols: GRID_COLS, rowHeight, margin: [margin, margin], containerPadding: [0, 0] }}
          dragConfig={{ enabled: editing, handle: ".pi-drag-handle", cancel: ".pi-no-drag" }}
          // Disabled items still render hidden handles; render none outside Edit mode.
          resizeConfig={{ enabled: editing, handles: editing ? ["se"] : [] }}
          compactor={compactor}
          onDragStart={(_, item) => start("drag", item)}
          onDragStop={stop}
          onResizeStart={(_, item) => start("resize", item)}
          onResizeStop={stop}
        >
          {layout.map((l, idx) => {
            const def = DEFS.get(l.i);
            if (!def) return null;
            return (
              <div key={l.i} data-grid-item={l.i}>
                <DashboardCard
                  def={def}
                  editing={editing}
                  draggable
                  isFirst={idx === 0}
                  isLast={idx === layout.length - 1}
                  onEdit={onEdit}
                  className="h-full"
                />
              </div>
            );
          })}
        </GridLayout>
      )}
    </div>
  );
}
