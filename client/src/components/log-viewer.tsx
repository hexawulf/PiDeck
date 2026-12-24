import { DownloadLogButton } from "@/components/logview/download-log-button";
import { LogSidebar } from "@/components/logview/log-sidebar";
import { FOLLOW_MS } from "@/components/logview/use-follow-log";
import { useLocalLogs } from "@/components/logview/use-local-logs";
import { searchLines, searchSummary, useWholeSearch } from "@/components/logview/use-whole-search";
import { WholeLogActions } from "@/components/logview/whole-log-actions";
import { VirtualLogPane } from "@/components/logview/virtual-log-pane";
import { useMemo } from "react";
import { isLogFile } from "@/hooks/use-host-logs";
import { useHostSummary } from "@/hosts/HostProvider";
import { LOCAL_HOST } from "@/hosts/host-path";
import { useLogPins } from "@/hooks/use-log-pins";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertCircle,
  FileText,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";


function truncatedNotice(filtered: boolean, isFile: boolean): string {
  const most = isFile ? "5,000" : "2,000";
  if (!filtered) return `Older lines are not shown. Raise the number of lines (up to ${most}) to see more.`;
  return `Only the end of this log was searched. Raise the number of lines (up to ${most})${isFile ? ", or search all of it" : ""}.`;
}

