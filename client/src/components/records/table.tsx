import { cn } from "@/lib/utils";

/** A table where there is room for it (832 px); in less, as on phones, each row is a short list that names its columns. */
export function RecordTable({ columns, children }: { columns: readonly string[]; children: React.ReactNode }) {
  return (
    <div className="@container">
      <table className="block w-full text-left text-sm @[52rem]:table">
        <thead className="sr-only text-xs text-pi-text-muted @[52rem]:not-sr-only @[52rem]:table-header-group">
          <tr>{columns.map((c) => <th key={c} scope="col" className="px-2 pb-2 font-medium">{c}</th>)}</tr>
        </thead>
        <tbody className="block divide-y divide-pi-border @[52rem]:table-row-group">{children}</tbody>
      </table>
    </div>
  );
}

export function RecordCell({ label, className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return (
    <td className={cn("block text-pi-text @[52rem]:mr-0 @[52rem]:table-cell @[52rem]:px-2 @[52rem]:py-2 @[52rem]:align-top", label && "@[30rem]:mr-5 @[30rem]:inline-block", className)}>
      {label && <span className="text-pi-text-muted @[52rem]:hidden" aria-hidden>{label}: </span>}
      {children}
    </td>
  );
}
