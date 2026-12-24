import { FileDown, FileSearch, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { saveLines } from "@/components/logview/download";
import type { LogEntry } from "@/hooks/use-host-logs";
import { toast } from "@/hooks/use-toast";
import { clientFetch, isDemoInterceptorActive } from "@/lib/queryClient";

/** Search and download of the whole log, not only of the lines loaded. */
export function WholeLogActions({ log, query, searching, onSearch }: { log: LogEntry; query: string; searching: boolean; onSearch: () => void }) {
  const url = `/api/hostlogs/${log.id}/download`;
  const nothing = !query.trim();
  // The browser saves the file itself while it arrives: a large log never sits in this tab's memory.
  // The demo has no server to ask, so it answers from the page.
  // No link there: opened in a new tab it would ask the real hub.
  const demoDownload = async () => {
    const res = await clientFetch(url);
    if (!res.ok) return void toast({ title: "Couldn't download this log", variant: "destructive" });
    saveLines((await res.text()).trimEnd().split("\n"), log.name.replace(/\.gz$/, ""));
  };
  const icon = <FileDown className="h-4 w-4" aria-hidden="true" />;
  const download = { "aria-label": "Download the whole log", title: "Download the whole file, with secrets replaced", "data-testid": "download-whole-log" };
  return (
    <>
      <Button variant="outline" onClick={onSearch} disabled={nothing || searching} title={nothing ? "Type what to look for first" : "Search the whole file, not only the lines shown"} data-testid="search-whole-log">
        {searching ? <RefreshCw className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSearch className="mr-1 h-4 w-4" aria-hidden="true" />}
        Search all
      </Button>
      {isDemoInterceptorActive()
        ? <Button variant="outline" onClick={() => void demoDownload()} {...download}>{icon}</Button>
        : <Button variant="outline" asChild><a href={url} download {...download}>{icon}</a></Button>}
    </>
  );
}
