"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { date } from "./api-client";
import { AlertToast } from "./alert-toast";
import { AlertsPanel } from "./alerts-panel";
import {
  priorityList,
  problemItems,
  restockingItems,
} from "./dashboard-alerts";
import { ShelfCard } from "./shelf-card";
import { ShelvesSkeleton } from "./shelf-skeleton";
import {
  filterShelves,
  sortByUrgency,
  summarizeShelves,
} from "./shelf-summary";
import { LoadError, Notice } from "./shelf-ui";
import { Button } from "./ui/button";
import { useNewAlerts } from "./use-new-alerts";
import { useNewProblems } from "./use-new-problems";
import { useOverview } from "./use-overview";

/** Search only earns its space once the list is long enough to scan slowly. */
export const SEARCH_MIN_SHELVES = 8;

/** Alerts load after the page does, so the browser cannot scroll to #alerts by itself. */
function useScrollToAlerts(loaded: boolean) {
  useEffect(() => {
    if (loaded && window.location.hash === "#alerts")
      document.getElementById("alerts")?.scrollIntoView();
  }, [loaded]);
}

function StatusTiles({
  counts,
  status,
}: {
  counts: ReturnType<typeof summarizeShelves>;
  status: string;
}) {
  const stats: [string, number][] = [
    ["Empty", counts.empty],
    ["Low", counts.low],
    ["Full", counts.full],
  ];
  return (
    <ul className="my-6 grid grid-cols-3 gap-3" aria-label="Stock summary">
      {stats.map(([label, count]) => (
        <li key={label}>
          <Link
            className="block rounded-lg border p-3 text-sm leading-5 aria-[current=true]:border-primary aria-[current=true]:font-bold"
            href={status === label ? "/" : `/?status=${label}`}
            aria-current={status === label}
          >
            <span className="block text-2xl tabular-nums">{count}</span>
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function DashboardView({ status = "" }: { status?: string }) {
  const query = useOverview({ live: true });
  const [search, setSearch] = useState("");
  const data = query.data;
  const loaded = !!data;
  const shelves = useMemo(() => data?.shelves ?? [], [data]);
  const restocking = useMemo(() => restockingItems(shelves), [shelves]);
  const problems = useMemo(() => problemItems(shelves), [shelves]);
  const { fresh, dismiss } = useNewAlerts(restocking, loaded);
  const { fresh: freshProblems, dismiss: dismissProblems } = useNewProblems(
    problems,
    loaded,
  );
  useScrollToAlerts(loaded);
  const highlighted = new Set(fresh.map((item) => item.zoneId));
  const summary = summarizeShelves(shelves);
  const visible = sortByUrgency(filterShelves(shelves, { status, search }));
  const hasShelves = summary.total > 0;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[1.75rem] leading-tight tracking-tight">Shelves</h1>
        {!(loaded && !hasShelves) && (
          <Button asChild>
            <Link href="/shelves/new">Add shelf</Link>
          </Button>
        )}
      </div>
      {loaded && (
        <p className="mt-3 text-sm leading-5 text-muted-foreground">
          {data.last_analysis_at ? (
            <>
              Last analysis:{" "}
              <time dateTime={data.last_analysis_at}>
                {date(data.last_analysis_at)}
              </time>
            </>
          ) : (
            "No photos analysed yet."
          )}
        </p>
      )}
      {loaded && query.isError && (
        <Notice variant="warning">
          Can’t reach ShelfSense right now. Showing the last update; this page
          keeps trying.
        </Notice>
      )}
      {query.isPending && <ShelvesSkeleton />}
      {!loaded && query.isError && (
        <LoadError
          what="shelves"
          error={query.error}
          onRetry={() => query.refetch()}
        />
      )}
      {loaded && !hasShelves && (
        <Notice>
          <p>
            Add your first shelf, then set it up with an empty reference photo.
          </p>
          <Link href="/shelves/new">Add shelf</Link>
        </Notice>
      )}
      {loaded && hasShelves && (
        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 lg:order-last">
            <AlertsPanel
              entries={priorityList(shelves, restocking, problems)}
            />
          </div>
          <div className="min-w-0 [&>ul:first-child]:mt-0">
            <StatusTiles counts={summary} status={status} />
            {summary.total >= SEARCH_MIN_SHELVES && (
              <input
                type="search"
                aria-label="Search shelves"
                placeholder="Search name or location"
                className="mb-6 min-h-11 w-full rounded-lg border bg-background px-3 text-sm sm:w-64"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            {!visible.length && (
              <Notice>
                No shelves match the current filters.{" "}
                <Link href="/">Show all shelves</Link>
              </Notice>
            )}
            <div className="shelf-list grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
              {visible.map((shelf) => (
                <ShelfCard
                  key={shelf.id}
                  shelf={shelf}
                  highlighted={highlighted}
                />
              ))}
            </div>
          </div>
        </div>
      )}
      <AlertToast
        items={fresh}
        problems={freshProblems}
        onDismiss={() => {
          dismiss();
          dismissProblems();
        }}
      />
    </>
  );
}
