"use client";
import Link from "next/link";
import { date } from "./api-client";
import type { ProblemItem, RestockingItem } from "./dashboard-alerts";
import { Status } from "./shelf-ui";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { cn } from "@/lib/utils";

function AlertItem({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <li className={cn("grid gap-2 rounded-lg border-2 p-3", className)}>
      {children}
    </li>
  );
}

function RestockingRow({ item }: { item: RestockingItem }) {
  return (
    <AlertItem
      className={
        item.severity === "Empty"
          ? "border-destructive/50 bg-danger-background/40"
          : "border-warning/50 bg-warning-background/40"
      }
    >
      <div>
        <Status status={item.severity} percent={item.percent} />
      </div>
      <p className="min-w-0 text-base font-bold leading-6 wrap-anywhere">
        {item.title}
      </p>
      {item.firstDetected ? (
        <p className="text-muted-foreground">
          Since {date(item.firstDetected)}
        </p>
      ) : (
        item.lastDetected && (
          <p className="text-muted-foreground">
            Last seen {date(item.lastDetected)}
          </p>
        )
      )}
      <Button asChild className="min-h-11 w-full">
        <Link href={item.href} aria-label={`Check stock: ${item.title}`}>
          Check stock
        </Link>
      </Button>
    </AlertItem>
  );
}

function ProblemRow({ item }: { item: ProblemItem }) {
  return (
    <AlertItem className="border-border bg-background">
      <p className="min-w-0 text-base font-bold leading-6 wrap-anywhere">
        {item.title}
      </p>
      <p className="text-warning">{item.label}</p>
      {item.detail && (
        <p className="text-muted-foreground wrap-anywhere">{item.detail}</p>
      )}
      <Button asChild variant="outline" className="min-h-11 w-full">
        <Link href={item.href} aria-label={`Fix: ${item.title}`}>
          Fix
        </Link>
      </Button>
    </AlertItem>
  );
}

function Group({
  title,
  label,
  count,
  children,
}: {
  title: string;
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  if (!count) return null;
  return (
    <div className="space-y-3 not-first:border-t not-first:pt-4">
      <h3 className="flex items-baseline justify-between text-sm font-bold">
        {title}
        <span className="font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      </h3>
      <ul className="space-y-3" aria-label={label}>
        {children}
      </ul>
    </div>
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
      {(restocking.length > 0 || problems.length > 0) && (
        <div className="space-y-4">
          <Group
            title="Needs restocking"
            label="Restocking alerts"
            count={restocking.length}
          >
            {restocking.map((item) => (
              <RestockingRow key={item.key} item={item} />
            ))}
          </Group>
          <Group title="Problems" label="Problems" count={problems.length}>
            {problems.map((item) => (
              <ProblemRow key={`${item.shelfId} ${item.label}`} item={item} />
            ))}
          </Group>
        </div>
      )}
    </Card>
  );
}
