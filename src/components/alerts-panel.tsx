"use client";
import Link from "next/link";
import { date } from "./api-client";
import type { PriorityEntry, RestockingItem } from "./dashboard-alerts";
import { Status } from "./shelf-ui";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

function Restocking({ item, name }: { item: RestockingItem; name: string }) {
  const since = item.firstDetected ?? item.lastDetected;
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Status status={item.severity} percent={item.percent} />
        <span>{item.title === name ? "Needs restocking" : item.title}</span>
      </div>
      {since && <p className="text-muted-foreground">Since {date(since)}</p>}
    </div>
  );
}

function Entry({ entry }: { entry: PriorityEntry }) {
  return (
    <li className="grid gap-3 rounded-lg border p-3">
      <p className="min-w-0 text-base font-bold leading-6 wrap-anywhere">
        {entry.name}
      </p>
      {entry.problems.map((problem) => (
        <div key={problem.label} className="grid gap-1">
          <p className="font-bold">{problem.label}</p>
          {problem.detail && (
            <p className="text-muted-foreground wrap-anywhere">
              {problem.detail}
            </p>
          )}
        </div>
      ))}
      {entry.restocking.map((item) => (
        <Restocking key={item.key} item={item} name={entry.name} />
      ))}
      <Button asChild variant="outline" className="min-h-11 w-full">
        <Link href={entry.href} aria-label={`${entry.action}: ${entry.name}`}>
          {entry.action}
        </Link>
      </Button>
    </li>
  );
}

/** One priority list: each shelf that needs attention appears once. */
export function AlertsPanel({ entries }: { entries: PriorityEntry[] }) {
  return (
    <Card
      id="alerts"
      role="region"
      aria-labelledby="alerts-heading"
      className="min-w-0 scroll-mt-4 gap-4 p-4 text-sm leading-5 shadow-none"
    >
      <h2
        id="alerts-heading"
        className="flex items-baseline justify-between text-lg font-bold leading-6"
      >
        Alerts
        {entries.length > 0 && (
          <span
            aria-hidden="true"
            className="text-sm font-normal text-muted-foreground tabular-nums"
          >
            {entries.length}
          </span>
        )}
      </h2>
      {entries.length ? (
        <ol className="space-y-3" aria-label="Alerts by shelf">
          {entries.map((entry) => (
            <Entry key={entry.shelfId} entry={entry} />
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">No shelves need attention.</p>
      )}
    </Card>
  );
}
