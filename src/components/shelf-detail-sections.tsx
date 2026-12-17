import { ChevronRight } from "lucide-react";
import type { Shelf, Zone } from "./api-client";
import { Status } from "./shelf-ui";

/** "22% stocked", or nothing when the zone has no reading against a full photo. */
function stockedLabel(zone: Zone): string | null {
  const ratio = zone.current?.occupancy_ratio;
  const full = zone.settings.stocked_coverage;
  if (ratio == null || !full) return null;
  return `${Math.min(100, Math.round((ratio / full) * 100))}% stocked`;
}

const badge = (zone: Zone) =>
  zone.current?.classification ??
  (zone.status === "Not checked" ? "Not checked yet" : zone.status);

/** The answer staff came for: each zone's status and how stocked it is. */
export function StockResult({ shelf }: { shelf: Shelf }) {
  if (shelf.zones.length > 1)
    return (
      <ul className="divide-y text-sm leading-5" aria-label="Zones">
        {shelf.zones.map((zone) => (
          <li key={zone.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="min-w-0 flex-1 wrap-anywhere">{zone.name}</span>
            <span className="text-muted-foreground">{stockedLabel(zone)}</span>
            <Status status={badge(zone)} />
          </li>
        ))}
      </ul>
    );
  const zone = shelf.zones[0];
  const label = zone && stockedLabel(zone);
  return label ? (
    <p className="text-sm leading-5 text-muted-foreground">{label}</p>
  ) : null;
}

export function Disclosure({
  title,
  open = false,
  children,
}: {
  title: string;
  open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details className="group my-2" open={open}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        {title}
      </summary>
      {children}
    </details>
  );
}
