/** Scores the detector per zone against hand-counted retail photos. Used by scripts/eval.ts. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { decode, detect } from "../src/server/shelf-analysis";
import {
  EMPTY_LEVEL,
  FULL_LEVEL,
  scaleThresholds,
} from "../src/server/stocked-thresholds";
import { roiSchema, settingsSchema } from "../src/server/validation";

export type Label = "Empty" | "Low" | "Full";
type Predicted = Label | "Review";

/** Item share and visible coverage differ a little, so labels keep clear of the cut-offs. */
const BOUNDARY_MARGIN = 0.05;
export const MINIMUMS = { sets: 3, images: 20, total: 60 };

export function labelFor(present: number, full: number): Label {
  const share = present / full;
  for (const cutoff of [EMPTY_LEVEL, FULL_LEVEL])
    if (Math.abs(share - cutoff) < BOUNDARY_MARGIN - 1e-9)
      throw Error(
        `${present} of ${full} items is ${Math.round(share * 100)}%, too close to the ${Math.round(cutoff * 100)}% cut-off; add or remove items and retake the photo`,
      );
  if (share < EMPTY_LEVEL) return "Empty";
  return share <= FULL_LEVEL ? "Low" : "Full";
}

const fileName = z
  .string()
  .regex(
    /^(?!.*\.\.)[\w.-]+(\/[\w.-]+)*$/,
    "must be a path inside the retail folder",
  );
const setSchema = z
  .object({
    name: z.string().min(1),
    reference: fileName,
    stocked: fileName,
    zones: z
      .array(
        z.object({
          name: z.string().min(1),
          roi: roiSchema,
          items_full: z.number().int().positive(),
        }),
      )
      .min(1),
    frames: z
      .array(
        z.object({
          file: fileName,
          items: z.record(z.string(), z.number().int().min(0)),
        }),
      )
      .min(1),
  })
  .superRefine((set, ctx) => {
    for (const frame of set.frames)
      for (const zone of set.zones) {
        const where = `${set.name} / ${frame.file} / ${zone.name}`;
        const present = frame.items[zone.name];
        let message: string | null = null;
        if (present === undefined) message = "no item count";
        else if (present > zone.items_full)
          message = `${present} items counted, but the full zone holds only ${zone.items_full}`;
        else
          try {
            labelFor(present, zone.items_full);
          } catch (e) {
            message = (e as Error).message;
          }
        if (message)
          ctx.addIssue({ code: "custom", message: `${where}: ${message}` });
      }
  });
const manifestSchema = z.object({ sets: z.array(setSchema).min(1) });
export type Manifest = z.infer<typeof manifestSchema>;

export function parseManifest(input: unknown): Manifest {
  const parsed = manifestSchema.safeParse(input);
  if (!parsed.success) throw Error(z.prettifyError(parsed.error));
  return parsed.data;
}

type Scored = {
  where: string;
  expected: Label;
  predicted: Predicted;
  detail: string;
};

async function scoreSet(
  set: Manifest["sets"][number],
  folder: string,
): Promise<Scored[]> {
  const load = async (file: string) =>
    decode(await readFile(join(folder, file)));
  const reference = await load(set.reference);
  const stocked = await load(set.stocked);
  const zones = [];
  for (const zone of set.zones) {
    const full = await detect(
      reference,
      stocked,
      zone.roi,
      settingsSchema.parse({}),
      { overlay: false, exclude: set.zones.map((z) => z.roi) },
    );
    if (full.outcome !== "Valid" || full.occupancy_ratio === null)
      throw Error(
        `${set.name} / ${zone.name}: stocked photo unusable: ${full.warnings.join("; ")}`,
      );
    const settings = settingsSchema.parse(
      scaleThresholds(full.occupancy_ratio),
    );
    zones.push({ ...zone, settings });
  }
  const scored: Scored[] = [];
  for (const frame of set.frames) {
    const photo = await load(frame.file);
    for (const zone of zones) {
      const result = await detect(reference, photo, zone.roi, zone.settings, {
        overlay: false,
        exclude: set.zones.map((z) => z.roi),
      });
      const level =
        result.occupancy_ratio === null
          ? null
          : result.occupancy_ratio / zone.settings.stocked_coverage!;
      scored.push({
        where: `${set.name} / ${frame.file} / ${zone.name}`,
        expected: labelFor(frame.items[zone.name], zone.items_full),
        predicted:
          result.outcome === "Valid"
            ? (result.classification as Label)
            : "Review",
        detail:
          level === null
            ? result.warnings.join("; ")
            : `measured ${Math.round(level * 100)}% of full`,
      });
    }
  }
  return scored;
}

const emptyRow = () => ({ Empty: 0, Low: 0, Full: 0, Review: 0 });

export async function evaluate(manifest: Manifest, folder: string) {
  const scored: Scored[] = [];
  for (const set of manifest.sets)
    scored.push(...(await scoreSet(set, folder)));
  const matrix = { Empty: emptyRow(), Low: emptyRow(), Full: emptyRow() };
  for (const s of scored) matrix[s.expected][s.predicted] += 1;
  const misses = scored.filter((s) => s.expected !== s.predicted);
  const correct = scored.length - misses.length;
  return {
    sets: manifest.sets.length,
    images: manifest.sets.reduce((n, set) => n + set.frames.length, 0),
    total: scored.length,
    correct,
    accuracy: correct / scored.length,
    matrix,
    misses,
  };
}

export function shortfalls(counts: typeof MINIMUMS): string[] {
  const names = {
    sets: "shelf setups",
    images: "scored photos",
    total: "scored zones",
  };
  return (Object.keys(MINIMUMS) as (keyof typeof MINIMUMS)[])
    .filter((key) => counts[key] < MINIMUMS[key])
    .map(
      (key) => `${counts[key]} ${names[key]}; need at least ${MINIMUMS[key]}`,
    );
}
