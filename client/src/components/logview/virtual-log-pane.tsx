import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ChevronDown, ChevronUp, Search, WrapText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { LogLineHighlighter } from "./log-line";

const BOTTOM_THRESHOLD_PX = 48;
const ESTIMATE_LINE_HEIGHT_PX = 22;

export interface VirtualLogPaneProps {
  lines: string[];
  isFollowing?: boolean;
  onFollowPauseChange?: (paused: boolean) => void;
  testId?: string;
  headerNotice?: React.ReactNode;
  emptyContent?: React.ReactNode;
  className?: string;
}

export function VirtualLogPane({
  lines,
  isFollowing = false,
  onFollowPauseChange,
  testId = "virtual-log-viewport",
  headerNotice,
  emptyContent,
  className,
}: VirtualLogPaneProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [wrapLines, setWrapLines] = useState(true);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchPos, setActiveMatchPos] = useState(0);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [followPaused, setFollowPaused] = useState(false);

  const trimmedQuery = findQuery.trim();
  const matchIndices = useMemo(() => {
    if (!trimmedQuery) return [];
    const needle = trimmedQuery.toLowerCase();
    const out: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) out.push(i);
    }
    return out;
  }, [lines, trimmedQuery]);

  const clampedMatchPos = matchIndices.length > 0 ? activeMatchPos % matchIndices.length : 0;
  const activeLineIndex = matchIndices.length > 0 ? matchIndices[clampedMatchPos] : -1;

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATE_LINE_HEIGHT_PX,
    overscan: 15,
    initialRect: { width: 800, height: 600 },
  });

  // Reset follow pause when follow mode is explicitly toggled back on.
  const prevFollowing = useRef(isFollowing);
  useEffect(() => {
    if (isFollowing && !prevFollowing.current) {
      setFollowPaused(false);
      onFollowPauseChange?.(false);
      if (lines.length > 0) {
        virtualizer.scrollToIndex(lines.length - 1, { align: "end" });
      }
    }
    prevFollowing.current = isFollowing;
  }, [isFollowing, lines.length, onFollowPauseChange, virtualizer]);

  // Auto-scroll to latest line while following and not paused by user scroll-up.
  useEffect(() => {
    if (isFollowing && !followPaused && lines.length > 0) {
      virtualizer.scrollToIndex(lines.length - 1, { align: "end" });
    }
  }, [lines, isFollowing, followPaused, virtualizer]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isAway = distanceFromBottom > BOTTOM_THRESHOLD_PX;
    setAwayFromBottom(isAway);
    if (isFollowing) {
      if (isAway && !followPaused) {
        setFollowPaused(true);
        onFollowPauseChange?.(true);
      } else if (!isAway && followPaused) {
        setFollowPaused(false);
        onFollowPauseChange?.(false);
      }
    }
  }, [isFollowing, followPaused, onFollowPauseChange]);

  const jumpToLatest = useCallback(() => {
    if (lines.length === 0) return;
    setFollowPaused(false);
    setAwayFromBottom(false);
    onFollowPauseChange?.(false);
    virtualizer.scrollToIndex(lines.length - 1, { align: "end" });
  }, [lines.length, onFollowPauseChange, virtualizer]);

  const scrollToMatch = useCallback(
    (nextPos: number) => {
      if (matchIndices.length === 0) return;
      const normalized = ((nextPos % matchIndices.length) + matchIndices.length) % matchIndices.length;
      setActiveMatchPos(normalized);
      virtualizer.scrollToIndex(matchIndices[normalized], { align: "center" });
    },
    [matchIndices, virtualizer],
  );

  const handleFindChange = (value: string) => {
    setFindQuery(value);
    setActiveMatchPos(0);
    const needle = value.trim().toLowerCase();
    if (needle) {
      const firstIdx = lines.findIndex((l) => l.toLowerCase().includes(needle));
      if (firstIdx >= 0) {
        virtualizer.scrollToIndex(firstIdx, { align: "center" });
      }
    }
  };

  const virtualItems = virtualizer.getVirtualItems();
  const renderedItems =
    virtualItems.length > 0 || lines.length === 0
      ? virtualItems
      : lines.slice(0, Math.min(lines.length, 50)).map((_, index) => ({
          key: index,
          index,
          start: index * ESTIMATE_LINE_HEIGHT_PX,
        }));

  return (
    <div className={cn("flex flex-1 min-h-0 flex-col gap-2", className)}>
      {/* Find-in-view & wrap toolbar */}
      {lines.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="log-view-toolbar">
          <div className="relative flex-1 min-w-[12rem] max-w-sm">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-pi-text-muted" aria-hidden="true" />
            <Input
              aria-label="Find in loaded lines"
              placeholder="Find in lines (Enter / Shift+Enter)…"
              value={findQuery}
              onChange={(e) => handleFindChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matchIndices.length > 0) {
                  e.preventDefault();
                  scrollToMatch(e.shiftKey ? clampedMatchPos - 1 : clampedMatchPos + 1);
                }
              }}
              className="h-8 pl-7 pr-2 text-xs"
              data-testid="log-find-input"
            />
          </div>

          {trimmedQuery && (
            <div className="flex items-center gap-1" data-testid="log-find-controls">
              <span className="tabular-nums text-pi-text-muted px-1" data-testid="match-counter">
                {matchIndices.length > 0 ? `${clampedMatchPos + 1} / ${matchIndices.length}` : "0 / 0"}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 w-7 p-0"
                disabled={matchIndices.length === 0}
                onClick={() => scrollToMatch(clampedMatchPos - 1)}
                aria-label="Previous match"
                title="Previous match (Shift+Enter)"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 w-7 p-0"
                disabled={matchIndices.length === 0}
                onClick={() => scrollToMatch(clampedMatchPos + 1)}
                aria-label="Next match"
                title="Next match (Enter)"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          )}

          <div className="ml-auto flex items-center gap-2">
            <span className="tabular-nums text-pi-text-muted" data-testid="log-line-count">
              {lines.length.toLocaleString()} lines
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              aria-pressed={wrapLines}
              onClick={() => setWrapLines((w) => !w)}
              data-testid="toggle-wrap-lines"
            >
              <WrapText className="h-3.5 w-3.5" aria-hidden="true" />
              {wrapLines ? "Wrap: On" : "Wrap: Off"}
            </Button>
          </div>
        </div>
      )}

      {/* Virtualized terminal viewport */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          tabIndex={0}
          role="region"
          aria-label="Log output"
          data-testid={testId}
          className="bg-pi-terminal-bg text-pi-terminal-text rounded-lg p-3 max-h-[600px] lg:max-h-none flex-1 min-h-[14rem] overflow-auto font-mono text-sm custom-scrollbar focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
        >
          {headerNotice}
          {lines.length === 0 ? (
            emptyContent
          ) : (
            <span
              style={{
                display: "block",
                height: `${virtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {renderedItems.map((item) => {
                const line = lines[item.index] ?? "";
                const isActive = item.index === activeLineIndex;
                return (
                  <div
                    key={item.key}
                    data-index={item.index}
                    data-testid="log-line"
                    ref={wrapLines ? virtualizer.measureElement : undefined}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: wrapLines ? "100%" : "max-content",
                      minWidth: "100%",
                      transform: `translateY(${item.start}px)`,
                    }}
                    className={cn(
                      "leading-relaxed px-1 rounded-sm",
                      wrapLines ? "whitespace-pre-wrap break-all" : "whitespace-pre",
                      isActive && "bg-pi-accent/15",
                    )}
                  >
                    <LogLineHighlighter
                      line={line}
                      highlightQuery={trimmedQuery}
                      isActiveMatch={isActive}
                    />
                  </div>
                );
              })}
            </span>
          )}
        </div>

        {(awayFromBottom || followPaused) && lines.length > 0 && (
          <Button
            type="button"
            size="sm"
            onClick={jumpToLatest}
            data-testid="jump-to-latest"
            className="absolute bottom-3 right-4 shadow-md gap-1.5 rounded-full bg-pi-accent text-pi-on-accent hover:bg-pi-accent/90"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            {followPaused ? "Follow paused · Jump to latest" : "Jump to latest"}
          </Button>
        )}
      </div>
    </div>
  );
}
