import type { ShelfSummaryFields } from "./api-client";

/** Measurement, task and latest-photo state are independent persisted facts. */
export function shelfPresentation(shelf: ShelfSummaryFields) {
  const measurement = shelf.current?.classification || null;
  const failedPhoto = !!(
    shelf.last_error ||
    (shelf.latest_attempt &&
      shelf.latest_attempt.outcome !== "Valid" &&
      shelf.latest_attempt.id !== shelf.current?.id)
  );
  const badge = !shelf.reference
    ? "Needs setup"
    : measurement || "Not checked yet";
  const needsSetup = !shelf.reference || shelf.setup_outdated;
  const action = !shelf.reference
    ? "Set up shelf"
    : shelf.setup_outdated
      ? "Update setup"
      : "Check stock";
  const href = `/shelves/${shelf.id}/${needsSetup ? "setup" : "check"}`;
  return {
    badge,
    action,
    href,
    exception: shelf.setup_outdated
      ? "Setup needs updating"
      : failedPhoto
        ? "Photo needs review"
        : null,
  };
}
