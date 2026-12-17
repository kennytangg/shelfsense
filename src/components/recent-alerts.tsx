"use client";
import Link from "next/link";
import { alertRows } from "./alert-rows";
import { Row } from "./alerts-view";
import type { OverviewShelf } from "./api-client";
import { Card } from "./ui/card";

const SHOWN = 3;

interface RecentAlertsProps {
  shelves: readonly OverviewShelf[];
  now: number;
}

/** The newest open alerts, on the dashboard. The full list is on the Alerts page. */
export function RecentAlerts({ shelves, now }: RecentAlertsProps) {
  const newest = alertRows(shelves, [])
    .open.toSorted((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""))
    .slice(0, SHOWN);
  return (
    <Card
      role="region"
      aria-labelledby="recent-alerts-heading"
      className="mb-6 min-w-0 gap-1 p-4 text-sm leading-5 shadow-none sm:px-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="recent-alerts-heading" className="text-lg font-bold leading-6">
          Recent alerts
        </h2>
        <Link
          href="/alerts"
          className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
        >
          View all
        </Link>
      </div>
      {newest.length ? (
        <ol className="divide-y" aria-label="Recent alerts">
          {newest.map((row) => (
            <Row key={row.key} row={row} now={now} />
          ))}
        </ol>
      ) : (
        <p className="pb-2 text-muted-foreground">
          No shelves need restocking.
        </p>
      )}
    </Card>
  );
}
