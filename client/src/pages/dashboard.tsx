import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { Check, LayoutGrid, RotateCcw, Rows3 } from "lucide-react";
import { HOST_ACTIONS_ID } from "@/components/host-header";
import { Button } from "@/components/ui/button";
import { MD_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { useHost } from "@/hosts/HostProvider";
import { moveInOrder, visibleLayout } from "@/prefs/layout-rows";
import type { LayoutItem } from "@/prefs/prefs";
import { useUiPrefs, useUiPrefsDispatch } from "@/prefs/UiPrefsProvider";
import { DashboardCard, type EditAction } from "@/widgets/DashboardCard";
import { GridSkeleton } from "@/widgets/GridSkeleton";
import { WIDGETS } from "@/widgets/registry";
import { UnavailableWidgetsProvider, useUnavailableWidgets } from "@/widgets/unavailable-context";

// react-grid-layout loads only with the dashboard at ≥md (see DashboardGrid.tsx).
const DashboardGrid = lazy(() => import("@/widgets/DashboardGrid"));
// Only rendered in edit mode (S8): keeps its chunk off the initial dashboard load.
const WidgetVisibilityList = lazy(() =>
  import("@/widgets/WidgetVisibilityList").then((m) => ({ default: m.WidgetVisibilityList })),
);
const DEFS = new Map(WIDGETS.map((d) => [d.id, d]));

const toolbarButton = "h-8 gap-1.5 border-pi-border bg-transparent px-3 text-pi-text hover:bg-pi-card-hover";

// The host header's action slot. It mounts with the shell, at the latest in the same
// commit; useSyncExternalStore looks again after the commit, before paint.
const noSubscription = () => () => {};
const actionSlot = () => document.getElementById(HOST_ACTIONS_ID);

/** < md: one column in reading order, natural heights, no handles (E4). */
function StackedDashboard({ layout }: { layout: LayoutItem[] }) {
  return (
    <div className="flex flex-col gap-[var(--pi-gap)]" data-testid="dashboard-stack">
      {layout.map((l, idx) => {
        const def = DEFS.get(l.i);
        return def ? (
          <DashboardCard
            key={l.i}
            def={def}
            editing={false}
            draggable={false}
            isFirst={idx === 0}
            isLast={idx === layout.length - 1}
            onEdit={() => {}}
            bodyClassName="max-h-96"
          />
        ) : null;
      })}
    </div>
  );
}

function DashboardInner() {
  const prefs = useUiPrefs();
  const dispatch = useUiPrefsDispatch();
  const isGrid = useMediaQuery(MD_QUERY);
  const unavailableCtx = useUnavailableWidgets();
  const [showUnavailable, setShowUnavailable] = useState(false);
  const slot = useSyncExternalStore(noSubscription, actionSlot);

  // Edit mode lives in UiPrefs (session-only) so the palette and the `e` shortcut can toggle it.
  const editing = prefs.editing;
  const setEditing = (next: boolean) => dispatch({ type: "setEditing", editing: next });
  const editToggle = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<{ id: string; action: EditAction } | null>(null);

  const { layout, hidden } = prefs;

  const autoHiddenIds = useMemo(() => {
    if (editing || showUnavailable || !unavailableCtx) return new Set<string>();
    return unavailableCtx.unavailableIds;
  }, [editing, showUnavailable, unavailableCtx]);

  // Hidden and unavailable cards leave before the rows are packed, so neither leaves a hole.
  const draw = useCallback(
    (saved: readonly LayoutItem[]) => visibleLayout({ layout: saved, hidden }, WIDGETS, autoHiddenIds),
    [hidden, autoHiddenIds],
  );
  const visible = useMemo(() => draw(layout), [draw, layout]);
  const autoHiddenCount = layout.filter((l) => autoHiddenIds.has(l.i) && !hidden.includes(l.i)).length;

  // Edit mode exists only with the grid; Esc or Done leaves it.
  useEffect(() => {
    if (!isGrid) dispatch({ type: "setEditing", editing: false });
  }, [isGrid, dispatch]);
  useEffect(() => () => dispatch({ type: "setEditing", editing: false }), [dispatch]); // leaving the tab ends Edit mode
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        dispatch({ type: "setEditing", editing: false });
        editToggle.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, dispatch]);

  useEffect(() => {
    const p = pendingFocus.current;
    if (!p) return;
    pendingFocus.current = null;
    const card = document.querySelector(`[data-widget="${p.id}"]`);
    const btn = card?.querySelector<HTMLButtonElement>(`[data-edit-action="${p.action}"]`);
    const fallback = card?.querySelector<HTMLButtonElement>(`[data-edit-action="${p.action === "up" ? "down" : "up"}"]`);
    (btn && !btn.disabled ? btn : fallback)?.focus();
  }, [visible]);

  const onEdit = (id: string, action: EditAction) => {
    if (action === "hide") {
      dispatch({ type: "hide", id });
      editToggle.current?.focus();
      return;
    }
    pendingFocus.current = { id, action };
    dispatch({ type: "setLayout", layout: moveInOrder(prefs, id, action === "up" ? -1 : 1) });
  };
  const onCommit = (next: LayoutItem[]) => dispatch({ type: "setLayout", layout: next });

  const hiddenCount = prefs.hidden.length;

  return (
    <div className="space-y-4">
      {isGrid && slot && createPortal(
        <div className="flex items-center justify-end gap-2" role="toolbar" aria-label="Dashboard layout">
          {editing && (
            <>
              <Button
                variant="outline"
                size="sm"
                className={toolbarButton}
                aria-pressed={prefs.density === "compact"}
                onClick={() => dispatch({ type: "setDensity", density: prefs.density === "compact" ? "comfortable" : "compact" })}
              >
                <Rows3 className="h-4 w-4" aria-hidden /> Compact
              </Button>
              <Button variant="outline" size="sm" className={toolbarButton} onClick={() => dispatch({ type: "resetLayout" })}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Reset layout
              </Button>
            </>
          )}
          <Button
            ref={editToggle}
            variant="outline"
            size="sm"
            className={toolbarButton}
            aria-pressed={editing}
            onClick={() => setEditing(!editing)}
          >
            {editing ? <Check className="h-4 w-4" aria-hidden /> : <LayoutGrid className="h-4 w-4" aria-hidden />}
            {editing ? "Done" : "Edit layout"}
          </Button>
        </div>,
        slot,
      )}

      {editing && (
        <section aria-labelledby="dash-widgets-title" className="rounded-lg border border-pi-border bg-pi-card p-4">
          <h2 id="dash-widgets-title" className="mb-2 text-sm font-semibold">
            Widgets{hiddenCount > 0 && <span className="font-normal text-pi-text-muted"> · {hiddenCount} hidden</span>}
          </h2>
          <p className="mb-3 text-xs text-pi-text-muted">
            Drag cards by their grip, resize from the bottom-right corner, or use the arrow buttons. Esc or Done to finish.
          </p>
          <Suspense fallback={null}>
            <WidgetVisibilityList idPrefix="dash-vis" />
          </Suspense>
        </section>
      )}

      {visible.length === 0 ? (
        <p className="rounded-lg border border-pi-border bg-pi-card p-6 text-center text-pi-text-muted">
          All widgets are hidden. {isGrid ? "Use Edit layout" : "Use Settings"} to show some.
        </p>
      ) : isGrid ? (
        <Suspense fallback={<GridSkeleton />}>
          <DashboardGrid saved={layout} layout={visible} draw={draw} editing={editing} density={prefs.density} onCommit={onCommit} onEdit={onEdit} />
        </Suspense>
      ) : (
        <StackedDashboard layout={visible} />
      )}

      {(autoHiddenCount > 0 || (showUnavailable && (unavailableCtx?.unavailableIds.size ?? 0) > 0)) && !editing && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pi-border bg-pi-card px-4 py-2.5 text-xs text-pi-text-muted"
          data-testid="unavailable-widgets-note"
        >
          <span>
            {showUnavailable
              ? `Showing ${unavailableCtx?.unavailableIds.size ?? 0} unavailable hardware widget(s) on this host.`
              : `${autoHiddenCount} ${autoHiddenCount === 1 ? "widget" : "widgets"} hidden on this host (not available).`}
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowUnavailable((s) => !s)}
              className="inline-flex min-h-6 items-center font-medium text-pi-accent-text hover:underline"
              data-testid="toggle-unavailable-widgets"
            >
              {showUnavailable ? "Hide unavailable" : "Show anyway"}
            </button>
            <Link href="/settings" className="font-medium text-pi-accent-text hover:underline">
              Settings
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const host = useHost();
  return (
    <UnavailableWidgetsProvider key={host.id}>
      <DashboardInner />
    </UnavailableWidgetsProvider>
  );
}
