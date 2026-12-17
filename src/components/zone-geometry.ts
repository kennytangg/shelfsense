/** Pure helpers for drawing a shelf's monitored zones. The server re-validates everything. */
import type { ROI } from "./api-client";

export type DraftZone = {
  /** Stable key for React; saved zones also carry their server id. */
  key: string;
  id?: string;
  name: string;
  /** Null until the zone has been drawn on the photo. */
  roi: ROI | null;
};

export const MAX_ZONES = 12;
export const WHOLE_PHOTO: ROI = { x: 0, y: 0, width: 1, height: 1 };

const nameKey = (name: string) => name.trim().toLowerCase();

export function nextZoneName(taken: readonly string[], from = 1): string {
  const used = new Set(taken.map(nameKey));
  let n = from;
  while (used.has(`row ${n}`)) n++;
  return `Row ${n}`;
}

function boundingBox(rois: readonly ROI[]): ROI {
  if (!rois.length) return WHOLE_PHOTO;
  const x = Math.min(...rois.map((r) => r.x));
  const y = Math.min(...rois.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...rois.map((r) => r.x + r.width)) - x,
    height: Math.max(...rois.map((r) => r.y + r.height)) - y,
  };
}

/** Replaces the zones with `count` equal rows over the area they currently cover. */
export function splitIntoRows(
  zones: readonly DraftZone[],
  count: number,
): DraftZone[] {
  const area = boundingBox(zones.flatMap((z) => (z.roi ? [z.roi] : [])));
  const edge = (i: number) => area.y + (area.height * i) / count;
  const kept = zones.slice(0, count);
  const names = kept.map((z) => z.name);
  return Array.from({ length: count }, (_, i) => {
    const existing = kept[i];
    const name = existing?.name ?? nextZoneName(names, i + 1);
    if (!existing) names.push(name);
    return {
      key: existing?.key ?? `split-${name}`,
      id: existing?.id,
      name,
      roi: {
        x: area.x,
        y: edge(i),
        width: area.width,
        height: edge(i + 1) - edge(i),
      },
    };
  });
}

const OVERLAP_TOLERANCE = 1e-6;
const overlaps = (a: ROI, b: ROI) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >
    OVERLAP_TOLERANCE &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >
    OVERLAP_TOLERANCE;

/** The first thing that would stop these zones from being saved, in staff wording. */
export function zoneProblem(zones: readonly DraftZone[]): string | null {
  if (zones.some((z) => !z.name.trim())) return "Give every zone a name.";
  if (new Set(zones.map((z) => nameKey(z.name))).size !== zones.length)
    return "Give each zone a different name.";
  const undrawn = zones.find((z) => !z.roi);
  if (undrawn) return `Draw ${undrawn.name} on the photo, or remove it.`;
  for (const [i, zone] of zones.entries())
    for (const other of zones.slice(i + 1))
      if (overlaps(zone.roi!, other.roi!))
        return `${zone.name} and ${other.name} overlap. Move or resize one of them.`;
  return null;
}
