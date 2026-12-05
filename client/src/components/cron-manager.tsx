import { useMemo, useState } from "react";
import { useCron, useRunCronJob } from "@/hooks/use-cron";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  Clock,
  Play,
  FileText,
  RefreshCw,
  Search,
} from "lucide-react";

type CadenceBucket = "frequent" | "hourly" | "daily" | "weekly" | "other";

const CADENCE_META: Array<{ id: CadenceBucket; label: string }> = [
  { id: "frequent", label: "Sub-hourly / Frequent" },
  { id: "hourly", label: "Hourly" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "other", label: "Monthly & Special" },
];

export function classifyCronCadence(schedule: string): CadenceBucket {
  const s = schedule.trim();
  if (s.startsWith("@hourly")) return "hourly";
  if (s.startsWith("@daily") || s.startsWith("@midnight")) return "daily";
  if (s.startsWith("@weekly")) return "weekly";
  if (s.startsWith("@")) return "other";
  const parts = s.split(/\s+/);
  if (parts.length !== 5) return "other";
  const [min, hour, dom, mon, dow] = parts;
  if (dom === "*" && mon === "*" && dow === "*") {
    if (hour === "*" && (min === "*" || min.includes("/") || min.includes(",") || min.includes("-"))) return "frequent";
    if (hour === "*" || hour.startsWith("*/")) return "hourly";
    return "daily";
  }
  if (dom === "*" && mon === "*" && dow !== "*") return "weekly";
  return "other";
}

