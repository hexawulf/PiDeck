import { useMemo, useState } from "react";
import { isLogFile, type LogEntry } from "@/hooks/use-host-logs";
import type { Pin as LogPin } from "@/prefs/prefs";
import { LogListItem } from "@/components/logview/log-list-item";
import { PinnedLogs } from "@/components/logview/pinned-logs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Globe,
  HardDrive,
  ScrollText,
  Search,
  Terminal,
} from "lucide-react";

type DateFilter = "all" | "24h" | "7d" | "30d";

const CATEGORY_META: Record<string, { label: string; Icon: React.ElementType; accent: string }> = {
  nginx: { label: "Nginx", Icon: Globe, accent: "border-cyan-500" },
  pm2: { label: "PM2", Icon: Terminal, accent: "border-violet-500" },
  project: { label: "Project", Icon: FolderOpen, accent: "border-amber-500" },
  home: { label: "Home", Icon: HardDrive, accent: "border-emerald-500" },
  journal: { label: "Journal", Icon: ScrollText, accent: "border-rose-500" },
  docker: { label: "Docker", Icon: Box, accent: "border-sky-500" },
};
const CATEGORY_ORDER = ["nginx", "pm2", "project", "home", "journal", "docker"];

export function LogSidebar({
  logs,
  dataUpdatedAt,
  selectedLogId,
  collapsed,
  onCollapsedChange,
  onSelectLog,
  onOpenPin,
}: {
  logs: LogEntry[];
  dataUpdatedAt: number;
  selectedLogId?: string | undefined;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onSelectLog: (log: LogEntry) => void;
  onOpenPin: (pin: LogPin) => void;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"name" | "modified">("modified");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [mountTime] = useState(() => Date.now());
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set(CATEGORY_ORDER));

  const filterNow = dataUpdatedAt || mountTime;
  const groupedLogs = useMemo(() => {
    let data = logs || [];

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      data = data.filter(
        (l) => l.name.toLowerCase().includes(q) || (l.label || "").toLowerCase().includes(q),
      );
    }

    if (dateFilter !== "all") {
      const cutoffs: Record<string, number> = {
        "24h": 24 * 3600000,
        "7d": 7 * 24 * 3600000,
        "30d": 30 * 24 * 3600000,
      };
      const cutoff = filterNow - cutoffs[dateFilter];
      data = data.filter((l) => !isLogFile(l) || new Date(l.mtime).getTime() >= cutoff);
    }

    const groups: Record<string, LogEntry[]> = {};
    for (const log of data) {
      const cat = log.source || "home";
      (groups[cat] ??= []).push(log);
    }
    for (const cat of Object.keys(groups)) {
      groups[cat].sort((a, b) =>
        sortBy === "name"
          ? a.name.localeCompare(b.name)
          : (Date.parse(b.mtime) || 0) - (Date.parse(a.mtime) || 0),
      );
    }
    return groups;
  }, [logs, searchQuery, dateFilter, sortBy, filterNow]);

  const totalFiltered = useMemo(
    () => Object.values(groupedLogs).reduce((s, a) => s + a.length, 0),
    [groupedLogs],
  );

  const toggleCategory = (cat: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  return (
    <div
      className={`flex flex-col flex-shrink-0 transition-all duration-200 max-h-[50vh] lg:max-h-none ${
        collapsed ? "lg:w-12 w-full" : "lg:w-72 w-full"
      }`}
    >
      <Card className="bg-pi-card border-pi-border h-full min-h-0 overflow-hidden flex flex-col">
        {collapsed ? (
          <div className="hidden lg:flex flex-col items-center py-3 gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onCollapsedChange(false)}
              aria-label="Expand log sidebar"
              className="p-1.5 h-7 w-7"
            >
              <ChevronRight className="h-4 w-4 text-pi-text-muted" />
            </Button>
            <div className="w-6 border-t border-pi-border" />
            {CATEGORY_ORDER.map((key) => {
              const count = groupedLogs[key]?.length || 0;
              if (!count) return null;
              const { Icon } = CATEGORY_META[key];
              return (
                <div key={key} className="relative" title={`${CATEGORY_META[key].label} (${count})`}>
                  <Icon className="h-4 w-4 text-pi-text-muted" />
                  <span className="absolute -top-1.5 -right-2 text-[9px] bg-pi-accent text-pi-on-accent rounded-full min-w-[14px] h-[14px] flex items-center justify-center px-0.5 leading-none">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <CardHeader className="pb-2 pt-3 px-3 flex-shrink-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-pi-accent-text" />
                  <CardTitle className="text-sm font-semibold">
                    Logs
                    <span className="ml-1.5 text-[10px] font-normal text-pi-text-muted">
                      ({totalFiltered}/{logs.length})
                    </span>
                  </CardTitle>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onCollapsedChange(true)}
                  aria-label="Collapse log sidebar"
                  className="hidden lg:inline-flex p-1 h-7 w-7"
                >
                  <ChevronLeft className="h-4 w-4 text-pi-text-muted" />
                </Button>
              </div>
            </CardHeader>

            <PinnedLogs activeId={selectedLogId} onOpen={onOpenPin} />

            <div className="px-3 pb-2 space-y-2 flex-shrink-0 border-b border-pi-border">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-pi-text-muted pointer-events-none" />
                <Input
                  placeholder="Search logs..."
                  aria-label="Search logs"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 text-xs pl-7 bg-pi-card-hover border-pi-border"
                />
              </div>
              <div className="flex gap-2">
                <select
                  aria-label="Sort logs"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as "name" | "modified")}
                  className="flex-1 h-7 px-2 text-xs rounded-md bg-pi-card-hover border border-pi-border text-pi-text [color-scheme:dark]"
                >
                  <option value="modified">Newest first</option>
                  <option value="name">A → Z</option>
                </select>
                <select
                  aria-label="Filter logs by date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as DateFilter)}
                  className="flex-1 h-7 px-2 text-xs rounded-md bg-pi-card-hover border border-pi-border text-pi-text [color-scheme:dark]"
                >
                  <option value="all">All time</option>
                  <option value="24h">Last 24 h</option>
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                </select>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1 custom-scrollbar">
              {totalFiltered === 0 ? (
                <p className="text-xs text-pi-text-muted py-6 text-center">No logs match filters</p>
              ) : (
                CATEGORY_ORDER.map((catKey) => {
                  const catLogs = groupedLogs[catKey];
                  if (!catLogs?.length) return null;
                  const { label, Icon, accent } = CATEGORY_META[catKey];
                  const expanded = expandedCategories.has(catKey);
                  return (
                    <div key={catKey} className={`border-l-2 ${accent} rounded-r-md`}>
                      <button
                        type="button"
                        onClick={() => toggleCategory(catKey)}
                        className="flex items-center justify-between w-full px-2.5 py-2 group rounded-r-md transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 text-pi-text-muted group-hover:text-pi-text transition-colors" />
                          <span className="text-[11px] font-semibold text-pi-text-muted uppercase tracking-wider group-hover:text-pi-text transition-colors">
                            {label}
                          </span>
                          <span className="text-[10px] bg-pi-card-hover text-pi-text rounded-full px-1.5 py-0.5 leading-none tabular-nums">
                            {catLogs.length}
                          </span>
                        </div>
                        <ChevronDown
                          className={`h-3.5 w-3.5 text-pi-text-muted transition-transform duration-150 ${
                            expanded ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                      {expanded && (
                        <div className="space-y-0.5 pb-1.5 pl-1">
                          {catLogs.map((log) => (
                            <LogListItem
                              key={log.id}
                              log={log}
                              selected={selectedLogId === log.id}
                              onClick={() => onSelectLog(log)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {collapsed && (
          <div className="lg:hidden">
            <CardContent className="px-3 pb-3 pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onCollapsedChange(false)}
                className="w-full text-xs"
              >
                <ChevronRight className="h-3.5 w-3.5 mr-1" />
                Show log list
              </Button>
            </CardContent>
          </div>
        )}
      </Card>
    </div>
  );
}
