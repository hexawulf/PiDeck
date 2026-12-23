import { useCallback, useEffect, useRef, useState } from "react";
import { clientFetch } from "@/lib/queryClient";

export type WholeSearch = {
  query: string;
  matches: { line: number; text: string }[];
  more: boolean;
  scanned: number;
  stopped: "size" | "time" | null;
};

/** "429: {"message":"…"}" bodies as a sentence. */
async function reason(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown };
    if (typeof body.message === "string") return body.message;
  } catch {
    // not JSON
  }
  return `The hub answered ${res.status}`;
}

/** Search a whole hub log (GET /api/hostlogs/:id/search). Leaving, or a new search, stops the running one on the hub too. */
export function useWholeSearch() {
  const [result, setResult] = useState<WholeSearch | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  const clear = useCallback(() => {
    ctrl.current?.abort();
    ctrl.current = null;
    setResult(null);
    setRunning(false);
    setError(null);
  }, []);

  const run = useCallback(async (logId: string, query: string) => {
    ctrl.current?.abort();
    const mine = new AbortController();
    ctrl.current = mine;
    setRunning(true);
    setError(null);
    try {
      const res = await clientFetch(`/api/hostlogs/${logId}/search?${new URLSearchParams({ q: query })}`, { credentials: "include", signal: mine.signal });
      if (!res.ok) throw new Error(await reason(res));
      const body = (await res.json()) as Omit<WholeSearch, "query">;
      if (ctrl.current === mine) setResult({ ...body, query });
    } catch (err) {
      if (ctrl.current === mine) setError(err instanceof Error ? err.message : "The search failed");
    } finally {
      if (ctrl.current === mine) setRunning(false);
    }
  }, []);

  return { result, running, error, run, clear };
}

const n = (value: number) => value.toLocaleString();

/** "“error” in the whole log: 3 matches in 12,345 lines." */
export function searchSummary({ query, matches, more, scanned, stopped }: WholeSearch): string {
  const count = more ? `the first ${n(matches.length)} matches, there are more` : `${matches.length === 0 ? "no" : n(matches.length)} match${matches.length === 1 ? "" : "es"} in ${n(scanned)} lines`;
  const early = stopped === "time" ? " The search ran out of time, so the rest was not searched." : stopped === "size" ? " The log is too large, so the rest was not searched." : "";
  return `“${query}” in the whole log: ${count}.${early}`;
}

/** Matches as lines for the log pane, the line number in front. */
export function searchLines({ matches }: WholeSearch): string[] {
  const width = String(matches.at(-1)?.line ?? 0).length;
  return matches.map((m) => `${String(m.line).padStart(width)}  ${m.text}`);
}
