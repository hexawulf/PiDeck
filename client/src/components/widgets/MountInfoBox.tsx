import { useState } from "react";
import { useWidgetQuery } from "@/widgets/useWidgetQuery";
import { mountsSchema } from "@/widgets/schemas";
import { QueryState } from "@/widgets/WidgetFrame";

const PSEUDO_FS_TYPES = new Set([
  "tmpfs",
  "devtmpfs",
  "sysfs",
  "proc",
  "cgroup",
  "cgroup2",
  "bpf",
  "pstore",
  "securityfs",
  "debugfs",
  "tracefs",
  "configfs",
  "fusectl",
  "mqueue",
  "hugetlbfs",
  "autofs",
  "devpts",
  "efivarfs",
  "ramfs",
  "nsfs",
  "squashfs",
  "rpc_pipefs",
  "binfmt_misc",
  "overlay",
  "shm",
]);

export function MountInfoBox() {
  const query = useWidgetQuery("/api/metrics/mounts", 15000, mountsSchema);
  const [showPseudo, setShowPseudo] = useState(false);

  return (
    <QueryState query={query} isEmpty={(d) => d.length === 0} emptyText="No mount information available">
      {(mounts) => {
        const realMounts = mounts.filter((m) => !PSEUDO_FS_TYPES.has(m.fstype.toLowerCase()));
        const pseudoCount = mounts.length - realMounts.length;
        const shown = showPseudo || realMounts.length === 0 ? mounts : realMounts;

        return (
          <div className="@container space-y-2">
            {pseudoCount > 0 && realMounts.length > 0 && (
              <div className="flex items-center justify-between text-xs text-pi-text-muted">
                <span>
                  Showing {shown.length} of {mounts.length} mounts
                </span>
                <button
                  type="button"
                  onClick={() => setShowPseudo((s) => !s)}
                  className="inline-flex min-h-6 items-center font-medium text-pi-accent-text hover:underline"
                  data-testid="toggle-pseudo-mounts"
                >
                  {showPseudo ? `Hide ${pseudoCount} system mounts` : `Show ${pseudoCount} system mounts`}
                </button>
              </div>
            )}
            <table className="w-full table-fixed text-sm">
              <thead className="sticky top-0 bg-pi-card text-xs text-pi-text-muted">
                <tr>
                  <th scope="col" className="w-1/4 py-1 text-left font-medium @3xl:w-[36%]">Mount</th>
                  <th scope="col" className="w-1/6 py-1 text-left font-medium @3xl:w-16">Type</th>
                  <th scope="col" className="py-1 text-left font-medium">Flags</th>
                  <th scope="col" className="w-1/4 py-1 text-left font-medium @3xl:w-[36%]">Device</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pi-border">
                {shown.map((m, i) => (
                  <tr key={`${m.mountpoint}-${i}`}>
                    <td className="truncate py-1 pr-2 font-mono text-xs" title={m.mountpoint}>{m.mountpoint}</td>
                    <td className="truncate py-1 pr-2">{m.fstype}</td>
                    <td className="truncate py-1 pr-2 text-xs" title={m.options}>{m.options}</td>
                    <td className="truncate py-1 font-mono text-xs" title={m.device}>{m.device}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }}
    </QueryState>
  );
}
