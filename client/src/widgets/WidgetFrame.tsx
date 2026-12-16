import { Component, createContext, useContext, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle, CloudOff, PlugZap, RotateCw } from "lucide-react";
import { Link } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useHost, useHostSummary } from "@/hosts/HostProvider";
import { formatLastSeen, hostProblemOf, type HostProblem } from "@/hosts/host-path";
import { describeError } from "./useWidgetQuery";
import { isUnavailable, type Unavailable } from "./schemas";
import { useElementVisible, WidgetVisibilityContext } from "./visibility";
import { useUnavailableWidgets } from "./unavailable-context";

const WidgetIdContext = createContext<string | null>(null);

/*
 * Every dashboard card is
 *   <WidgetFrame>  chrome: border, title, icon, optional actions
 *     <WidgetErrorBoundary>  a throwing body blanks only this card
 *       <XxxBox/>  body: data + <QueryState> for loading/error/empty
 * Bodies never draw their own border, rounding, shadow or max-width
 * (scripts/check-theme-tokens.sh enforces this under components/widgets/).
 */

type BoundaryProps = { id: string; onRetry: () => void; children: ReactNode };

class WidgetErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[widget:${this.props.id}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <ErrorNotice
        summary="Widget failed"
        details={this.state.error.message}
        onRetry={() => {
          this.setState({ error: null });
          this.props.onRetry();
        }}
      />
    );
  }
}

export function WidgetFrame({
  id,
  title,
  icon: Icon,
  actions,
  className,
  bodyClassName,
  children,
}: {
  id: string;
  title: string;
  icon?: LucideIcon | undefined;
  actions?: ReactNode | undefined;
  className?: string | undefined;
  bodyClassName?: string | undefined;
  children: ReactNode;
}) {
  // Bumping the key remounts the body, so Retry starts from a clean slate.
  const [generation, setGeneration] = useState(0);
  const titleId = `widget-${id}-title`;
  const frameRef = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const overflowing = useOverflow(body);
  const visible = useElementVisible(frameRef);
  return (
    <WidgetIdContext.Provider value={id}>
    <WidgetVisibilityContext.Provider value={visible}>
    <section
      ref={frameRef}
      aria-labelledby={titleId}
      data-widget={id}
      data-visible={visible ? "true" : "false"}
      className={cn(
        "pi-elevated flex min-w-0 flex-col rounded-[var(--radius)] border border-pi-border bg-pi-card text-pi-text",
        className,
      )}
    >
      <header className="flex min-h-10 items-center gap-2 px-[var(--pi-card-pad)] pb-2 pt-[calc(var(--pi-card-pad)*0.75)]">
        {Icon && <Icon className="h-4 w-4 shrink-0 text-pi-text-muted" aria-hidden />}
        <h2 id={titleId} className="truncate text-sm font-semibold">
          {title}
        </h2>
        {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
      </header>
      {/* The card's only scroll container; focusable while it overflows so
          keyboard users can scroll it (axe scrollable-region-focusable). */}
      <div
        ref={body}
        tabIndex={overflowing ? 0 : undefined}
        aria-labelledby={overflowing ? titleId : undefined}
        role={overflowing ? "group" : undefined}
        className={cn(
          "pi-widget-body min-h-0 flex-1 overflow-auto px-[var(--pi-card-pad)] pb-[var(--pi-card-pad)] text-[length:var(--pi-font-body)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-pi-accent",
          bodyClassName,
        )}
      >
        <WidgetErrorBoundary key={generation} id={id} onRetry={() => setGeneration((g) => g + 1)}>
          {children}
        </WidgetErrorBoundary>
      </div>
    </section>
    </WidgetVisibilityContext.Provider>
    </WidgetIdContext.Provider>
  );
}

/** True while the element's content is taller or wider than its box. */
function useOverflow(ref: React.RefObject<HTMLElement | null>): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    const content = new MutationObserver(check);
    content.observe(el, { childList: true, subtree: true });
    check();
    return () => {
      ro.disconnect();
      content.disconnect();
    };
  }, [ref]);
  return over;
}

