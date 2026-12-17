"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Analysis, api, date } from "./api-client";
import { historyRows, type HistoryRow } from "./history-rows";
import { Card } from "./ui/card";
import { LoadError, Status } from "./shelf-ui";

function change(row: HistoryRow<Analysis>) {
  if (row.first) return "First check";
  if (row.change === null) return null;
  if (row.change === 0) return "No change";
  return row.change > 0 ? `Up ${row.change}%` : `Down ${-row.change}%`;
}

function Row({
  row,
  shelfId,
  zoned,
}: {
  row: HistoryRow<Analysis>;
  shelfId: string;
  zoned: boolean;
}) {
  const { analysis } = row;
  const when = date(analysis.created_at);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      {analysis.classification ? (
        <img
          className="h-14 w-20 shrink-0 rounded-md border object-cover"
          src={analysis.input.url}
          alt=""
          loading="lazy"
        />
      ) : (
        <span
          className="h-14 w-20 shrink-0 rounded-md border border-dashed bg-muted"
          aria-hidden="true"
        />
      )}
      <span className="grid min-w-0 flex-1 basis-32 gap-1">
        <span className="font-bold wrap-anywhere">
          {when}
          {zoned && ` · ${analysis.zone_name}`}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {analysis.classification ? change(row) : "Photo could not be checked"}
        </span>
      </span>
      {analysis.classification && (
        <>
          <Status status={analysis.classification} percent={row.percent} />
          <Link
            className="inline-flex min-h-11 min-w-11 items-center text-primary underline underline-offset-4"
            href={`/shelves/${shelfId}?photo=${analysis.input.id}#comparison`}
            aria-label={`Compare photo from ${when}${zoned ? `, ${analysis.zone_name}` : ""}`}
          >
            Compare
          </Link>
        </>
      )}
    </li>
  );
}

/** Newest-first record of checks, so staff can see how a shelf changed. */
export function ShelfHistory({ shelfId }: { shelfId: string }) {
  const query = useQuery({
    queryKey: ["shelf", shelfId, "analyses"],
    queryFn: () => api<Analysis[]>(`/shelves/${shelfId}/analyses?limit=60`),
  });
  if (query.isPending) return null;
  if (query.isError)
    return (
      <LoadError
        what="check history"
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  if (!query.data.length) return null;
  const zoned = new Set(query.data.map((a) => a.zone_id)).size > 1;
  return (
    <Card
      role="region"
      aria-label="Check history"
      className="my-6 gap-4 p-4 text-base leading-6 shadow-none"
    >
      <h2 className="text-lg font-bold leading-6">Check history</h2>
      <ol className="divide-y text-sm leading-5">
        {historyRows(query.data).map((row) => (
          <Row
            key={row.analysis.id}
            row={row}
            shelfId={shelfId}
            zoned={zoned}
          />
        ))}
      </ol>
    </Card>
  );
}
