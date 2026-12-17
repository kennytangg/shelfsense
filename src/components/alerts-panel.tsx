"use client";
import Link from "next/link";
import { date } from "./api-client";
import type { ProblemItem, RestockingItem } from "./dashboard-alerts";
import { Status } from "./shelf-ui";
import { Card } from "./ui/card";

const linkClass =
  "inline-flex min-h-11 min-w-11 items-center text-primary underline underline-offset-4";

function RestockingRow({ item }: { item: RestockingItem }) {
  return (
    <li className="grid gap-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 font-bold wrap-anywhere">{item.title}</span>
        <Status status={item.severity} />
      </div>
      <p className="text-muted-foreground">
        {item.firstDetected && <>First seen {date(item.firstDetected)}. </>}
        {item.lastDetected && <>Last seen {date(item.lastDetected)}.</>}
      </p>
      <div>
        <Link
          className={linkClass}
          href={item.href}
          aria-label={`Check stock: ${item.title}`}
        >
          Check stock
        </Link>
      </div>
    </li>
  );
}

function ProblemRow({ item }: { item: ProblemItem }) {
  return (
    <li className="grid gap-1 py-3">
      <span className="min-w-0 font-bold wrap-anywhere">{item.title}</span>
      <p className="text-warning">{item.label}</p>
      {item.detail && (
        <p className="text-muted-foreground wrap-anywhere">{item.detail}</p>
      )}
      <div>
        <Link
          className={linkClass}
          href={item.href}
          aria-label={`Fix: ${item.title}`}
        >
          Fix
        </Link>
      </div>
    </li>
  );
}

interface AlertsPanelProps {
  restocking: RestockingItem[];
  problems: ProblemItem[];
}

/** Restocking alerts first, then photo and setup problems. */
export function AlertsPanel({ restocking, problems }: AlertsPanelProps) {
  return (
    <Card
      id="alerts"
      role="region"
      aria-labelledby="alerts-heading"
      className="min-w-0 scroll-mt-4 gap-4 p-4 text-sm leading-5 shadow-none"
    >
      <h2 id="alerts-heading" className="text-lg font-bold leading-6">
        Alerts
      </h2>
      {!restocking.length && !problems.length && (
        <p className="text-muted-foreground">No shelves need attention.</p>
      )}
      {restocking.length > 0 && (
        <div>
          <h3 className="text-muted-foreground">Restocking</h3>
          <ul className="divide-y" aria-label="Restocking alerts">
            {restocking.map((item) => (
              <RestockingRow key={item.key} item={item} />
            ))}
          </ul>
        </div>
      )}
      {problems.length > 0 && (
        <div>
          <h3 className="text-muted-foreground">Problems</h3>
          <ul className="divide-y" aria-label="Problems">
            {problems.map((item) => (
              <ProblemRow key={`${item.shelfId} ${item.label}`} item={item} />
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