export function ErrorNotice({
  summary,
  details,
  onRetry,
}: {
  summary: string;
  details?: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="space-y-2">
      <p className="flex items-center gap-2 text-pi-error">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        <span>{summary}</span>
      </p>
      {details && (
        <details className="text-xs text-pi-text-muted">
          <summary className="cursor-pointer select-none">details</summary>
          <p className="mt-1 break-words font-mono">{details}</p>
        </details>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 rounded-md border border-pi-border px-2 py-1 text-xs hover:bg-pi-card-hover"
        >
          <RotateCw className="h-3 w-3" aria-hidden /> Retry
        </button>
      )}
    </div>
  );
}

/**
 * Loading / error / empty / data for one query. Keeps showing the last good
 * data if a later poll fails.
 */
/** 4.0 loading state: sized like the widget body it replaces (a block plus
 *  two lines), so data arriving causes no layout shift. */
export function WidgetSkeleton() {
  return (
    <div role="status" className="space-y-2" aria-busy="true" aria-label="Loading" data-testid="widget-skeleton">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

export function QueryState<T>({
  query,
  isEmpty,
  emptyText = "No data available",
  emptyAction,
  children,
}: {
  query: Pick<UseQueryResult<T, Error>, "data" | "error" | "isPending" | "refetch">;
  isEmpty?: (data: Exclude<T, Unavailable>) => boolean;
  emptyText?: string;
  /** 4.0: an empty state names its next step (a link), it is not a dead end. */
  emptyAction?: { label: string; href: string };
  children: (data: Exclude<T, Unavailable>) => ReactNode;
}) {
  const host = useHost();
  const widgetId = useContext(WidgetIdContext);
  const unavailableCtx = useUnavailableWidgets();
  const dataIsUnavailable = query.data !== undefined && isUnavailable(query.data);
  useEffect(() => {
    if (!widgetId || !unavailableCtx) return;
    if (dataIsUnavailable) unavailableCtx.reportUnavailable(widgetId);
    else if (query.data !== undefined) unavailableCtx.reportAvailable(widgetId);
  }, [widgetId, unavailableCtx, dataIsUnavailable, query.data]);
  if (query.isPending) return <WidgetSkeleton />;
  // A remote host that can't be reached replaces even stale data: the numbers
  // would look live while they aren't.
  const problem = host.isLocal ? null : hostProblemOf(query.error);
  if (problem) return <HostProblemNotice problem={problem} />;
  if (query.data === undefined) {
    const { summary, details } = describeError(query.error);
    return <ErrorNotice summary={summary} details={details} onRetry={() => void query.refetch()} />;
  }
  if (isUnavailable(query.data)) return <UnavailableNotice info={query.data} />;
  const data = query.data as Exclude<T, Unavailable>;
  if (isEmpty?.(data)) {
    return (
      <div className="space-y-1.5" data-testid="widget-empty">
        <p className="text-pi-text-muted">{emptyText}</p>
        {emptyAction && (
          <Link href={emptyAction.href} className="inline-block rounded-sm text-sm font-medium text-pi-accent-text hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent">
            {emptyAction.label}
          </Link>
        )}
      </div>
    );
  }
  return <>{children(data)}</>;
}

/** A remote host the hub can't read: offline, bad token, a bad or a too slow answer. Calm, not a red error card. */
export function HostProblemNotice({ problem }: { problem: HostProblem }) {
  const host = useHost();
  const summary = useHostSummary(host.id);
  const label = summary?.label ?? host.id;
  const lastSeen = problem.lastSeen ?? summary?.lastSeen ?? null;
  const text =
    problem.kind === "offline"
      ? `${label} is offline (last seen ${formatLastSeen(lastSeen)})`
      : problem.kind === "auth"
        ? `Can't authenticate to ${label}, check its token.`
        : problem.kind === "timeout"
          ? `${label} didn't answer in time; trying again.`
          : `Bad response from ${label}`;
  return (
    <div role="status" className="flex items-start gap-2 text-pi-text-muted" data-host-problem={problem.kind}>
      <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="text-pi-text">{text}</p>
    </div>
  );
}

/** Calm "this host can't provide it" state — not an error, nothing to retry. */
export function UnavailableNotice({ info }: { info: Pick<Unavailable, "reason" | "message"> }) {
  return (
    <div className="flex items-start gap-2 text-pi-text-muted" data-unavailable={info.reason}>
      <PlugZap className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <p className="text-pi-text">Not available on this host</p>
        <p className="text-xs">{info.message}</p>
      </div>
    </div>
  );
}
