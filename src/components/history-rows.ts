/** Turns a shelf's checks into history rows with a percentage and the change since the last one. Pure. */

interface Check {
  zone_id: string;
  calibration_version: number;
  classification: string | null;
  occupancy_ratio: number | null;
  snapshot: { settings?: { stocked_coverage?: number | null } | null };
}

export interface HistoryRow<T> {
  analysis: T;
  percent: number | null;
  /** Percentage points since the previous valid check of this zone and setup. */
  change: number | null;
  /** A valid check with nothing earlier to compare with. */
  first: boolean;
}

/** Measured coverage as a whole percentage of the fully stocked photo, capped at 100. */
export function stockedPercent(
  ratio: number | null | undefined,
  fullCoverage: number | null | undefined,
): number | null {
  if (ratio == null || !fullCoverage) return null;
  return Math.min(100, Math.round((ratio / fullCoverage) * 100));
}

const percentOf = (check: Check) =>
  check.classification
    ? stockedPercent(
        check.occupancy_ratio,
        check.snapshot.settings?.stocked_coverage,
      )
    : null;

/** `checks` are newest first, as the API returns them. */
export function historyRows<T extends Check>(
  checks: readonly T[],
): HistoryRow<T>[] {
  return checks.map((analysis, index) => {
    const percent = percentOf(analysis);
    if (!analysis.classification)
      return { analysis, percent, change: null, first: false };
    const previous = checks
      .slice(index + 1)
      .find(
        (older) =>
          older.classification &&
          older.zone_id === analysis.zone_id &&
          older.calibration_version === analysis.calibration_version,
      );
    if (!previous) return { analysis, percent, change: null, first: true };
    const before = percentOf(previous);
    return {
      analysis,
      percent,
      change: percent === null || before === null ? null : percent - before,
      first: false,
    };
  });
}
