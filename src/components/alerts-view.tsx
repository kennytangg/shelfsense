"use client";
import { useQuery } from "@tanstack/react-query";
import {
  Bell,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import {
  age,
  alertRows,
  type AlertRow,
  type ResolvedAlert,
} from "./alert-rows";
import { api } from "./api-client";
import type { AlertTab } from "./alert-rows";
import { ShelvesSkeleton } from "./shelf-skeleton";
import { LoadError, Notice, Status } from "./shelf-ui";
import { Badge } from "./ui/badge";
import { Card } from "./ui/card";
import { useOverview } from "./use-overview";

const TABS = [
  { id: "open", label: "Open", empty: "No shelves need restocking." },
  { id: "empty", label: "Empty", empty: "No shelves are empty." },
  { id: "low", label: "Low stock", empty: "No shelves are low on stock." },
  { id: "resolved", label: "Resolved", empty: "No alerts resolved yet." },
  { id: "review", label: "Needs review", empty: "Nothing needs review." },
] as const;

const CARDS: { id: AlertTab; label: string; hint: string; icon: LucideIcon }[] =
  [
    { id: "open", label: "Open alerts", hint: "Low or empty now", icon: Bell },
    { id: "empty", label: "Empty", hint: "Restock first", icon: CircleAlert },
    {
      id: "low",
      label: "Low stock",
      hint: "Restock soon",
      icon: TriangleAlert,
    },
    {
      id: "resolved",
      label: "Resolved",
      hint: "Closed by a photo",
      icon: CheckCircle2,
    },
  ];

const href = (tab: AlertTab) =>
  tab === "open" ? "/alerts" : `/alerts?show=${tab}`;

export function Row({ row, now }: { row: AlertRow; now: number }) {
  return (
    <li>
      <Link
        href={row.href}
        className="-mx-2 flex min-h-16 items-center gap-3 rounded-lg px-2 py-3 hover:bg-secondary/60"
      >
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 font-bold wrap-anywhere">{row.title}</span>
            {row.badge && <Status status={row.badge} percent={row.percent} />}
            {row.sample && <Badge variant="outline">Sample</Badge>}
          </span>
          <span className="text-muted-foreground wrap-anywhere">
            {row.note ? `${row.note} · ${row.location}` : row.location}
          </span>
        </span>
        {row.at && (
          <time
            dateTime={row.at}
            className="shrink-0 text-muted-foreground tabular-nums"
          >
            {age(row.at, now)}
          </time>
        )}
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  );
}

function AlertList({
  tab,
  rows,
  counts,
  now,
}: {
  tab: AlertTab;
  rows: AlertRow[];
  counts: Record<AlertTab, number>;
  now: number;
}) {
  const current = TABS.find((item) => item.id === tab)!;
  return (
    <Card className="min-w-0 gap-2 p-4 text-sm leading-5 shadow-none sm:p-5">
      <nav aria-label="Alert filters" className="flex flex-wrap gap-1">
        {TABS.map((item) => (
          <Link
            key={item.id}
            href={href(item.id)}
            scroll={false}
            aria-current={item.id === tab}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-muted-foreground aria-[current=true]:bg-secondary aria-[current=true]:font-bold aria-[current=true]:text-foreground"
          >
            {item.label}
            <span className="tabular-nums">{counts[item.id]}</span>
          </Link>
        ))}
      </nav>
      {rows.length ? (
        <ol className="divide-y" aria-label="Alerts by shelf">
          {rows.map((row) => (
            <Row key={row.key} row={row} now={now} />
          ))}
        </ol>
      ) : (
        <p className="py-6 text-muted-foreground">{current.empty}</p>
      )}
    </Card>
  );
}

export function AlertsView({ tab }: { tab: AlertTab }) {
  const overview = useOverview({ live: true });
  const resolved = useQuery({
    queryKey: ["alerts", "Resolved"],
    queryFn: () => api<ResolvedAlert[]>("/alerts?state=Resolved"),
    refetchInterval: 5000,
  });
  const failed = overview.error ?? resolved.error;
  const loaded = !!overview.data && !!resolved.data;
  return (
    <>
      <h1 className="text-[1.75rem] leading-tight tracking-tight">Alerts</h1>
      <p className="mt-2 text-sm leading-5 text-muted-foreground">
        Shelves that are low or empty. Open one to see its photo.
      </p>
      {loaded && failed && (
        <Notice variant="warning">
          Can’t reach ShelfSense right now. Showing the last update; this page
          keeps trying.
        </Notice>
      )}
      {!loaded && !failed && <ShelvesSkeleton />}
      {!loaded && failed && (
        <LoadError
          what="alerts"
          error={failed}
          onRetry={() => {
            overview.refetch();
            resolved.refetch();
          }}
        />
      )}
      {loaded && (
        <Loaded
          tab={tab}
          rows={alertRows(overview.data.shelves, resolved.data)}
          now={Math.max(overview.dataUpdatedAt, resolved.dataUpdatedAt)}
        />
      )}
    </>
  );
}

function Loaded({
  tab,
  rows,
  now,
}: {
  tab: AlertTab;
  rows: ReturnType<typeof alertRows>;
  now: number;
}) {
  const counts = {
    open: rows.open.length,
    empty: rows.empty.length,
    low: rows.low.length,
    resolved: rows.resolved.length,
    review: rows.review.length,
  };
  return (
    <>
      <ul
        className="my-6 grid grid-cols-2 gap-3 xl:grid-cols-4"
        aria-label="Alert summary"
      >
        {CARDS.map(({ id, label, hint, icon: Icon }) => (
          <li key={id}>
            <Link
              href={href(id)}
              scroll={false}
              className="grid h-full gap-2 rounded-lg border bg-card p-4 text-sm leading-5 hover:border-primary/40"
            >
              <span className="flex items-start justify-between gap-2">
                {label}
                <span className="rounded-md bg-secondary p-1.5 text-muted-foreground">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
              </span>
              <span className="text-3xl tabular-nums">{counts[id]}</span>
              <span className="text-muted-foreground">{hint}</span>
            </Link>
          </li>
        ))}
      </ul>
      <AlertList tab={tab} rows={rows[tab]} counts={counts} now={now} />
    </>
  );
}
