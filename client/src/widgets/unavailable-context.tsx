import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

export const HARDWARE_AUTO_HIDE_IDS = new Set(["power-status", "nvme", "thermal-zones"]);

type UnavailableCtx = {
  unavailableIds: Set<string>;
  reportUnavailable: (id: string) => void;
  reportAvailable: (id: string) => void;
};

const Ctx = createContext<UnavailableCtx | null>(null);

export function UnavailableWidgetsProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<Set<string>>(() => new Set());

  const reportUnavailable = useCallback((id: string) => {
    if (!HARDWARE_AUTO_HIDE_IDS.has(id)) return;
    setIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const reportAvailable = useCallback((id: string) => {
    setIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  return (
    <Ctx.Provider value={{ unavailableIds: ids, reportUnavailable, reportAvailable }}>
      {children}
    </Ctx.Provider>
  );
}

export function useUnavailableWidgets(): UnavailableCtx | null {
  return useContext(Ctx);
}
