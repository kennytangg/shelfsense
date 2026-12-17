import type { ShelfSummaryFields } from "./api-client";
import { shelfPresentation } from "./shelf-presentation";

export const SHELF_STATUSES = ["Empty", "Low", "Full"] as const;
export type ShelfStatus = (typeof SHELF_STATUSES)[number];
export type ShelfFilter = {
  status?: string;
  search?: string;
};

export const isShelfStatus = (
  value: string | undefined,
): value is ShelfStatus =>
  (SHELF_STATUSES as readonly string[]).includes(value ?? "");

const badge = (shelf: ShelfSummaryFields) => shelfPresentation(shelf).badge;
/**
 * A Low or Empty reading counts even without an open task: tasks closed by the
 * former "Report restocked" action were never verified by a new photo.
 */
export const needsRestocking = (shelf: ShelfSummaryFields) =>
  !!shelf.active_alert || ["Low", "Empty"].includes(badge(shelf));

export function summarizeShelves(shelves: readonly ShelfSummaryFields[]) {
  const count = (status: ShelfStatus) =>
    shelves.filter((shelf) => badge(shelf) === status).length;
  return {
    total: shelves.length,
    full: count("Full"),
    low: count("Low"),
    empty: count("Empty"),
  };
}

export function filterShelves<T extends ShelfSummaryFields>(
  shelves: readonly T[],
  filter: ShelfFilter,
): T[] {
  const search = (filter.search ?? "").trim().toLowerCase();
  return shelves.filter((shelf) => {
    if (filter.status && badge(shelf) !== filter.status) return false;
    return (
      !search ||
      `${shelf.name} ${shelf.identifier} ${shelf.location}`
        .toLowerCase()
        .includes(search)
    );
  });
}

const rank = (shelf: ShelfSummaryFields) => {
  const order: Record<string, number> = {
    Empty: 0,
    Low: 1,
    "Not checked yet": 3,
    "Needs setup": 4,
    Full: 5,
  };
  return order[badge(shelf)] ?? 5;
};

/** Most urgent first; ties fall back to name. Returns a new array. */
export const sortByUrgency = <T extends ShelfSummaryFields>(
  shelves: readonly T[],
): T[] =>
  [...shelves].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
