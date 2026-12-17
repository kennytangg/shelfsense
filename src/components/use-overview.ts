"use client";
import { useQuery } from "@tanstack/react-query";
import { api, type Overview } from "./api-client";

/** How often an open dashboard asks for changes. Alerts must show within 5 seconds. */
const LIVE_INTERVAL_MS = 2000;
const IDLE_INTERVAL_MS = 30_000;

/**
 * One shared query for the dashboard and the menu badge. `live` polls quickly,
 * including while the tab is in the background; TanStack uses the fastest observer.
 */
export const useOverview = ({ live = false } = {}) =>
  useQuery({
    queryKey: ["overview"],
    queryFn: () => api<Overview>("/overview"),
    refetchInterval: live ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS,
    refetchIntervalInBackground: live,
  });
