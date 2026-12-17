"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  api,
  date,
  type Comparison,
  type ComparisonPhoto,
  type ZoneComparison,
} from "./api-client";
import { Disclosure } from "./shelf-detail-sections";
import { LoadError, Status } from "./shelf-ui";
import { Card } from "./ui/card";

function percentChange(before: number | null, after: number | null) {
  if (before === null || after === null) return null;
  const points = after - before;
  const change =
    points === 0
      ? "no change"
      : `${points > 0 ? "up" : "down"} ${Math.abs(points)} ${Math.abs(points) === 1 ? "point" : "points"}`;
  return `${before}% → ${after}% of full (${change})`;
}

function ZoneChange({ zone, named }: { zone: ZoneComparison; named: boolean }) {
  const percent =
    zone.before && zone.after
      ? percentChange(zone.before.percent_of_full, zone.after.percent_of_full)
      : null;
  return (
    <li className="grid gap-1 py-2">
      {named && <span className="font-bold wrap-anywhere">{zone.name}</span>}
      {zone.before && zone.after ? (
        <div className="flex flex-wrap items-center gap-2">
          <Status status={zone.before.classification} />
          <span aria-hidden="true">→</span>
          <span className="sr-only">changed to</span>
          <Status status={zone.after.classification} />
          {percent && <span className="text-muted-foreground">{percent}</span>}
        </div>
      ) : (
        <p className="text-muted-foreground">{zone.reason}</p>
      )}
    </li>
  );
}

function Photo({
  photo,
  label,
  overlays = [],
}: {
  photo: ComparisonPhoto;
  label: "Before" | "After";
  overlays?: ZoneComparison[];
}) {
  return (
    <figure className="grid min-w-0 content-start gap-2">
      {/* Natural aspect ratio, so zone rectangles in photo fractions line up. */}
      <div className="relative overflow-hidden rounded-lg bg-muted">
        <img
          className="block h-auto w-full"
          src={photo.url}
          alt={`Shelf photo ${label.toLowerCase()} the change`}
        />
        {overlays.map(
          (zone) =>
            zone.overlay_url &&
            zone.roi && (
              <img
                key={zone.zone_id}
                className="pointer-events-none absolute max-w-none"
                style={{
                  left: `${zone.roi.x * 100}%`,
                  top: `${zone.roi.y * 100}%`,
                  width: `${zone.roi.width * 100}%`,
                  height: `${zone.roi.height * 100}%`,
                }}
                src={zone.overlay_url}
                alt={`Stock changes in ${zone.name}`}
              />
            ),
        )}
      </div>
      <figcaption className="text-sm leading-5 text-muted-foreground">
        {label} · {date(photo.created_at)}
      </figcaption>
    </figure>
  );
}

/** Zones usually share one earlier photo, but a zone that failed in between has an older one. */
function byEarlierPhoto(zones: ZoneComparison[]) {
  const groups = new Map<
    string,
    { photo: ComparisonPhoto; zones: ZoneComparison[] }
  >();
  for (const zone of zones) {
    if (!zone.before) continue;
    const group = groups.get(zone.before.photo.id);
    groups.set(zone.before.photo.id, {
      photo: zone.before.photo,
      zones: [...(group?.zones ?? []), zone],
    });
  }
  return [...groups.values()];
}

function PhotoPairs({
  current,
  zones,
}: {
  current: ComparisonPhoto;
  zones: ZoneComparison[];
}) {
  const [highlight, setHighlight] = useState(true);
  const groups = byEarlierPhoto(zones);
  if (!groups.length) return null;
  const hasOverlay = zones.some((zone) => zone.overlay_url);
  return (
    <>
      {hasOverlay ? (
        <div className="flex flex-wrap items-center gap-x-6 text-sm leading-5">
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={highlight}
              onChange={(e) => setHighlight(e.target.checked)}
            />
            Highlight changes
          </label>
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-sm bg-red-600" aria-hidden="true" />
            Red: stock gone
          </span>
          <span className="flex items-center gap-2">
            <span
              className="size-3 rounded-sm bg-green-600"
              aria-hidden="true"
            />
            Green: stock added
          </span>
        </div>
      ) : (
        <p className="text-sm leading-5 text-muted-foreground">
          Changes can’t be highlighted for these photos, because the earlier one
          was checked before ShelfSense kept that information.
        </p>
      )}
      {groups.map((group) => (
        <div
          key={group.photo.id}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          <Photo photo={group.photo} label="Before" />
          <Photo
            photo={current}
            label="After"
            overlays={highlight ? group.zones : []}
          />
        </div>
      ))}
    </>
  );
}

interface ShelfComparisonProps {
  shelfId: string;
  /** A photo picked from the history; omitted for the latest readable photo. */
  photoId?: string;
}

export function ShelfComparison({ shelfId, photoId }: ShelfComparisonProps) {
  const query = useQuery({
    queryKey: ["shelf", shelfId, "comparison", photoId ?? "latest"],
    queryFn: () =>
      api<Comparison>(
        `/shelves/${shelfId}/comparison${photoId ? `?${new URLSearchParams({ photo: photoId })}` : ""}`,
      ),
  });
  const loaded = !!query.data?.photo;
  useEffect(() => {
    if (loaded && photoId)
      document.getElementById("comparison")?.scrollIntoView();
  }, [loaded, photoId]);
  if (query.isPending) return null;
  if (query.isError && !query.data)
    return (
      <LoadError
        what="the photo comparison"
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  const { photo, zones } = query.data!;
  if (!photo) return null;
  const nothingEarlier = zones.every((zone) => !zone.before);
  // Nothing to offer until there are two photos, unless one was asked for by link.
  if (nothingEarlier && !photoId) return null;
  const reasons = [...new Set(zones.map((zone) => zone.reason))];
  return (
    <Disclosure title="Compare with previous photo" open={!!photoId}>
      <Card
        id="comparison"
        role="region"
        aria-label="Photo comparison"
        className="my-6 scroll-mt-4 gap-4 p-4 text-base leading-6 shadow-none"
      >
        {nothingEarlier && reasons.length === 1 ? (
          <p className="text-sm leading-5 text-muted-foreground">
            {reasons[0]}
          </p>
        ) : (
          <ul className="divide-y text-sm leading-5">
            {zones.map((zone) => (
              <ZoneChange
                key={zone.zone_id}
                zone={zone}
                named={zones.length > 1}
              />
            ))}
          </ul>
        )}
        <PhotoPairs current={photo} zones={zones} />
      </Card>
    </Disclosure>
  );
}
