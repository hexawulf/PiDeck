import { DownloadLogButton } from "@/components/logview/download-log-button";
import { LogSidebar } from "@/components/logview/log-sidebar";
import { FOLLOW_MS, useLocalLogs } from "@/components/logview/use-local-logs";
import { VirtualLogPane } from "@/components/logview/virtual-log-pane";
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


export default function LogViewer() {
  const { isPinned, pin, unpin } = useLogPins();
  const hubLabel = useHostSummary(LOCAL_HOST)?.label ?? LOCAL_HOST;
  const state = useLocalLogs();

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

  const headerNotice = (
    <>
      {error && (
        <div className="text-red-500 mb-3 flex items-center gap-2"> {/* theme-ok: terminal pane is dark in both themes */}
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}
      {readInfo.truncated && (logContent.length > 0 || readInfo.filter !== "") && (
        <p className="mb-2 text-xs text-pi-terminal-muted" data-testid="truncated">
          {readInfo.filter
            ? "Only the end of this file was searched. Raise the number of lines (up to 5,000) to search further back."
            : "Older lines are not shown. Raise the number of lines (up to 5,000) to see more."}
        </p>
      )}
    </>
  );

  const emptyContent = !selectedLog && !error ? (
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
        onSelectLog={(log) => void state.handleLogSelect(log)}
        onOpenPin={state.openPin}
      />

      <div className="flex-1 min-w-0">
        <Card className="bg-pi-card border-pi-border h-full flex flex-col overflow-hidden">
          <CardHeader className="flex-shrink-0 pb-3">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-lg truncate">
                  {selectedLog ? selectedLog.name : "Select a log to view"}
                </CardTitle>
                {selectedLog && (
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {readInfo.redacted > 0 && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-pi-warning-soft px-2 py-0.5 text-xs text-pi-text"
                        data-testid="redacted-count"
                        title="Values that look like secrets are replaced with [REDACTED]"
                      >
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" /> {readInfo.redacted} redacted
                      </span>
                    )}
                    <DownloadLogButton lines={logContent} host={hubLabel} source={selectedLog.id} />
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
                      onClick={state.handleFollowToggle}
                      disabled={isLoading}
                      aria-pressed={isFollowing}
                      title={isFollowing ? "Stop following" : `Follow: refresh every ${FOLLOW_MS / 1000} s`}
                    >
                      {isFollowing ? "Stop" : "Follow"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={state.handleRefresh}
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
                      if (e.key === "Enter") state.handleApplyFilters();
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
                  <Button onClick={state.handleApplyFilters}>
                    <Search className="h-4 w-4 mr-1" aria-hidden="true" />
                    Apply
                  </Button>
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="flex-1 min-h-0 flex flex-col">
            <VirtualLogPane
              lines={logContent}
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
