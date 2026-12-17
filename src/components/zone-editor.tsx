"use client";
import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { PhotoFrame } from "./photo-frame";
import type { ROI } from "./api-client";
import {
  MAX_ZONES,
  WHOLE_PHOTO,
  nextZoneName,
  splitIntoRows,
  type DraftZone,
} from "./zone-geometry";

const coversPhoto = (roi: ROI) => roi.width > 0.98 && roi.height > 0.98;
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const KEY_STEP = 0.01;
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
};

function nudge(roi: ROI, [dx, dy]: readonly [number, number], resize: boolean) {
  return resize
    ? {
        ...roi,
        width: clamp(roi.width + dx, KEY_STEP, 1 - roi.x),
        height: clamp(roi.height + dy, KEY_STEP, 1 - roi.y),
      }
    : {
        ...roi,
        x: clamp(roi.x + dx, 0, 1 - roi.width),
        y: clamp(roi.y + dy, 0, 1 - roi.height),
      };
}

function point(e: React.PointerEvent<HTMLDivElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
    y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
  };
}

interface ZoneEditorProps {
  preview: string;
  zones: DraftZone[];
  onChange: (zones: DraftZone[]) => void;
  disabled: boolean;
}

/** Draw, name and split the areas of one shelf photo that are each tracked separately. */
export function ZoneEditor({
  preview,
  zones,
  onChange,
  disabled,
}: ZoneEditorProps) {
  const [selectedKey, setSelectedKey] = useState(zones[0]?.key);
  const [rowCount, setRowCount] = useState(3);
  // One box is enough for most shelves; zones open on request.
  const [showZones, setShowZones] = useState(zones.length > 1);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const selected = zones.find((z) => z.key === selectedKey) ?? zones[0];
  const patch = (key: string, changes: Partial<DraftZone>) =>
    onChange(zones.map((z) => (z.key === key ? { ...z, ...changes } : z)));
  const add = () => {
    const zone: DraftZone = {
      key: crypto.randomUUID(),
      name: nextZoneName(
        zones.map((z) => z.name),
        zones.length + 1,
      ),
      roi: null,
    };
    onChange([...zones, zone]);
    setSelectedKey(zone.key);
  };
  const split = () => {
    const next = splitIntoRows(zones, clamp(rowCount || 1, 1, MAX_ZONES));
    onChange(next);
    setSelectedKey(next[0].key);
  };
  return (
    <Card
      role="region"
      className="workflow-panel min-w-0 gap-4 p-4 text-base leading-6 shadow-none"
    >
      <h2 className="text-lg font-bold leading-6">
        3. Draw a box around the shelf
      </h2>
      <p className="text-sm leading-5 text-muted-foreground">
        Drag on the photo. Only what is inside the box counts as stock, so leave
        out the floor, ceiling, windows and lights.
      </p>
      {!preview && <PhotoFrame>Upload an empty photo first.</PhotoFrame>}
      {preview && (
        <>
          <PhotoFrame className="roi-frame [container-type:size]">
            <div
              className="roi-canvas relative w-fit max-w-full touch-none cursor-crosshair select-none"
              tabIndex={0}
              role="group"
              aria-label="Shelf area selection. Arrow keys move; Shift and arrow keys resize."
              onKeyDown={(e) => {
                const step = ARROWS[e.key];
                if (!step || disabled || !selected?.roi) return;
                e.preventDefault();
                patch(selected.key, {
                  roi: nudge(selected.roi, step, e.shiftKey),
                });
              }}
              onPointerDown={(e) => {
                if (disabled) return;
                origin.current = point(e);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!origin.current || !selected) return;
                const end = point(e);
                patch(selected.key, {
                  roi: {
                    x: Math.min(origin.current.x, end.x),
                    y: Math.min(origin.current.y, end.y),
                    width: Math.max(0.001, Math.abs(end.x - origin.current.x)),
                    height: Math.max(0.001, Math.abs(end.y - origin.current.y)),
                  },
                });
              }}
              onPointerUp={() => {
                origin.current = null;
              }}
              onPointerCancel={() => {
                origin.current = null;
              }}
            >
              <img
                className="block h-auto max-h-[100cqh] w-auto max-w-full"
                draggable={false}
                src={preview}
                alt="Setup reference; draw the measurement region"
              />
              {zones.map(
                (zone) =>
                  zone.roi && (
                    <div
                      key={zone.key}
                      className={`pointer-events-none absolute border-2 ${zone.key === selected?.key ? "border-primary bg-primary/15" : "border-dashed border-primary/70"}`}
                      style={{
                        left: `${zone.roi.x * 100}%`,
                        top: `${zone.roi.y * 100}%`,
                        width: `${zone.roi.width * 100}%`,
                        height: `${zone.roi.height * 100}%`,
                      }}
                    >
                      {zones.length > 1 && (
                        <span className="absolute left-0 top-0 max-w-full truncate bg-primary px-1 text-xs text-primary-foreground">
                          {zone.name}
                        </span>
                      )}
                    </div>
                  ),
              )}
            </div>
          </PhotoFrame>
          {zones.some((zone) => zone.roi && coversPhoto(zone.roi)) && (
            <p className="rounded-lg bg-warning-background p-3 text-sm leading-5 text-warning">
              This zone is the whole photo, so check photos will be kept
              uncropped. Outline just the shelf to leave out aisles and
              shoppers.
            </p>
          )}
          {!showZones && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <Button
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  const first = zones[0];
                  onChange([{ ...first, roi: WHOLE_PHOTO }]);
                  setSelectedKey(first.key);
                }}
              >
                Use entire image
              </Button>
              <Button
                variant="link"
                className="min-h-11 px-0"
                onClick={() => setShowZones(true)}
              >
                Split into zones (optional)
              </Button>
            </div>
          )}
          {showZones && (
            <>
              <fieldset className="grid gap-2" disabled={disabled}>
                <legend className="mb-2 text-base font-bold leading-6">
                  Zones
                </legend>
                {zones.map((zone, i) => (
                  <div key={zone.key} className="flex items-center gap-2">
                    <label className="grid min-h-11 min-w-11 place-items-center">
                      <input
                        type="radio"
                        name="selected-zone"
                        className="size-4 accent-primary"
                        aria-label={`Edit ${zone.name || `zone ${i + 1}`} on the photo`}
                        checked={zone.key === selected?.key}
                        onChange={() => setSelectedKey(zone.key)}
                      />
                    </label>
                    <Input
                      aria-label={`Name of zone ${i + 1}`}
                      maxLength={120}
                      value={zone.name}
                      onFocus={() => setSelectedKey(zone.key)}
                      onChange={(e) =>
                        patch(zone.key, { name: e.target.value })
                      }
                    />
                    {zones.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${zone.name || `zone ${i + 1}`}`}
                        onClick={() =>
                          onChange(zones.filter((z) => z.key !== zone.key))
                        }
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </Button>
                    )}
                  </div>
                ))}
                {selected && !selected.roi && (
                  <p className="text-sm leading-5 text-muted-foreground">
                    Drag on the photo to draw {selected.name}.
                  </p>
                )}
              </fieldset>
              <div className="flex flex-wrap items-end gap-2">
                <Label className="grid gap-2 text-sm leading-5">
                  Number of rows
                  <Input
                    type="number"
                    className="w-24"
                    min={1}
                    max={MAX_ZONES}
                    value={rowCount}
                    disabled={disabled}
                    onChange={(e) => setRowCount(Number(e.target.value))}
                  />
                </Label>
                <Button variant="outline" disabled={disabled} onClick={split}>
                  Split into rows
                </Button>
                <Button
                  variant="outline"
                  disabled={disabled || zones.length >= MAX_ZONES}
                  onClick={add}
                >
                  Add zone
                </Button>
                <Button
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    const first = zones[0];
                    onChange([{ ...first, roi: WHOLE_PHOTO }]);
                    setSelectedKey(first.key);
                  }}
                >
                  Use entire image
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </Card>
  );
}
