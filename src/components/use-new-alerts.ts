"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  alertSnapshot,
  newAlerts,
  type AlertSnapshot,
  type RestockingItem,
} from "./dashboard-alerts";

/** Alerts raised since the dashboard opened, until dismissed or resolved. */
export function useNewAlerts(items: RestockingItem[], loaded: boolean) {
  const previous = useRef<AlertSnapshot | null>(null);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!loaded) return;
    const fresh = newAlerts(previous.current, items);
    previous.current = alertSnapshot(items);
    if (fresh.length)
      setIds(
        (current) =>
          new Set([...current, ...fresh.map((item) => item.alertId!)]),
      );
  }, [items, loaded]);
  const dismiss = useCallback(() => setIds(new Set()), []);
  return {
    fresh: items.filter((item) => item.alertId && ids.has(item.alertId)),
    dismiss,
  };
}
