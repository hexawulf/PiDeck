import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Redirect, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { ThemeProvider } from "@/components/theme-provider";
import { hasSignedInHint, useAuth } from "@/hooks/use-auth";
import { hostsHomePreferenceEnabled } from "@/hosts/fleet-view";
import { applyRouteSeo } from "@/lib/seo";

function Loading() {
  return (
    <div className="min-h-screen bg-pi-dark flex items-center justify-center">
      <div className="pi-text">Loading...</div>
    </div>
  );
}

// Route-level code splitting: landing, demo, login, and the signed-in shell are separate chunks.
// Public "/" never loads AppShell, Recharts, react-grid-layout, Radix dialogs/toasts, or Firebase.
const Landing = lazy(() => import("@/pages/landing"));
const Demo = lazy(() => import("@/pages/demo"));
const Login = lazy(() => import("@/pages/login"));
const AuthenticatedApp = lazy(() => import("@/components/authenticated-app"));
const NotFound = lazy(() => import("@/pages/not-found"));

/**
 * "/": paints Landing immediately for unknown auth (without waiting on /api/auth/me),
 * avoiding a flash for returning signed-in users via the lightweight session hint.
 */
function Home() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isAuthenticated) {
    return <Redirect to={hostsHomePreferenceEnabled() ? "/hosts" : "/dashboard"} replace />;
  }
  if (isLoading && hasSignedInHint()) {
    return <Loading />;
  }
  return (
    <Suspense fallback={<Loading />}>
      <Landing />
    </Suspense>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) return <Loading />;
  if (!isAuthenticated) return <Redirect to="/login" />;
  return <Suspense fallback={<Loading />}>{children}</Suspense>;
}

/** Keeps <link rel="canonical"> and the robots meta in sync with the current route. */
function RouteSeo() {
  const [location] = useLocation();
  useEffect(() => {
    applyRouteSeo(document, { origin: window.location.origin, pathname: window.location.pathname });
  }, [location]);
  return null;
}

export function AppRoutes() {
  return (
    <Switch>
      {/* Public routes */}
      <Route path="/login">
        <Suspense fallback={<Loading />}><Login /></Suspense>
      </Route>
      <Route path="/" component={Home} />
      <Route path="/demo" nest>
        <Suspense fallback={<Loading />}><Demo /></Suspense>
      </Route>

      {/* Password change lives in Settings since 2.0 */}
      <Route path="/change-password">
        <Redirect to="/settings" replace />
      </Route>

      {/* Remote hosts (multi-host): /h/<host>/<tab> */}
      <Route path="/h/:hostId/:tab">
        {(params) => (
          <ProtectedRoute>
            <AuthenticatedApp kind="remote" hostId={params.hostId} tab={params.tab} />
          </ProtectedRoute>
        )}
      </Route>
      <Route path="/h/:hostId">{(params) => <Redirect to={`/h/${params.hostId}/dashboard`} replace />}</Route>

      {/* The All hosts overview (H2): before /:tab, which would redirect it */}
      <Route path="/hosts">
        <ProtectedRoute>
          <AuthenticatedApp kind="hosts" />
        </ProtectedRoute>
      </Route>

      {/* One route for every tab, so the shell stays mounted across tabs */}
      <Route path="/:tab">
        {(params) => (
          <ProtectedRoute>
            <AuthenticatedApp kind="tab" tab={params.tab} />
          </ProtectedRoute>
        )}
      </Route>

      {/* Catch-all */}
      <Route>
        <Suspense fallback={<Loading />}><NotFound /></Suspense>
      </Route>
    </Switch>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <RouteSeo />
        <AppRoutes />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
