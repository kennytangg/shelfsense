"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Analysis, api, date } from "./api-client";
import { Card } from "./ui/card";
import { LoadError, Status } from "./shelf-ui";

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
        {query.data.map((analysis) => (
          <li
            key={analysis.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <span className="min-w-0 wrap-anywhere">
              {date(analysis.created_at)}
              {zoned && ` · ${analysis.zone_name}`}
            </span>
            {analysis.classification ? (
              <span className="flex items-center gap-3">
                <Status status={analysis.classification} />
                <Link
                  className="inline-flex min-h-11 min-w-11 items-center text-primary underline underline-offset-4"
                  href={`/shelves/${shelfId}?photo=${analysis.input.id}#comparison`}
                  aria-label={`Compare photo from ${date(analysis.created_at)}${zoned ? `, ${analysis.zone_name}` : ""}`}
                >
                  Compare
                </Link>
              </span>
            ) : (
              <span className="text-muted-foreground">
                Photo could not be checked
              </span>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
