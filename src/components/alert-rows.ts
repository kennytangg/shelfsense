/** The rows behind each tab of the Alerts page. Pure. */
import type { OverviewShelf } from "./api-client";
import { problemItems, restockingItems } from "./dashboard-alerts";

export interface ResolvedAlert {
  id: string;
  shelf_id: string;
  shelf_name: string;
  zone_name: string;
  location: string;
  severity: string;
  resolved_at: string | null;
  last_detected_at: string;
}

export interface AlertRow {
  key: string;
  title: string;
  location: string;
  /** Empty or Low; null for rows that are not about a stock level. */
  badge: string | null;
  percent: number | null;
  /** What is wrong, for rows without a badge. */
  note: string | null;
  at: string | null;
  href: string;
  sample: boolean;
}

export interface AlertRows {
  open: AlertRow[];
  empty: AlertRow[];
  low: AlertRow[];
  resolved: AlertRow[];
  review: AlertRow[];
}

function resolvedRow(
  alert: ResolvedAlert,
  shelf: OverviewShelf | undefined,
): AlertRow {
  return {
    key: alert.id,
    title:
      (shelf?.zones.length ?? 0) > 1
        ? `${alert.shelf_name} · ${alert.zone_name}`
        : alert.shelf_name,
    location: alert.location,
    badge: alert.severity,
    percent: null,
    note: null,
    at: alert.resolved_at ?? alert.last_detected_at,
    href: `/shelves/${alert.shelf_id}`,
    sample: !!shelf?.demo,
  };
}

export function alertRows(
  shelves: readonly OverviewShelf[],
  resolved: readonly ResolvedAlert[],
): AlertRows {
  const byId = new Map(shelves.map((shelf) => [shelf.id, shelf]));
  const open = restockingItems(shelves).map((item): AlertRow => {
    const shelf = byId.get(item.shelfId);
    return {
      key: item.key,
      title: item.title,
      location: shelf?.location ?? "",
      badge: item.severity,
      percent: item.percent,
      note: null,
      at: item.firstDetected ?? item.lastDetected,
      href: `/shelves/${item.shelfId}`,
      sample: !!shelf?.demo,
    };
  });
  const review = problemItems(shelves).map((item): AlertRow => {
    const shelf = byId.get(item.shelfId);
    return {
      key: `${item.shelfId}:${item.label}`,
      title: item.title,
      location: shelf?.location ?? "",
      badge: null,
      percent: null,
      note: item.detail ? `${item.label}: ${item.detail}` : item.label,
      at: null,
      href: item.href,
      sample: !!shelf?.demo,
    };
  });
  return {
    open,
    empty: open.filter((row) => row.badge === "Empty"),
    low: open.filter((row) => row.badge === "Low"),
    resolved: resolved.map((alert) =>
      resolvedRow(alert, byId.get(alert.shelf_id)),
    ),
    review,
  };
}

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;

export function age(value: string, now: number): string {
  const elapsed = now - Date.parse(value);
  if (elapsed < MINUTE) return "Just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  return `${Math.floor(elapsed / DAY)} d ago`;
}

export const ALERT_TABS = [
  "open",
  "empty",
  "low",
  "resolved",
  "review",
] as const;
export type AlertTab = (typeof ALERT_TABS)[number];
export const isAlertTab = (value: string | undefined): value is AlertTab =>
  (ALERT_TABS as readonly string[]).includes(value ?? "");
