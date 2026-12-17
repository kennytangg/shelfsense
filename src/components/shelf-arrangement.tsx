"use client";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, uploadImage, type Shelf, type Zone } from "./api-client";
import { FilePicker } from "./image-upload";
import { Notice, Status } from "./shelf-ui";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

/** What the latest check said about one zone's arrangement. */
function zoneResult(zone: Zone): string {
  // Saving the arrangement photo clears each zone's latest reading.
  const result = zone.current?.placement_result;
  if (!result) return "Not checked since the arrangement photo was saved";
  if (result.status === "Placement review") return "Possible misplaced items";
  if (result.status === "Matches reference")
    return "Matches the arrangement photo";
  return "Too little stock to compare";
}

function ArrangementForm({ shelf }: { shelf: Shelf }) {
  const client = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const save = useMutation({
    mutationFn: () =>
      uploadImage<Shelf>(shelf.id, "placement", file, {
        config: {},
        calibration_version: shelf.calibration_version,
      }),
    onSuccess: () => client.invalidateQueries(),
  });
  return (
    <>
      <p>
        To flag products in the wrong place, save a photo of this shelf fully
        stocked and correctly arranged, taken from the setup position. Each
        check is then compared with it. Check stock again after saving.
      </p>
      <FilePicker
        file={file}
        setFile={setFile}
        disabled={save.isPending}
        prompt="Choose a correctly arranged photo"
        label="Arrangement photo"
        cameraFor="arrangement photo"
      />
      {save.isError && <Notice error>{save.error.message}</Notice>}
      <div>
        <Button
          disabled={!file || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving…" : "Save arrangement photo"}
        </Button>
      </div>
    </>
  );
}

function ArrangementResults({ shelf }: { shelf: Shelf }) {
  const client = useQueryClient();
  const stop = useMutation({
    mutationFn: () =>
      api<Shelf>(`/shelves/${shelf.id}/placement`, { method: "DELETE" }),
    onSuccess: () => client.invalidateQueries(),
  });
  return (
    <>
      <ul className="divide-y text-sm leading-5">
        {shelf.zones.map((zone) => {
          const result = zoneResult(zone);
          return (
            <li
              key={zone.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="min-w-0 wrap-anywhere">{zone.name}</span>
              <Status
                status={
                  result === "Possible misplaced items"
                    ? "Placement review"
                    : result === "Matches the arrangement photo"
                      ? "Matches reference"
                      : "Not checked"
                }
              />
              <span className="w-full text-muted-foreground">{result}</span>
            </li>
          );
        })}
      </ul>
      {stop.isError && <Notice error>{stop.error.message}</Notice>}
      <div>
        <Button
          variant="outline"
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
        >
          Stop checking arrangement
        </Button>
      </div>
    </>
  );
}

/** F10: compares each check with a photo of the shelf arranged correctly. */
export function ShelfArrangement({ shelf }: { shelf: Shelf }) {
  if (!shelf.reference || shelf.setup_outdated) return null;
  return (
    <Card
      id="arrangement"
      role="region"
      aria-labelledby="arrangement-heading"
      className="my-6 scroll-mt-4 gap-4 p-4 text-base leading-6 shadow-none"
    >
      <h2 id="arrangement-heading" className="text-lg font-bold leading-6">
        Product arrangement
      </h2>
      {shelf.placement_reference ? (
        <ArrangementResults shelf={shelf} />
      ) : (
        <ArrangementForm shelf={shelf} />
      )}
    </Card>
  );
}
