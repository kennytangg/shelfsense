import { HttpError, settingsSchema, type Settings } from "./validation";
import { ALGORITHM_VERSION, type Detection } from "./shelf-analysis";
import { encodeArea } from "./stocked-area";

/** Below this, the stocked photo is indistinguishable from the empty one. */
export const MIN_STOCKED_COVERAGE = 0.05;

export const STOCKED_TOO_SIMILAR_MESSAGE =
  "The stocked photo looks the same as the empty one. Use a photo of the same shelf fully stocked, from the same position.";

/**
 * Cut-offs as a share of the stocked photo's coverage F (level = coverage / F):
 * Empty below 0.11, Low up to and including 0.30, Full above. The 30% Low line is a
 * product requirement. Empty at 0.11 clears the emptiest real frames seen so far
 * (at most 0.05, a sneaker left on the floor).
 */
export const EMPTY_LEVEL = 0.11;
export const FULL_LEVEL = 0.3;

/** Scales the Empty and Full cut-offs to this shelf's full coverage. */
export function scaleThresholds(
  fullCoverage: number,
): Pick<Settings, "empty_threshold" | "full_threshold" | "stocked_coverage"> {
  if (!Number.isFinite(fullCoverage) || fullCoverage < MIN_STOCKED_COVERAGE)
    throw new HttpError(422, STOCKED_TOO_SIMILAR_MESSAGE);
  const coverage = Math.min(1, fullCoverage);
  return {
    empty_threshold: EMPTY_LEVEL * coverage,
    full_threshold: FULL_LEVEL * coverage,
    stocked_coverage: coverage,
  };
}

/** A zone's settings once its fully stocked photo has been measured. */
export async function calibratedSettings(
  settings: Settings,
  full: Detection,
): Promise<Settings> {
  return settingsSchema.parse({
    ...settings,
    ...scaleThresholds(full.occupancy_ratio ?? NaN),
    stocked_algorithm: ALGORITHM_VERSION,
    stocked_mask: full.mask ? await encodeArea(full.mask) : null,
  });
}

/** Measured coverage as a whole percentage of the fully stocked photo, capped at 100. */
export function percentOfFull(
  ratio: number | null | undefined,
  fullCoverage: number | null | undefined,
): number | null {
  if (ratio == null || !fullCoverage) return null;
  return Math.min(100, Math.round((ratio / fullCoverage) * 100));
}
