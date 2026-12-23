import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { clientFetch, isDemoInterceptorActive } from "@/lib/queryClient";
import { useHostLogs, type LogEntry } from "@/hooks/use-host-logs";
import { markLogMissing, markLogPresent } from "@/hooks/use-log-pins";
import type { Pin as LogPin } from "@/prefs/prefs";
import { useFollowLog, type Follow, type Followed } from "./use-follow-log";

/** About the lines on screen; `filter` is the one they were read with, not the text being typed. */
const NOT_READ = { redacted: 0, truncated: false, filter: "", note: null as string | null };
const notBlank = (line: string) => line.trim() !== "";

export function useLocalLogs() {
  const logsQuery = useHostLogs();
  const logs = useMemo(() => logsQuery.data ?? [], [logsQuery.data]);
  const search = useSearch();
  const [, navigate] = useLocation();
  const storagePrefix = isDemoInterceptorActive() ? "pideck.demo." : "";

  const [selectedLog, setSelectedLog] = useState<LogEntry | null>(null);
  const [logContent, setLogContent] = useState<string[]>([]);
  const [readInfo, setReadInfo] = useState(NOT_READ);
  const [follow, setFollow] = useState<Follow | null>(null);
  const isFollowing = follow !== null;
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState(() => {
    const params = new URLSearchParams(search);
    return params.get("log") ? (params.get("grep") ?? "") : "";
  });
  const [prevSearch, setPrevSearch] = useState(search);
  if (search !== prevSearch) {
    setPrevSearch(search);
    const params = new URLSearchParams(search);
    if (params.get("log")) {
      setSearchFilter(params.get("grep") ?? "");
    }
  }
  const [tailLines, setTailLines] = useState("1000");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    localStorage.getItem(`${storagePrefix}logViewer:sidebarCollapsed`) === "true",
  );

  const requestSeq = useRef(0);
  const selectedLogRef = useRef(selectedLog);
  useEffect(() => {
    selectedLogRef.current = selectedLog;
  }, [selectedLog]);

  useEffect(() => {
    localStorage.setItem(`${storagePrefix}logViewer:sidebarCollapsed`, String(sidebarCollapsed));
  }, [sidebarCollapsed, storagePrefix]);

  const entryFor = useCallback(
    (id: string): LogEntry =>
      logs.find((l) => l.id === id) ?? { id, name: id, label: id, path: "", size: 0, mtime: "", source: "home" },
    [logs],
  );

  const fetchLogContent = useCallback(
    async (logId: string, grep = searchFilter) => {
      const seq = ++requestSeq.current;
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ tail: tailLines });
        if (grep) params.append("grep", grep);
        const response = await clientFetch(`/api/hostlogs/${logId}?${params.toString()}`, {
          credentials: "include",
        });
        if (response.status === 404) markLogMissing(logId);
        else if (response.ok) markLogPresent(logId);
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
        const text = await response.text();
        if (seq !== requestSeq.current) return;
        setLogContent(text ? text.split("\n").filter(notBlank) : []);
        setReadInfo({
          redacted: Number(response.headers.get("X-PiDeck-Redacted")) || 0,
          truncated: response.headers.get("X-PiDeck-Truncated") === "1",
          filter: grep.trim(),
          note: null,
        });
        setError(null);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        console.error("Error fetching log:", err);
        setError(err instanceof Error ? err.message : "Failed to fetch log content");
      } finally {
        if (seq === requestSeq.current) setIsLoading(false);
      }
    },
    [searchFilter, tailLines],
  );

  const handleLogSelect = useCallback(
    async (log: LogEntry, grep = searchFilter) => {
      setFollow(null);
      setSelectedLog(log);
      setLogContent([]);
      setReadInfo(NOT_READ);
      setError(null);
      localStorage.setItem(`${storagePrefix}logViewer:lastId`, log.id);
      await fetchLogContent(log.id, grep);
    },
    [fetchLogContent, searchFilter, storagePrefix],
  );

  const openPin = useCallback(
    (p: LogPin) => {
      setSearchFilter(p.grep ?? "");
      void handleLogSelect(entryFor(p.logId), p.grep ?? "");
    },
    [entryFor, handleLogSelect],
  );

  useEffect(() => {
    if (!logs.length) return;
    let cancelled = false;
    const params = new URLSearchParams(search);
    const wanted = params.get("log");
    if (wanted) {
      const grep = params.get("grep") ?? "";
      const target = entryFor(wanted);
      void Promise.resolve().then(() => {
        if (cancelled) return;
        void handleLogSelect(target, grep);
        navigate("/logs", { replace: true });
      });
      return () => {
        cancelled = true;
      };
    }
    const lastId = localStorage.getItem(`${storagePrefix}logViewer:lastId`);
    const log = lastId ? logs.find((l) => l.id === lastId) : undefined;
    if (log && !selectedLogRef.current) {
      void Promise.resolve().then(() => {
        if (!cancelled) void handleLogSelect(log);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [logs, search, entryFor, handleLogSelect, navigate, storagePrefix]);

  const followFilter = follow?.grep ?? "";
  const onLines = useCallback((now: Followed) => {
    setLogContent(now.lines.filter(notBlank));
    setReadInfo({ redacted: now.redacted, truncated: now.truncated, filter: followFilter, note: now.note });
    setError(null);
  }, [followFilter]);
  const onStop = useCallback((message: string) => {
    setFollow(null);
    setError(message);
  }, []);
  useFollowLog(follow, onLines, onStop);

  const startFollowing = (log: LogEntry) => {
    requestSeq.current++; // an answer still on its way would replace the followed lines
    setIsLoading(false);
    setFollow({ id: log.id, grep: searchFilter.trim(), tail: Math.min(Math.max(Number.parseInt(tailLines, 10) || 1000, 1), 5000) });
  };
  const stopFollowing = () => setFollow(null);

  const handleFollowToggle = () => {
    if (isFollowing) stopFollowing();
    else if (selectedLog) startFollowing(selectedLog);
  };

  const handleRefresh = () => {
    if (selectedLog) {
      setLogContent([]);
      void fetchLogContent(selectedLog.id);
    }
  };

  const handleApplyFilters = () => {
    if (!selectedLog) return;
    setLogContent([]);
    if (isFollowing) startFollowing(selectedLog);
    else void fetchLogContent(selectedLog.id);
  };

  return {
    logs,
    dataUpdatedAt: logsQuery.dataUpdatedAt,
    isLoadingLogs: logsQuery.isPending,
    logsError: logsQuery.error?.message ?? null,
    selectedLog,
    logContent,
    readInfo,
    isFollowing,
    isLoading,
    error,
    searchFilter,
    setSearchFilter,
    tailLines,
    setTailLines,
    sidebarCollapsed,
    setSidebarCollapsed,
    handleLogSelect,
    openPin,
    handleFollowToggle,
    stopFollowing,
    handleRefresh,
    handleApplyFilters,
  };
}
