import { Link } from "wouter";
import DashboardPrefsPanel from "@/components/dashboard-prefs-panel";
import NotificationsPanel from "@/components/notifications-panel";
import SettingsPanel from "@/components/settings-panel";

/** The audit log is its own page (/audit); this is the way there. */
function AuditLink() {
  return (
    <section aria-labelledby="settings-audit" className="mx-auto w-full max-w-3xl rounded-[var(--radius)] border border-pi-border bg-pi-card p-6">
      <h2 id="settings-audit" className="text-2xl font-semibold leading-none tracking-tight text-pi-text">Audit log</h2>
      <p className="mt-2 text-sm text-pi-text-muted">Sign-ins, restarts, cron jobs, log reads and changed settings: who, when and from which address.</p>
      <Link href="/audit" className="mt-3 inline-block text-sm font-medium text-pi-accent-text underline">Open the audit log</Link>
    </section>
  );
}

export default function Settings() {
  return (
    <div className="space-y-8">
      <h1 className="text-lg font-semibold text-pi-text">Settings</h1>
      <DashboardPrefsPanel />
      <NotificationsPanel />
      <AuditLink />
      <SettingsPanel />
    </div>
  );
}
