/** The dashboard's polled view: statuses and alerts only, no photos or calibration data. */
import "server-only";
import { listShelves } from "./shelves";
import { percentOfFull } from "./stocked-thresholds";

// Drizzle returns timestamps as PostgreSQL text, which browsers need not parse.
const iso = (value: unknown) => new Date(value as string | Date).toISOString();

type ShelfView = Awaited<ReturnType<typeof listShelves>>[number];
type ZoneView = ShelfView["zones"][number];

function zoneSummary(zone: ZoneView) {
  const alert = zone.active_alert;
  return {
    id: zone.id,
    name: zone.name,
    status: zone.status,
    classification: (zone.current?.classification as string | null) ?? null,
    percent_of_full: percentOfFull(
      zone.current?.occupancy_ratio as number | undefined,
      zone.settings.stocked_coverage,
    ),
    checked_at: zone.current ? iso(zone.current.created_at) : null,
    /** The latest check found products out of their arranged places (F10). */
    misplaced: zone.current?.placement_result?.status === "Placement review",
    active_alert: alert
      ? {
          id: alert.id as string,
          severity: alert.severity,
          first_detected_at: iso(alert.first_detected_at),
          last_detected_at: iso(alert.last_detected_at),
        }
      : null,
  };
}

function shelfSummary(shelf: ShelfView) {
  return {
    id: shelf.id,
    identifier: shelf.identifier,
    name: shelf.name,
    location: shelf.location,
    category: shelf.category,
    demo: shelf.demo,
    reference: shelf.reference ? { id: shelf.reference.id } : null,
    setup_outdated: shelf.setup_outdated,
    last_error: shelf.last_error,
    current: shelf.current
      ? { id: shelf.current.id, classification: shelf.current.classification }
      : null,
    latest_attempt: shelf.latest_attempt
      ? { id: shelf.latest_attempt.id, outcome: shelf.latest_attempt.outcome }
      : null,
    active_alert: shelf.active_alert ? { id: shelf.active_alert.id } : null,
    zones: shelf.zones.map(zoneSummary),
  };
}

export async function overview() {
  const shelves = await listShelves();
  const analysed = shelves.flatMap((shelf) =>
    shelf.zones.flatMap((zone) =>
      zone.latest_attempt
        ? [Date.parse(iso(zone.latest_attempt.created_at))]
        : [],
    ),
  );
  return {
    last_analysis_at: analysed.length ? new Date(Math.max(...analysed)) : null,
    shelves: shelves.map(shelfSummary),
  };
}
