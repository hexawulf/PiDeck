import { lazy, Suspense, useEffect, useMemo } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, Redirect, Route, Switch, useSearch } from "wouter";
import { ShieldCheck } from "lucide-react";
import AppShell, { isTabId } from "@/components/app-shell";
import { HostProvider, useHosts } from "@/hosts/HostProvider";
import { HOST_ID_RE, hostHref, isLocalHost, remoteTabs } from "@/hosts/host-path";
import { getQueryFn, setApiInterceptor } from "@/lib/queryClient";
import { UiPrefsProvider } from "@/prefs/UiPrefsProvider";
import { PREFS_KEY, type Store } from "@/prefs/prefs";
import { createDemoAdapter } from "@/demo/demo-adapter";
import DemoTour from "@/demo/demo-tour";
import { parseDemoHostsParam } from "@shared/demo-fleet";

const DEMO_PREFS_PREFIX = "pideck.demo.";
const DEMO_HOSTS_KEY = "pideck.demo.hosts";

/**
 * Isolated storage for demo mode: prefixes every key with `pideck.demo.` and
 * falls back to an in-memory map if browser storage is unavailable. Never
 * reads or writes the real `pideck:prefs:v1` key.
 */
function createDemoPrefsStore(): Store {
  const mem = new Map<string, string>();
  return {
    getItem(key: string) {
      try {
        return window.localStorage.getItem(`${DEMO_PREFS_PREFIX}${key}`);
      } catch {
        return mem.get(key) ?? null;
      }
    },
    setItem(key: string, value: string) {
      try {
        window.localStorage.setItem(`${DEMO_PREFS_PREFIX}${key}`, value);
      } catch {
        mem.set(key, value);
      }
    },
  };
}

/** Remembers ?hosts= across in-demo links. Storage can be blocked (it throws): then it is just forgotten. */
const demoHosts = {
  get(): string | null {
    try {
      return sessionStorage.getItem(DEMO_HOSTS_KEY);
    } catch {
      return null;
    }
  },
  set(value: string | null) {
    try {
      if (value === null) sessionStorage.removeItem(DEMO_HOSTS_KEY);
      else sessionStorage.setItem(DEMO_HOSTS_KEY, value);
    } catch {
      // not remembered
    }
  },
};

function createDemoQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        queryFn: getQueryFn({ on401: "throw" }),
        refetchInterval: false,
        refetchOnWindowFocus: false,
        staleTime: Infinity,
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

function DemoBanner() {
  return (
    <div
      role="status"
      data-testid="demo-banner"
      className="sg-demo-banner border-b border-pi-warning bg-pi-warning-soft px-4 py-2 text-xs text-pi-text sm:text-sm"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 sm:px-6 lg:px-8">
        <span className="inline-flex items-center gap-2 font-medium">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
          Synthetic demo · read-only · no data leaves your browser
        </span>
        <span className="flex items-center gap-3 text-xs font-semibold">
          <Link href="~/" className="underline underline-offset-4 hover:opacity-80">
            Landing
          </Link>
          <Link
            href="~/login"
            className="rounded-md bg-pi-accent px-2.5 py-1 text-pi-on-accent hover:bg-pi-accent-hover"
          >
            Sign in
          </Link>
        </span>
      </div>
    </div>
  );
}

function DemoRemoteHost({ hostId, tab }: { hostId: string; tab: string }) {
  const hosts = useHosts();
  if (isLocalHost(hostId)) return <Redirect to={`/${isTabId(tab) ? tab : "dashboard"}`} replace />;
  if (!HOST_ID_RE.test(hostId)) return <Redirect to="/hosts" replace />;
  if (hosts.isPending) return <div className="min-h-screen bg-pi-dark p-8 text-center text-sm text-pi-text-muted">Loading…</div>;
  const summary = hosts.data?.find((h) => h.id === hostId && !h.local);
  if (!summary) return <Redirect to="/hosts" replace />;
  if (!remoteTabs(summary.logs).includes(tab)) return <Redirect to={hostHref(hostId, "dashboard")} replace />;
  return (
    <HostProvider hostId={hostId}>
      <AppShell view={{ kind: "remote", hostId, tab }} />
    </HostProvider>
  );
}

