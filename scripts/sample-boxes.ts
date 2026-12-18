/** Hand-marked item boxes for the sample shelves. Pure, so it can be tested alone. */
import type { ROI } from "../src/server/validation";

/** One photo's boxes as [left, top, right, bottom] pixels of a `width` x `height` photo. */
export type Marked = { width: number; height: number; boxes: number[][] };

const inside = (value: number) => Math.min(1, Math.max(0, value));

/** The marked items whose centre lies in `roi`, in fractions of that zone. */
export function boxesInZone(marked: Marked, roi: ROI): ROI[] {
  return marked.boxes
    .filter(([left, top, right, bottom]) => {
      const x = ((left + right) / 2 / marked.width - roi.x) / roi.width,
        y = ((top + bottom) / 2 / marked.height - roi.y) / roi.height;
      return x >= 0 && x < 1 && y >= 0 && y < 1;
    })
    .map(([left, top, right, bottom]) => {
      const x = inside((left / marked.width - roi.x) / roi.width),
        y = inside((top / marked.height - roi.y) / roi.height);
      return {
        x,
        y,
        width: inside((right / marked.width - roi.x) / roi.width) - x,
        height: inside((bottom / marked.height - roi.y) / roi.height) - y,
      };
    });
}
