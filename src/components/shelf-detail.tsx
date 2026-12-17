"use client";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { DeleteShelf } from "./delete-shelf";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "./ui/dropdown-menu";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, Shelf, date } from "./api-client";
import { ShelfHeader, ShelfAction } from "./workflow-navigation";
import { ShelfPageSkeleton } from "./shelf-skeleton";
import { LoadError, Notice, OUTDATED_SETUP, Status } from "./shelf-ui";
import { shelfPresentation } from "./shelf-presentation";
import { needsRestocking } from "./shelf-summary";
import { ShelfHistory } from "./shelf-history";
import { Disclosure, StockResult, zonePercent } from "./shelf-detail-sections";
import { ShelfComparison } from "./shelf-comparison";
import { ShelfArrangement } from "./shelf-arrangement";
import { ShelfResultPhoto } from "./shelf-result-photo";

const GENERIC_PHOTO_FAILURE =
  "The latest photo could not be checked. Retake it from the reference position with matching framing and lighting.";

/** The specific reasons the latest photo was not accepted, without repeats. */
const failureReasons = (shelf: Shelf) => [
  ...new Set(
    [shelf.last_error, ...(shelf.latest_attempt?.warnings || [])].filter(
      (reason): reason is string => !!reason,
    ),
  ),
];

export function ShelfDetail({
  id,
  duplicate = false,
  arrangement = false,
  photoId,
}: {
  id: string;
  duplicate?: boolean;
  /** Misplaced-item checking was opened from the menu or an alert. */
  arrangement?: boolean;
  /** A photo picked from the history to compare with its predecessor. */
  photoId?: string;
}) {
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const query = useQuery({
    queryKey: ["shelf", id],
    queryFn: () => api<Shelf>(`/shelves/${id}`),
  });
  const shelf = query.data;
  const outdated = !!shelf?.setup_outdated;
  const failed = !!shelf && !outdated && !!shelfPresentation(shelf).exception;
  return (
    <>
      {query.isPending && <ShelfPageSkeleton />}
      {query.isError && (
        <LoadError
          what="this shelf"
          error={query.error}
          onRetry={() => query.refetch()}
        />
      )}
      {shelf && (
        <>
          <ShelfHeader title={shelf.name} shelf={shelf}>
            <ShelfAction shelf={shelf} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={menuTrigger}
                  variant="ghost"
                  size="icon"
                  aria-label="Shelf actions"
                >
                  <MoreHorizontal className="size-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link href={`/shelves/${id}/setup`}>Change setup</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href={`/shelves/${id}?arrangement=1`}>
                    Misplaced items
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setConfirmDelete(true)}
                >
                  <Trash2 aria-hidden="true" /> Delete shelf
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ShelfHeader>
          <DeleteShelf
            shelf={shelf}
            redirect
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            returnFocus={menuTrigger}
          />
          {duplicate && (
            <Notice variant="success">
              This photo was already checked. Showing the earlier result.
            </Notice>
          )}
          {outdated && <Notice error>{OUTDATED_SETUP}</Notice>}
          {failed && (
            <Notice error>
              {failureReasons(shelf).join(" ") || GENERIC_PHOTO_FAILURE}
            </Notice>
          )}
          {needsRestocking(shelf) && (
            <p className="my-6" id="restocking">
              This shelf needs restocking.
            </p>
          )}
          <Card
            role="region"
            className="my-6 gap-4 p-4 text-base leading-6 shadow-none"
          >
            <div className="flex flex-col items-start justify-between gap-3 min-[400px]:flex-row">
              <div>
                <h2 className="text-lg font-bold leading-6">
                  {failed
                    ? shelf.current
                      ? "Previous valid result"
                      : "No valid result"
                    : "Latest result"}
                </h2>
                {shelf.current && (
                  <p className="text-sm leading-5 text-muted-foreground">
                    Last checked {date(shelf.current.created_at)}
                  </p>
                )}
              </div>
              <Status
                percent={
                  shelf.zones.length === 1 ? zonePercent(shelf.zones[0]) : null
                }
                status={
                  shelf.current
                    ? shelf.current.classification || shelf.status
                    : shelf.reference
                      ? "Not checked yet"
                      : "Needs setup"
                }
              />
            </div>
            {shelf.current && <StockResult shelf={shelf} />}
            {shelf.current && (
              <ShelfResultPhoto shelfId={id} photo={shelf.current.input} />
            )}
            {!shelf.current && (
              <p>
                {shelf.reference
                  ? "Submit a current photo to see the shelf status."
                  : "Set up this shelf with an empty photo to begin."}
              </p>
            )}
          </Card>
          {arrangement && <ShelfArrangement shelf={shelf} />}
          {shelf.current && (
            <Disclosure
              key={photoId ?? "latest"}
              title="Compare with previous photo"
              open={!!photoId}
            >
              <ShelfComparison shelfId={id} photoId={photoId} />
            </Disclosure>
          )}
          {(shelf.current || shelf.last_attempt_at) && (
            <Disclosure title="History">
              <ShelfHistory shelfId={id} />
            </Disclosure>
          )}
        </>
      )}
    </>
  );
}