// 4.0 styleguide: lazy, noindex (lib/seo.ts), not linked from anywhere in the app.
const Styleguide = lazy(() => import("@/pages/styleguide"));

function DemoRoutes() {
  return (
    <Switch>
      <Route path="/">
        <AppShell view={{ kind: "tab", tab: "dashboard" }} />
      </Route>
      <Route path="/styleguide">
        <Suspense fallback={<div className="min-h-screen bg-pi-dark p-8 text-center text-sm text-pi-text-muted">Loading…</div>}>
          <Styleguide />
        </Suspense>
      </Route>
      <Route path="/hosts">
        <AppShell view={{ kind: "hosts" }} />
      </Route>
      <Route path="/alerts">
        <AppShell view={{ kind: "alerts" }} />
      </Route>
      <Route path="/audit">
        <AppShell view={{ kind: "audit" }} />
      </Route>
      <Route path="/h/:hostId/:tab">
        {(params) => <DemoRemoteHost hostId={params.hostId} tab={params.tab} />}
      </Route>
      <Route path="/h/:hostId">
        {(params) => <Redirect to={hostHref(params.hostId, "dashboard")} replace />}
      </Route>
      <Route path="/:tab">
        {(params) => (isTabId(params.tab) ? <AppShell view={{ kind: "tab", tab: params.tab }} /> : <Redirect to="/dashboard" replace />)}
      </Route>
      <Route>
        <Redirect to="/dashboard" replace />
      </Route>
    </Switch>
  );
}

// Reference counter so React StrictMode double-effects keep the interceptor active while mounted.
let activeDemoMounts = 0;

/**
 * Full interactive PiDeck running strictly in-browser against shared/demo-fleet.
 * Lazy-loaded only on /demo and /demo/*; never sends cookies, calls /api,
 * imports Firebase, or touches the real session or prefs.
 */
export default function Demo() {
  // ?hosts=N scale mode (S6): fleet size from the query string, clamped
  // (text -> 4, 0/-1 -> 4, huge -> 100). In-demo navigation (tile links) drops the
  // query, so the value is kept in sessionStorage while the demo is mounted
  // and cleared on unmount — a fresh /demo visit starts at the standard fleet.
  const search = useSearch();
  const urlParam = new URLSearchParams(search).get("hosts");
  const hostsCount = parseDemoHostsParam(urlParam ?? demoHosts.get());
  useEffect(() => {
    if (urlParam !== null) demoHosts.set(urlParam);
  }, [urlParam]);
  useEffect(() => () => demoHosts.set(null), []);
  // Install interceptor synchronously on first render so initial child queries never touch fetch().
  // useMemo (not useState) so a changed ?hosts= rebuilds the adapter in the same render.
  const demo = useMemo(() => {
    const adapter = createDemoAdapter({ hosts: hostsCount });
    setApiInterceptor(adapter);
    return {
      adapter,
      queryClient: createDemoQueryClient(),
      store: createDemoPrefsStore(),
    };
  }, [hostsCount]);

  useEffect(() => {
    activeDemoMounts++;
    setApiInterceptor(demo.adapter);
    return () => {
      activeDemoMounts = Math.max(0, activeDemoMounts - 1);
      if (activeDemoMounts === 0) setApiInterceptor(null);
    };
  }, [demo.adapter]);

  return (
    <QueryClientProvider client={demo.queryClient}>
      <UiPrefsProvider store={demo.store} storageKey={`${DEMO_PREFS_PREFIX}${PREFS_KEY}`}>
        <DemoBanner />
        <DemoRoutes />
        <DemoTour store={demo.store} />
      </UiPrefsProvider>
    </QueryClientProvider>
  );
}
