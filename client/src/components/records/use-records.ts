import { useInfiniteQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/** Filter values by name; "" = not set. */
export type RecordFilter = Record<string, string>;
export const filterQuery = (filter: RecordFilter): string => new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== "")).toString();

/** A list the hub keeps for months (alert history, audit log), page by page, newest first. */
export function useRecords<P extends { next: string | null }>(url: string, filter: RecordFilter, parse: (body: unknown) => P) {
  const query = filterQuery(filter);
  return useInfiniteQuery({
    queryKey: [url, "pages", query],
    queryFn: async ({ pageParam }) => {
      const page = [query, pageParam ? `before=${pageParam}` : ""].filter(Boolean).join("&");
      return parse(await (await apiRequest("GET", page ? `${url}?${page}` : url)).json());
    },
    initialPageParam: "",
    getNextPageParam: (last: P) => last.next,
    placeholderData: (before) => before, // no jump while a filter loads
    staleTime: 0,
    gcTime: 0, // opening the page again starts with the newest
  });
}
