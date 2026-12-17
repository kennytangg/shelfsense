"use client";
import type { Shelf, Zone } from "./api-client";
import { Status } from "./shelf-ui";
import { Card } from "./ui/card";

const zoneBadge = (zone: Zone) =>
  zone.current?.classification ??
  (zone.status === "Not checked" ? "Not checked yet" : zone.status);

/** Per-zone results for a shelf that tracks more than one area. */
export function ShelfZones({ shelf }: { shelf: Shelf }) {
  if (shelf.zones.length < 2) return null;
  return (
    <Card
      role="region"
      aria-label="Zones"
      className="my-6 gap-4 p-4 text-base leading-6 shadow-none"
    >
      <h2 className="text-lg font-bold leading-6">Zones</h2>
      <ul className="divide-y text-sm leading-5">
        {shelf.zones.map((zone) => (
          <li
            key={zone.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <span className="min-w-0 wrap-anywhere">{zone.name}</span>
            <Status status={zoneBadge(zone)} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
