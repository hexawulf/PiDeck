import { memo, type ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity, Cpu, Gauge, HardDrive, Info, List, MemoryStick, Network, Plug, Server, Settings,
  Shield, Thermometer, Waves, Wifi, Zap, FolderTree, Radio, BatteryCharging,
} from "lucide-react";
import { CpuBox } from "@/components/widgets/CpuBox";
import { MemoryBox } from "@/components/widgets/MemoryBox";
import { TemperatureBox } from "@/components/widgets/TemperatureBox";
import { NetworkBox } from "@/components/widgets/NetworkBox";
import { SystemInfoBox } from "@/components/widgets/SystemInfoBox";
import { TopProcessesBox } from "@/components/widgets/TopProcessesBox";
import { DiskIoBox } from "@/components/widgets/DiskIoBox";
import { NetworkBandwidthBox } from "@/components/widgets/NetworkBandwidthBox";
import { CpuFreqBox } from "@/components/widgets/CpuFreqBox";
import { NvmeHealthBox } from "@/components/widgets/NvmeHealthBox";
import { ThermalZoneBox } from "@/components/widgets/ThermalZoneBox";
import { PowerStatusBox } from "@/components/widgets/PowerStatusBox";
import { RamStatsBox } from "@/components/widgets/RamStatsBox";
import { SwapUsageBox } from "@/components/widgets/SwapUsageBox";
import { QuickActionsBox } from "@/components/widgets/QuickActionsBox";
import { FilesystemUsageBox } from "@/components/widgets/FilesystemUsageBox";
import { MountInfoBox } from "@/components/widgets/MountInfoBox";
import { IpConfigWidget } from "@/components/widgets/network/IpConfigWidget";
import { ListeningPortsWidget } from "@/components/widgets/network/ListeningPortsWidget";
import { FirewallStatus } from "@/components/widgets/network/FirewallStatus";

/*
 * Sizes are react-grid-layout units: w of 12 columns, h in grid rows
 * (30px rows + 16px gaps in comfortable density: 4 rows ≈ a stat card,
 * 8 rows ≈ a chart). defaultSize × registry order = the default layout.
 * Sizes are preferences: prefs/layout-rows.ts stretches or shrinks the cards
 * of a row (never below minSize) so that every row fills the 12 columns.
 */
type WidgetSize = { w: number; h: number };

export type WidgetDef = {
  id: string;
  title: string;
  icon: LucideIcon;
  defaultSize: WidgetSize;
  minSize?: WidgetSize;
  maxSize?: WidgetSize;
  /**
   * Where the widget works: "any" host, or only the hub ("local") — Quick
   * Actions (agents are read-only). History charts are "any" since H2: the hub
   * records every host. Remote dashboards list only "any" widgets.
   */
  hosts: "local" | "any";
  /** Memoized: bodies take no props, so grid re-renders (drag, edit) skip them (E21). */
  component: ComponentType;
};

const STAT = { defaultSize: { w: 3, h: 4 }, minSize: { w: 2, h: 3 }, maxSize: { w: 6, h: 8 } };
const SMALL = { defaultSize: { w: 3, h: 4 }, minSize: { w: 2, h: 3 } };
const THIRD = { defaultSize: { w: 4, h: 5 }, minSize: { w: 3, h: 3 } };
const COMPACT_HALF = { defaultSize: { w: 6, h: 5 }, minSize: { w: 3, h: 4 } };
// Long paths and flags need the room: always the whole row (minSize also widens half-width cards in layouts
// saved by 4.0). The height is fixed, so a long list scrolls inside the card and doesn't stretch the page.
const FULL = { defaultSize: { w: 12, h: 8 }, minSize: { w: 12, h: 4 } };
const FULL_SHORT = { ...FULL, defaultSize: { w: 12, h: 6 } };
const CHART = { defaultSize: { w: 6, h: 8 }, minSize: { w: 4, h: 7 } };
const TALL_THIRD = { defaultSize: { w: 4, h: 8 }, minSize: { w: 3, h: 5 } };

// Order here is the default dashboard order.
export const WIDGETS: readonly WidgetDef[] = [
  { id: "cpu", title: "CPU Usage", icon: Cpu, ...STAT, hosts: "any", component: memo(CpuBox) },
  { id: "memory", title: "Memory", icon: Zap, ...STAT, hosts: "any", component: memo(MemoryBox) },
  { id: "temperature", title: "Temperature", icon: Thermometer, ...STAT, hosts: "any", component: memo(TemperatureBox) },
  { id: "network", title: "Network", icon: Wifi, ...STAT, hosts: "any", component: memo(NetworkBox) },
  { id: "system-info", title: "System Information", icon: Info, ...COMPACT_HALF, hosts: "any", component: memo(SystemInfoBox) },
  { id: "top-processes", title: "Top Processes", icon: List, ...COMPACT_HALF, hosts: "any", component: memo(TopProcessesBox) },
  { id: "disk-io", title: "Disk I/O", icon: HardDrive, ...CHART, hosts: "any", component: memo(DiskIoBox) },
  { id: "net-bandwidth", title: "Network Bandwidth", icon: Activity, ...CHART, hosts: "any", component: memo(NetworkBandwidthBox) },
  { id: "cpu-freq", title: "CPU Frequency", icon: Gauge, ...SMALL, hosts: "any", component: memo(CpuFreqBox) },
  { id: "nvme", title: "NVMe Health", icon: Server, ...SMALL, hosts: "any", component: memo(NvmeHealthBox) },
  { id: "thermal-zones", title: "Thermal Sensors", icon: Waves, ...SMALL, hosts: "any", component: memo(ThermalZoneBox) },
  { id: "power-status", title: "Power Status", icon: BatteryCharging, ...SMALL, hosts: "any", component: memo(PowerStatusBox) },
  { id: "ram", title: "RAM", icon: MemoryStick, ...THIRD, hosts: "any", component: memo(RamStatsBox) },
  { id: "swap", title: "Swap", icon: Plug, ...THIRD, hosts: "any", component: memo(SwapUsageBox) },
  { id: "quick-actions", title: "Quick Actions", icon: Settings, ...THIRD, hosts: "local", component: memo(QuickActionsBox) },
  { id: "filesystems", title: "Filesystem Usage", icon: HardDrive, ...FULL_SHORT, hosts: "any", component: memo(FilesystemUsageBox) },
  { id: "mounts", title: "Mounts", icon: FolderTree, ...FULL, hosts: "any", component: memo(MountInfoBox) },
  { id: "ip-config", title: "IP Configuration", icon: Network, ...TALL_THIRD, hosts: "any", component: memo(IpConfigWidget) },
  { id: "listening-ports", title: "Listening Ports", icon: Radio, ...TALL_THIRD, hosts: "any", component: memo(ListeningPortsWidget) },
  { id: "firewall", title: "Firewall", icon: Shield, ...TALL_THIRD, hosts: "any", component: memo(FirewallStatus) },
];

/** The widgets a host's dashboard offers (remote hosts: `hosts: "any"` only). */
export const widgetsFor = (isLocal: boolean): readonly WidgetDef[] =>
  isLocal ? WIDGETS : REMOTE_WIDGETS;
const REMOTE_WIDGETS: readonly WidgetDef[] = WIDGETS.filter((w) => w.hosts === "any");