export default function LogViewer() {
  const { isPinned, pin, unpin } = useLogPins();
  const hubLabel = useHostSummary(LOCAL_HOST)?.label ?? LOCAL_HOST;
  const state = useLocalLogs();
  const whole = useWholeSearch();
  const { result } = whole;
  const found = useMemo(() => (result ? searchLines(result) : null), [result]);

  if (state.isLoadingLogs) {
    return (
      <div className="flex flex-col lg:flex-row gap-4">
        <Skeleton className="h-[calc(100vh-17rem)] w-full lg:w-72" />
        <Skeleton className="h-[calc(100vh-17rem)] flex-1" />
      </div>
    );
  }

  if (state.logsError) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pi-error">{state.logsError}</p>
      </div>
    );
  }

  const { selectedLog, logContent, readInfo, isFollowing, isLoading, error } = state;

  /** Everything that shows the end of a log again leaves the search. */
  const backTo = <A extends unknown[]>(show: (...args: A) => void) => (...args: A) => {
    whole.clear();
    show(...args);
  };

  const wholeNotice = (result || whole.error) && (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-pi-terminal-muted" role="status" data-testid="whole-search">
      <span>{whole.error ? `Couldn't search the whole log: ${whole.error}` : result && searchSummary(result)}</span>
      <button type="button" className="rounded underline underline-offset-2 hover:text-pi-terminal-text" onClick={whole.clear}>
        {result ? "Back to the end of the log" : "Dismiss"}
      </button>
    </div>
  );

  const headerNotice = (
    <>
      {wholeNotice}
      {error && (
        <div className="text-red-500 mb-3 flex items-center gap-2"> {/* theme-ok: terminal pane is dark in both themes */}
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}
      {!found && readInfo.note && (
        <p className="mb-2 text-xs text-pi-terminal-text" role="status" data-testid="follow-note">{readInfo.note}</p>
      )}
      {!found && readInfo.truncated && (logContent.length > 0 || readInfo.filter !== "") && (
        <p className="mb-2 text-xs text-pi-terminal-muted" data-testid="truncated">
          {truncatedNotice(readInfo.filter !== "", !selectedLog || isLogFile(selectedLog))}
        </p>
      )}
    </>
  );

  const emptyContent = found ? null : !selectedLog && !error ? (
    <div className="text-pi-terminal-muted text-center py-20" data-testid="logs-empty">
      <FileText className="h-12 w-12 mx-auto mb-4 opacity-50" aria-hidden="true" />
      <p>Select a log from the list to view its contents</p>
      <p className="mt-1 text-xs">Next step: pick one on the left — or pin your favourite for one click.</p>
    </div>
  ) : isLoading ? (
    <div className="text-pi-terminal-muted text-center py-20">
      <RefreshCw className="h-8 w-8 mx-auto mb-4 animate-spin" aria-hidden="true" />
      Loading...
    </div>
  ) : !error ? (
    <div className="text-pi-terminal-muted text-center py-20">{readInfo.filter ? "No matches in the lines read" : "No log entries found"}</div>
  ) : null;

  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:h-[calc(100vh-17rem)]">
      <LogSidebar
        logs={state.logs}
        dataUpdatedAt={state.dataUpdatedAt}
        selectedLogId={selectedLog?.id}
        collapsed={state.sidebarCollapsed}
        onCollapsedChange={state.setSidebarCollapsed}
        onSelectLog={backTo((log) => void state.handleLogSelect(log))}
        onOpenPin={backTo(state.openPin)}
      />

      <div className="flex-1 min-w-0">
        <Card className="bg-pi-card border-pi-border h-full flex flex-col overflow-hidden">
          <CardHeader className="flex-shrink-0 pb-3">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="min-w-0 text-lg truncate">
                  {selectedLog ? selectedLog.name : "Select a log to view"}
                </CardTitle>
                {selectedLog && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!found && readInfo.redacted > 0 && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-pi-warning-soft px-2 py-0.5 text-xs text-pi-text"
                        data-testid="redacted-count"
                        title="Values that look like secrets are replaced with [REDACTED]"
                      >
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" /> {readInfo.redacted} redacted
                      </span>
                    )}
                    <DownloadLogButton lines={found ?? logContent} host={hubLabel} source={selectedLog.id} />
                    {(() => {
                      const grep = state.searchFilter.trim() || undefined;
                      const pinned = isPinned(selectedLog.id, grep);
                      const what = grep ? "log with this filter" : "log";
                      return (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-pressed={pinned}
                          aria-label={pinned ? `Unpin ${what}` : `Pin ${what}`}
                          title={pinned ? `Unpin ${what}` : `Pin ${what}`}
                          onClick={() =>
                            pinned
                              ? unpin({ logId: selectedLog.id, grep })
                              : pin({ logId: selectedLog.id, label: selectedLog.label || selectedLog.name, grep })
                          }
                        >
                          {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                        </Button>
                      );
                    })()}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={backTo(state.handleFollowToggle)}
                      disabled={isLoading || selectedLog.gz}
                      aria-pressed={isFollowing}
                      title={selectedLog.gz ? "A packed log doesn't change any more" : isFollowing ? "Stop following" : `Follow: new lines every ${FOLLOW_MS / 1000} s`}
                    >
                      {isFollowing ? "Stop" : "Follow"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={backTo(state.handleRefresh)}
                      disabled={isLoading || isFollowing}
                      aria-label="Refresh log"
                    >
                      <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
                    </Button>
                  </div>
                )}
              </div>

              {selectedLog && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    placeholder="Filter (grep)..."
                    aria-label="Filter log lines"
                    value={state.searchFilter}
                    onChange={(e) => state.setSearchFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") backTo(state.handleApplyFilters)();
                    }}
                    className="flex-1"
                  />
                  <Input
                    type="number"
                    placeholder="Lines"
                    aria-label="Tail lines"
                    value={state.tailLines}
                    onChange={(e) => state.setTailLines(e.target.value)}
                    className="w-24"
                    min="10"
                    max="5000"
                  />
                  <div className="flex gap-2">
                    <Button onClick={backTo(state.handleApplyFilters)}>
                      <Search className="h-4 w-4 mr-1" aria-hidden="true" />
                      Apply
                    </Button>
                    {isLogFile(selectedLog) && <WholeLogActions
                      log={selectedLog}
                      query={state.searchFilter}
                      searching={whole.running}
                      onSearch={() => {
                        state.stopFollowing();
                        void whole.run(selectedLog.id, state.searchFilter.trim());
                      }}
                    />}
                  </div>
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex-1 min-h-0 flex flex-col">
            <VirtualLogPane
              lines={found ?? logContent}
              isFollowing={isFollowing}
              headerNotice={headerNotice}
              emptyContent={emptyContent}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
