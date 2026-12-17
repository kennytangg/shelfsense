"use client";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { uploadImage, type Shelf } from "./api-client";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FilePicker } from "./image-upload";
import { Notice } from "./shelf-ui";
import { ZoneEditor } from "./zone-editor";
import { WHOLE_PHOTO, zoneProblem, type DraftZone } from "./zone-geometry";

/** A shelf starts with no area: staff draw it, so ceilings and floors are not read as stock. */
function initialZones(shelf: Shelf): DraftZone[] {
  const drawn = shelf.zones.filter((zone) => zone.roi);
  if (!drawn.length) return [{ key: "first", name: "Row 1", roi: null }];
  const onlyDefault =
    drawn.length === 1 &&
    JSON.stringify(drawn[0].roi) === JSON.stringify(WHOLE_PHOTO);
  return drawn.map((zone) => ({
    key: zone.id,
    id: zone.id,
    name: zone.name,
    roi: onlyDefault ? null : zone.roi,
  }));
}

function missingStep(photos: {
  empty: boolean;
  full: boolean;
  area: boolean;
}): string | null {
  if (!photos.empty) return "Add the empty shelf photo to continue.";
  if (!photos.full) return "Add the full shelf photo to continue.";
  if (!photos.area) return "Draw a box around the shelf to continue.";
  return null;
}

export function CalibrationForm({
  shelf,
  done,
}: {
  shelf: Shelf;
  done: () => void;
}) {
  const client = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [stocked, setStocked] = useState<File | null>(null);
  // Only clears the slot on screen; the saved photo stays until a new setup is saved.
  const [removedSaved, setRemovedSaved] = useState(false);
  const savedUrl = (!removedSaved && shelf.reference?.url) || "";
  const [preview, setPreview] = useState(savedUrl);
  const [zones, setZones] = useState(() => initialZones(shelf));
  useEffect(() => {
    if (!file) {
      setPreview(savedUrl);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, savedUrl]);
  const missing = missingStep({
    empty: !!preview,
    full: !!stocked,
    area: zones.every((zone) => zone.roi),
  });
  const mutation = useMutation({
    mutationFn: async () => {
      if (!stocked)
        throw new Error("Choose a fully stocked photo of the same shelf.");
      if (!file && !shelf.reference)
        throw new Error("Choose an empty reference image first.");
      const problem = zoneProblem(zones);
      if (problem) throw new Error(problem);
      return uploadImage<Shelf>(
        shelf.id,
        "calibration",
        file,
        {
          config: {
            zones: zones.map(({ id, name, roi }) => ({ id, name, roi })),
          },
          ...(file
            ? {}
            : {
                reuse_reference: true,
                expected_version: shelf.calibration_version,
              }),
        },
        stocked,
      );
    },
    onSuccess: async () => {
      await client.invalidateQueries();
      done();
    },
  });
  return (
    <div className="mt-6 grid grid-cols-1 items-start gap-6 md:grid-cols-2">
      <Card
        role="region"
        className="workflow-panel min-w-0 gap-4 p-4 text-base leading-6 shadow-none"
      >
        <h2 className="min-w-0 text-lg font-bold leading-6">1. Empty shelf</h2>
        <p className="text-sm leading-5 text-muted-foreground">
          A photo with nothing on the shelf and no people in view.
        </p>
        <FilePicker
          existingPreview={savedUrl}
          file={file}
          setFile={setFile}
          disabled={mutation.isPending}
          prompt="Choose an empty reference photo"
          cameraFor="empty reference"
        />
        {preview && (
          <Button
            variant="outline"
            disabled={mutation.isPending}
            aria-label="Remove photo of the empty shelf"
            onClick={() => {
              setFile(null);
              setRemovedSaved(true);
            }}
          >
            Remove photo
          </Button>
        )}
      </Card>
      <Card
        role="region"
        className="workflow-panel min-w-0 gap-4 p-4 text-base leading-6 shadow-none"
      >
        <h2 className="min-w-0 text-lg font-bold leading-6">2. Full shelf</h2>
        <p className="text-sm leading-5 text-muted-foreground">
          The same shelf fully stocked, photographed from the same spot.
        </p>
        <FilePicker
          file={stocked}
          setFile={setStocked}
          disabled={mutation.isPending}
          prompt="Choose a fully stocked photo"
          label="Fully stocked photo"
          cameraFor="stocked reference"
        />
        {stocked && (
          <Button
            variant="outline"
            disabled={mutation.isPending}
            aria-label="Remove photo of the full shelf"
            onClick={() => setStocked(null)}
          >
            Remove photo
          </Button>
        )}
      </Card>
      <div className="col-span-full min-w-0">
        {preview && stocked ? (
          <ZoneEditor
            preview={preview}
            zones={zones}
            onChange={(next) => {
              setZones(next);
              mutation.reset();
            }}
            disabled={mutation.isPending}
          />
        ) : (
          <div className="rounded-lg border border-dashed p-4">
            <h2 className="text-lg font-bold leading-6">
              3. Draw a box around the shelf
            </h2>
            <p className="mt-2 text-sm leading-5 text-muted-foreground">
              This opens once both photos are added.
            </p>
          </div>
        )}
      </div>
      <div className="col-span-full flex flex-col items-start gap-4 text-sm [&>button]:max-sm:w-full">
        {shelf.calibration_version > 0 && (
          <Notice>
            Saving setup preserves history and requires a new shelf check.
            Removing a zone closes its restocking alert.
          </Notice>
        )}
        {mutation.isPending && (
          <Notice variant="processing">Saving setup…</Notice>
        )}
        {mutation.isError && <Notice error>{mutation.error.message}</Notice>}
        <Button
          disabled={!!missing || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? "Saving setup…" : "Save setup"}
        </Button>
        {missing && <p className="text-muted-foreground">{missing}</p>}
      </div>
    </div>
  );
}
