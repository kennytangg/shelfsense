import { randomUUID } from "node:crypto";
import { z } from "zod";
export const roiSchema = z
  .object({
    x: z.number().min(0).lt(1).default(0),
    y: z.number().min(0).lt(1).default(0),
    width: z.number().gt(0).max(1).default(1),
    height: z.number().gt(0).max(1).default(1),
  })
  .refine(
    (r) => r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001,
    "ROI must fit inside the image",
  );
export const DEFAULT_EMPTY_THRESHOLD = 0.11;
export const DEFAULT_FULL_THRESHOLD = 0.3;
export const settingsSchema = z
  .object({
    difference_threshold: z.number().min(5).max(150).default(28),
    processing_width: z.number().int().min(128).max(1024).default(640),
    morphology_size: z.number().int().min(1).max(9).default(3),
    min_component_pixels: z.number().int().min(0).max(2000).default(40),
    empty_threshold: z.number().gt(0).lt(1).default(DEFAULT_EMPTY_THRESHOLD),
    full_threshold: z.number().gt(0).lt(1).default(DEFAULT_FULL_THRESHOLD),
    // Coverage of the fully stocked photo this shelf was calibrated from, if any.
    stocked_coverage: z.number().gt(0).max(1).nullable().default(null),
    // Algorithm version that measured stocked_coverage; thresholds from another one are stale.
    stocked_algorithm: z.string().max(60).nullable().default(null),
    // Where products belong: a base64 PNG mask taken from the fully stocked photo.
    stocked_mask: z.string().max(1_000_000).nullable().default(null),
  })
  .refine(
    (s) => s.empty_threshold < s.full_threshold && s.morphology_size % 2 === 1,
    "Thresholds must be ordered and morphology size odd",
  );
export const placementSchema = z.object({
  appearance_distance: z.number().min(5).max(150).default(35),
  mismatch_threshold: z.number().gt(0).lt(1).default(0.18),
  min_shared_ratio: z.number().gt(0).lt(1).default(0.05),
});
export const MAX_ZONES = 12;
// Zones may share an edge; rounding in the browser can nudge that edge slightly.
const OVERLAP_TOLERANCE = 1e-6;
const overlaps = (a: ROI, b: ROI) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >
    OVERLAP_TOLERANCE &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >
    OVERLAP_TOLERANCE;
const zoneSchema = z.object({
  id: z.string().max(36).optional(),
  name: z.string().trim().min(1, "Give every zone a name.").max(120),
  roi: roiSchema,
});
const zonesSchema = z
  .array(zoneSchema)
  .min(1, "Add at least one zone.")
  .max(MAX_ZONES, `Use at most ${MAX_ZONES} zones.`)
  .superRefine((zones, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const names = zones.map((zone) => zone.name.toLowerCase());
    if (new Set(names).size !== names.length)
      fail("Give each zone a different name.");
    const ids = zones.flatMap((zone) => (zone.id ? [zone.id] : []));
    if (new Set(ids).size !== ids.length) fail("A zone is listed twice.");
    zones.forEach((zone, i) => {
      for (const other of zones.slice(i + 1))
        if (overlaps(zone.roi, other.roi))
          fail(
            `${zone.name} and ${other.name} overlap. Move or resize one of them.`,
          );
    });
  });
/** `roi` alone is shorthand for a shelf with a single zone. */
export const calibrationSchema = z
  .object({
    roi: roiSchema.optional(),
    zones: zonesSchema.optional(),
    settings: settingsSchema.prefault({}),
  })
  .refine(
    (c) => !!c.roi !== !!c.zones,
    "Send either a monitored area or a list of zones.",
  );
export const shelfSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/)
    .default(() => `shelf-${randomUUID().slice(0, 24)}`),
  name: z.string().trim().min(1).max(120),
  location: z.string().trim().min(1).max(120),
  category: z.string().trim().max(120).nullable().optional().default(null),
});
export type CalibrationConfig = z.infer<typeof calibrationSchema>;
export type ROI = z.infer<typeof roiSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type PlacementSettings = z.infer<typeof placementSchema>;
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
