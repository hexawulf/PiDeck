import { Link, Redirect } from "wouter";
import AppShell, { isTabId, type TabId } from "@/components/app-shell";
import { HostProvider, useHosts } from "@/hosts/HostProvider";
import { HOST_ID_RE, hostHref, isLocalHost, remoteTabs } from "@/hosts/host-path";
import { LiveProvider, LiveSpeed } from "@/live/LiveProvider";
import { UiPrefsProvider } from "@/prefs/UiPrefsProvider";

function Loading() {
  return (
    <div className="min-h-screen bg-pi-dark flex items-center justify-center">
      <div className="pi-text">Loading...</div>
    </div>
  );
}

/** /h/<id>/… for an id the hub doesn't know (or can't list right now). */
function NoSuchHost({ hostId }: { hostId: string }) {
  return (
    <main className="min-h-screen bg-pi-dark flex items-center justify-center p-4">
      <div className="max-w-md rounded-lg border border-pi-border bg-pi-card p-6 text-center text-pi-text" data-testid="no-such-host">
        <h1 className="mb-2 text-lg font-semibold">No such host</h1>
        <p className="mb-4 text-sm text-pi-text-muted">
          This PiDeck has no host called “{hostId.slice(0, 40)}”. Hosts are configured on the hub (PIDECK_HOSTS in .env).
        </p>
        <Link href="/dashboard" className="font-semibold underline">Back to the dashboard</Link>
      </div>
    </main>
  );
}

/** A remote host's pages: only its known tabs, only hosts the hub has. */
function RemoteHost({ hostId, tab }: { hostId: string; tab: string }) {
  const hosts = useHosts();
  if (isLocalHost(hostId)) return <Redirect to={`/${isTabId(tab) ? tab : "dashboard"}`} replace />;
  if (!HOST_ID_RE.test(hostId)) return <NoSuchHost hostId={hostId} />;
  if (hosts.isPending) return <Loading />;
  const summary = hosts.data?.find((h) => h.id === hostId && !h.local);
  if (!summary) return <NoSuchHost hostId={hostId} />;
  if (!remoteTabs(summary.logs).includes(tab)) return <Redirect to={hostHref(hostId, "dashboard")} replace />;
  return (
    <HostProvider hostId={hostId}>
      <UiPrefsProvider>
        <LiveSpeed />
        <AppShell tab={tab as "dashboard" | "apps" | "logs"} />
      </UiPrefsProvider>
    </HostProvider>
  );
}

export type AuthenticatedAppProps =
  | { kind: "hosts" }
  | { kind: "tab"; tab: string }
  | { kind: "remote"; hostId: string; tab: string };

/** Signed-in shell entry (lazy chunk: never downloaded by public "/" or "/login"). One live stream for all its pages. */
export default function AuthenticatedApp(props: AuthenticatedAppProps) {
  return (
    <LiveProvider>
      <Page {...props} />
    </LiveProvider>
  );
}

function Page(props: AuthenticatedAppProps) {
  if (props.kind === "hosts") {
    return (
      <UiPrefsProvider>
        <LiveSpeed />
        <AppShell tab="hosts" />
      </UiPrefsProvider>
    );
  }
  if (props.kind === "remote") {
    return <RemoteHost hostId={props.hostId} tab={props.tab} />;
  }
  if (!isTabId(props.tab)) {
    return <Redirect to="/dashboard" replace />;
  }
  return (
    <UiPrefsProvider>
      <LiveSpeed />
      <AppShell tab={props.tab as TabId} />
    </UiPrefsProvider>
  );
}
