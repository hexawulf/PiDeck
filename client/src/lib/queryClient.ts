import { MutationCache, QueryCache, QueryClient, QueryFunction } from "@tanstack/react-query";

export type ApiInterceptor = (method: string, url: string, body?: unknown) => Promise<Response>;

let apiInterceptor: ApiInterceptor | null = null;

/** Install or clear an in-browser API interceptor (used exclusively by /demo). */
export function setApiInterceptor(fn: ApiInterceptor | null) {
  apiInterceptor = fn;
}

/** True while the in-browser synthetic demo adapter is active. */
export function isDemoInterceptorActive(): boolean {
  return apiInterceptor !== null;
}

/** Single fetch choke-point: routes /api/* through the demo adapter when active. */
export async function clientFetch(url: string, init?: RequestInit): Promise<Response> {
  if (apiInterceptor && url.startsWith("/api/")) {
    const method = (init?.method ?? "GET").toUpperCase();
    let parsedBody: unknown;
    if (typeof init?.body === "string") {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    return apiInterceptor(method, url, parsedBody);
  }
  return fetch(url, init);
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

// Centralized API client with credentials support
export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const res = await clientFetch(url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    ...(data ? { body: JSON.stringify(data) } : {}),
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

/** Set only while withPushedAnswer runs its callback. */
let pushedAnswer: { url: string; status: number; body: unknown } | null = null;

/**
 * Answer the next getQueryFn call for `url` made inside `run` with a value the
 * live channel delivered. queryFns call getQueryFn synchronously; one that
 * didn't would simply make its normal request.
 */
export function withPushedAnswer(url: string, answer: { status: number; body: unknown }, run: () => void) {
  pushedAnswer = { url, status: answer.status, body: answer.body };
  try {
    run();
  } finally {
    pushedAnswer = null;
  }
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    if (pushedAnswer && pushedAnswer.url === queryKey[0]) {
      const { status, body } = pushedAnswer;
      pushedAnswer = null;
      if (status >= 400) throw new Error(`${status}: ${JSON.stringify(body)}`); // as throwIfResNotOk
      return body as never;
    }
    const res = await clientFetch(queryKey[0] as string, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const AUTH_QUERY_KEY = ["/api/auth/me"] as const;

/** Errors from throwIfResNotOk start with the status: "401: {…}". */
export const isUnauthorized = (error: unknown) => error instanceof Error && /^401\b/.test(error.message);

/**
 * The session ended while the app was open (expired in a background tab, or
 * signed out elsewhere). One 401 from any request re-checks /api/auth/me:
 * it answers `authenticated: false`, ProtectedRoute redirects to /login and
 * every poll stops. Without this the dashboard stayed up with every card
 * saying "Session expired" and kept polling. Many 401s at once share one
 * refetch (react-query dedupes it).
 */
export function createSessionWatch(client: () => QueryClient) {
  return (error: unknown, key?: readonly unknown[]) => {
    if (!isUnauthorized(error)) return;
    if (key?.[0] === AUTH_QUERY_KEY[0]) return; // the check itself (never 401s) — don't loop
    const qc = client();
    const me = qc.getQueryData<{ authenticated?: boolean }>(AUTH_QUERY_KEY);
    if (me && me.authenticated !== true) return; // already known to be signed out (e.g. a wrong password on /login)
    void qc.invalidateQueries({ queryKey: AUTH_QUERY_KEY });
  };
}

const onUnauthorized = createSessionWatch(() => queryClient);

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error, query) => onUnauthorized(error, query.queryKey) }),
  mutationCache: new MutationCache({ onError: (error) => onUnauthorized(error) }),
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      // Polling queries (systemInfo, history, alerts, docker, pm2) set their own
      // refetchInterval which drives data freshness. Non-polling queries (auth/me,
      // cron/jobs) are manually invalidated on mutations. Infinity prevents
      // unnecessary background refetches on re-mount while the dashboard is active.
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
