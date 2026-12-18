"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Asset, type ROI } from "./api-client";

type DetectedItems = {
  photo_id: string | null;
  boxes: ROI[];
  marked_by_hand: boolean;
};

function caption(data: DetectedItems | undefined, isError: boolean) {
  if (isError) return "Could not load the detected items. Try again.";
  if (!data) return "Finding items…";
  if (!data.boxes.length) return "No items detected in this photo.";
  if (data.marked_by_hand)
    return "Sample shelf: each box is one item, marked by hand.";
  return "Each box is a separate patch of stock. Items that touch share a box.";
}

/** The latest checked photo, with a switch that outlines what was detected as stock. */
export function ShelfResultPhoto({
  shelfId,
  photo,
}: {
  shelfId: string;
  photo: Asset;
}) {
  const [show, setShow] = useState(false);
  const query = useQuery({
    queryKey: ["shelf", shelfId, "items", photo.id],
    queryFn: () => api<DetectedItems>(`/shelves/${shelfId}/items`),
    enabled: show,
  });
  // A newer photo may have landed since this page loaded; its boxes would not fit.
  const boxes =
    show && query.data?.photo_id === photo.id ? query.data.boxes : [];
  return (
    <div className="grid justify-items-center gap-2">
      {/* Sized by the image, so box positions in photo fractions line up. */}
      <div className="relative w-fit max-w-full">
        <img
          className="block max-h-96 max-w-full rounded-lg"
          src={photo.url}
          alt="Shelf photo from the latest valid check"
        />
        {boxes.map((box, index) => (
          <span
            key={index}
            data-testid="item-box"
            aria-hidden="true"
            className="pointer-events-none absolute rounded-sm border-2 border-green-500 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]"
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            }}
          />
        ))}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          role="switch"
          className="size-5 accent-primary"
          checked={show}
          onChange={(e) => setShow(e.target.checked)}
        />
        Show detected items
      </label>
      {show && (
        <p
          className="text-center text-sm leading-5 text-muted-foreground"
          aria-live="polite"
        >
          {caption(query.data, query.isError)}
        </p>
      )}
    </div>
  );
}