export default function CronManager() {
  const cronJobs = useCron();
  const runCron = useRunCronJob();
  const runCronJob = runCron.mutateAsync;
  const isCronJobPending = runCron.isPending;
  const { toast } = useToast();

  const [runTarget, setRunTarget] = useState<{ command: string; description: string } | null>(null);
  const [filter, setFilter] = useState("");
  const [cadenceFilter, setCadenceFilter] = useState<CadenceBucket | "all">("all");

  const serverMessage = (error: unknown): string | null => {
    const text = error instanceof Error ? error.message : "";
    try {
      const body = JSON.parse(text.replace(/^\d{3}:\s*/, ""));
      return typeof body?.message === "string" ? `${body.message}${body.log ? ` — output in ${body.log} (Logs tab)` : ""}` : null;
    } catch {
      return null;
    }
  };

  const confirmRun = async () => {
    if (!runTarget) return;
    const { command, description } = runTarget;
    try {
      const res = await runCronJob(command);
      const body = (await res.json().catch(() => ({}))) as { state?: string; log?: string | null };
      if (res.status === 202 || body.state === "running") {
        toast({
          title: "Still running",
          description: `"${description}" was started and is still running. Output: ${body.log ?? "its own log"} (Logs tab).`,
        });
      } else {
        toast({
          title: "Success",
          description: `Cron job "${description}" executed successfully`,
        });
      }
    } catch (error) {
      toast({
        title: "Error",
        description: serverMessage(error) ?? `Failed to execute cron job: ${description}`,
        variant: "destructive",
      });
    } finally {
      setRunTarget(null);
    }
  };

  const formatSchedule = (schedule: string): string => {
    const parts = schedule.split(" ");
    if (parts.length !== 5) return schedule;

    if (schedule === "0 0 * * *") return "Daily, midnight";
    if (schedule === "0 2 * * 0") return "Weekly, Sundays 2AM";
    if (schedule === "*/15 * * * *") return "Every 15 minutes";
    if (schedule === "0 */6 * * *") return "Every 6 hours";
    if (schedule === "0 0 1 * *") return "Monthly, 1st at midnight";

    return schedule;
  };

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case "success":
        return "status-online";
      case "warning":
        return "status-restart";
      case "error":
        return "status-offline";
      default:
        return "pi-text-muted";
    }
  };

  const allJobs = useMemo(() => cronJobs.data ?? [], [cronJobs.data]);

  const { counts, groups, totalShown } = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const textMatched = needle
      ? allJobs.filter(
          (j) =>
            j.schedule.toLowerCase().includes(needle) ||
            j.command.toLowerCase().includes(needle) ||
            (j.description ?? "").toLowerCase().includes(needle),
        )
      : allJobs;

    const bucketCounts: Record<CadenceBucket, number> = {
      frequent: 0,
      hourly: 0,
      daily: 0,
      weekly: 0,
      other: 0,
    };
    const grouped: Record<CadenceBucket, typeof allJobs> = {
      frequent: [],
      hourly: [],
      daily: [],
      weekly: [],
      other: [],
    };
    for (const job of textMatched) {
      const b = classifyCronCadence(job.schedule);
      bucketCounts[b]++;
      if (cadenceFilter === "all" || cadenceFilter === b) {
        grouped[b].push(job);
      }
    }
    const visibleGroups = CADENCE_META.filter((m) => grouped[m.id].length > 0).map((m) => ({
      ...m,
      jobs: grouped[m.id],
    }));
    const shown = visibleGroups.reduce((sum, g) => sum + g.jobs.length, 0);
    return { counts: bucketCounts, groups: visibleGroups, totalShown: shown };
  }, [allJobs, filter, cadenceFilter]);

  if (cronJobs.isLoading) {
    return (
      <Card className="bg-pi-card border-pi-border">
        <CardContent className="p-6">
          <Skeleton className="h-64 w-full" />
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <ConfirmDialog
        open={runTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRunTarget(null);
        }}
        title="Run this job now?"
        description={
          <>
            Runs the command once, as cron would, on this host:
            <code className="mt-2 block max-h-32 overflow-auto break-all rounded bg-pi-darker px-2 py-1 font-mono text-xs text-pi-text">
              {runTarget?.command}
            </code>
          </>
        }
        confirmLabel="Run now"
        pendingLabel="Running…"
        pending={isCronJobPending}
        onConfirm={() => void confirmRun()}
      />
      <Card className="bg-pi-card border-pi-border">
        <CardContent className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold pi-text flex items-center space-x-2">
              <Clock className="w-5 h-5" aria-hidden="true" />
              <span>Scheduled Tasks</span>
              <span className="text-xs font-normal text-pi-text-muted tabular-nums">
                ({totalShown}/{allJobs.length})
              </span>
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[14rem]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-pi-text-muted" aria-hidden="true" />
                <Input
                  aria-label="Filter cron jobs"
                  placeholder="Filter schedule or command…"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  className="h-8 pl-8 text-xs"
                  data-testid="cron-filter"
                />
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => cronJobs.refetch()}
                className="bg-pi-darker hover:bg-pi-card-hover border-pi-border"
                disabled={cronJobs.isLoading}
              >
                <RefreshCw className={`w-4 h-4 mr-1.5 ${cronJobs.isLoading ? "animate-spin" : ""}`} aria-hidden="true" />
                Refresh
              </Button>
            </div>
          </div>

          {allJobs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by cadence" data-testid="cron-cadence-bar">
              <button
                type="button"
                aria-pressed={cadenceFilter === "all"}
                onClick={() => setCadenceFilter("all")}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${
                  cadenceFilter === "all"
                    ? "border-pi-accent bg-pi-accent text-pi-on-accent"
                    : "border-pi-border bg-pi-darker text-pi-text hover:bg-pi-card-hover"
                }`}
              >
                All ({Object.values(counts).reduce((a, b) => a + b, 0)})
              </button>
              {CADENCE_META.map((m) =>
                counts[m.id] > 0 ? (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={cadenceFilter === m.id}
                    onClick={() => setCadenceFilter(m.id)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs ${
                      cadenceFilter === m.id
                        ? "border-pi-accent bg-pi-accent text-pi-on-accent"
                        : "border-pi-border bg-pi-darker text-pi-text hover:bg-pi-card-hover"
                    }`}
                  >
                    {m.label} ({counts[m.id]})
                  </button>
                ) : null,
              )}
            </div>
          )}

          {cronJobs.error ? (
            <p className="pi-error text-center py-4">Failed to load cron jobs</p>
          ) : !allJobs.length ? (
            <p className="pi-text-muted text-center py-4">No cron jobs found</p>
          ) : groups.length === 0 ? (
            <p className="pi-text-muted text-center py-6">No scheduled tasks match "{filter}".</p>
          ) : (
            <div className="space-y-6">
              {groups.map((group) => (
                <section key={group.id} aria-labelledby={`cron-group-${group.id}`} data-testid={`cron-group-${group.id}`}>
                  <div className="mb-2 flex items-center gap-2">
                    <h4 id={`cron-group-${group.id}`} className="text-xs font-semibold uppercase tracking-wider text-pi-text-muted">
                      {group.label}
                    </h4>
                    <span className="rounded-full bg-pi-darker px-2 py-0.5 text-[11px] text-pi-text-muted tabular-nums">
                      {group.jobs.length}
                    </span>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-pi-border">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b border-pi-border bg-pi-darker/60">
                          <th className="text-left py-2.5 px-4 pi-text-muted font-medium text-xs">Schedule</th>
                          <th className="text-left py-2.5 px-4 pi-text-muted font-medium text-xs">Command</th>
                          <th className="text-left py-2.5 px-4 pi-text-muted font-medium text-xs">Status</th>
                          <th className="text-right py-2.5 px-4 pi-text-muted font-medium text-xs">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.jobs.map((job, index) => (
                          <tr key={`${group.id}-${index}`} className="border-b last:border-b-0 border-pi-border hover:bg-pi-darker transition-colors">
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className="font-mono text-sm pi-text">{job.schedule}</span>
                              <div className="text-xs pi-text-muted">{formatSchedule(job.schedule)}</div>
                            </td>
                            <td className="py-3 px-4">
                              <span className="font-mono text-sm pi-text break-all">{job.command}</span>
                              {job.description && <div className="text-xs pi-text-muted">{job.description}</div>}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className={`px-2 py-1 rounded text-xs font-medium ${getStatusColor(job.status)}`}>
                                {job.status}
                              </span>
                              {job.lastRun && (
                                <div className="text-xs pi-text-muted mt-1">{job.lastRun}</div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end space-x-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setRunTarget({ command: job.command, description: job.description })}
                                  aria-label={`Run now: ${job.command.slice(0, 80)}`}
                                  disabled={isCronJobPending}
                                  className="p-2 h-auto bg-transparent hover:bg-pi-card-hover border-pi-border"
                                  title="Run job manually"
                                >
                                  <Play className="w-4 h-4 text-pi-success" />
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled
                                  className="p-2 h-auto bg-transparent hover:bg-pi-card-hover border-pi-border"
                                  title="View job log"
                                >
                                  <FileText className="w-4 h-4 pi-text-muted" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
