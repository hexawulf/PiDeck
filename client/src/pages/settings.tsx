import DashboardPrefsPanel from "@/components/dashboard-prefs-panel";
import NotificationsPanel from "@/components/notifications-panel";
import SettingsPanel from "@/components/settings-panel";

export default function Settings() {
  return (
    <div className="space-y-8">
      <h1 className="text-lg font-semibold text-pi-text">Settings</h1>
      <DashboardPrefsPanel />
      <NotificationsPanel />
      <SettingsPanel />
    </div>
  );
}
