"use client";
import { MapPin } from "lucide-react";
import Link from "next/link";
import { date, type OverviewShelf, type OverviewZone } from "./api-client";
import { shelfPresentation } from "./shelf-presentation";
import { Status } from "./shelf-ui";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "./ui/card";

function measurement(zone: OverviewZone) {
  if (!zone.checked_at) return null;
  const when = `Checked ${date(zone.checked_at)}`;
  return when;
}

const badge = (zone: OverviewZone) =>
  zone.classification ??
  (zone.status === "Not checked" ? "Not checked yet" : zone.status);

function ZoneRows({
  zones,
  highlighted,
}: {
  zones: OverviewZone[];
  highlighted: ReadonlySet<string>;
}) {
  return (
    <ul className="divide-y text-sm leading-5" aria-label="Zones">
      {zones.map((zone) => (
        <li
          key={zone.id}
          data-highlighted={highlighted.has(zone.id) || undefined}
          className="-mx-2 grid gap-1 rounded-md px-2 py-2 data-highlighted:bg-danger-background data-highlighted:outline-2 data-highlighted:outline-destructive"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 wrap-anywhere">{zone.name}</span>
            <Status
              status={badge(zone)}
              percent={zone.classification ? zone.percent_of_full : null}
            />
          </div>
          {measurement(zone) && (
            <span className="text-muted-foreground">{measurement(zone)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

interface ShelfCardProps {
  shelf: OverviewShelf;
  /** Zones with an alert raised since the dashboard opened. */
  highlighted: ReadonlySet<string>;
}

export function ShelfCard({ shelf, highlighted }: ShelfCardProps) {
  const presentation = shelfPresentation(shelf);
  const single = shelf.zones.length === 1 ? shelf.zones[0] : null;
  const singleLine = single && measurement(single);
  return (
    <Card
      role="article"
      aria-label={shelf.name}
      data-highlighted={(single && highlighted.has(single.id)) || undefined}
      className={cn(
        "simple-card relative min-w-0 gap-4 shadow-none data-highlighted:outline-2 data-highlighted:outline-destructive",
        presentation.badge === "Empty" && "border-2 border-destructive/50",
        presentation.badge === "Low" && "border-2 border-warning/50",
      )}
    >
      <CardHeader className="gap-2">
        <div className="flex flex-col items-start justify-between gap-3 min-[400px]:flex-row">
          <h2 className="min-w-0 text-lg font-bold leading-6 wrap-anywhere">
            <Link
              className="underline-offset-4 after:absolute after:inset-0 after:rounded-lg hover:underline"
              href={`/shelves/${shelf.id}`}
            >
              {shelf.name}
            </Link>
          </h2>
          {(shelf.zones.length < 2 || presentation.badge !== "Full") && (
            <Status
              status={presentation.badge}
              percent={
                single?.classification === presentation.badge
                  ? single.percent_of_full
                  : null
              }
            />
          )}
        </div>
        <p className="flex items-start gap-1 text-sm leading-5 text-muted-foreground wrap-anywhere">
          <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {shelf.location}
            {shelf.category ? ` · ${shelf.category}` : ""}
            {shelf.demo ? " · Sample shelf" : ""}
          </span>
        </p>
      </CardHeader>
      {(singleLine || shelf.zones.length > 1 || presentation.exception) && (
        <CardContent className="space-y-2">
          {singleLine && (
            <p className="text-sm leading-5 text-muted-foreground">
              {singleLine}
            </p>
          )}
          {shelf.zones.length > 1 && (
            <ZoneRows zones={shelf.zones} highlighted={highlighted} />
          )}
          {presentation.exception && (
            <p className="text-sm leading-5 text-warning">
              {presentation.exception}
            </p>
          )}
        </CardContent>
      )}
      <CardFooter className="relative z-10 mt-auto flex-wrap justify-end gap-2 border-0 bg-transparent pt-0">
        <Button asChild>
          <Link href={presentation.href}>{presentation.action}</Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
