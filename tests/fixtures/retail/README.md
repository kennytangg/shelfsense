# Retail accuracy test set

`npm run eval` scores the detector on the photos in this folder and fails below 85% per-zone accuracy. Until `manifest.json` exists it prints `SKIPPED` and measures nothing.

## Taking the photos

Make at least 3 shelf setups, with at least 20 scored photos and 60 scored zones in total. For example: 3 setups, 3 zones (rows) each, 7 photos per setup gives 21 photos and 63 zones.

For each setup:

1. Fix the camera so it cannot move (tripod, or a phone wedged in place). Lock focus and exposure if you can. No people in frame.
2. Take `empty.jpg` with nothing on the shelves.
3. Stock every zone completely and take `full.jpg`. Count the items in each zone.
4. Remove items and take another photo. Repeat, and write down how many items are left in each zone for every photo.

Use similar-sized items, spread the gaps around (not always from the same end), and get a good mix of all three answers. With 20 items in a full zone:

| Target | Leave this many | Avoid |
| ------ | --------------- | ----- |
| Empty  | 0               |       |
| Low    | 1 to 5          | 6     |
| Full   | 7 to 20         |       |

The rule is Empty when nothing is left, Low from one item up to 30%, Full above 30%. Counts less than 5 points from 30% are refused, because the label would be a coin toss.

Resize photos to about 1600 px wide before committing them. All photos in one setup must have the same proportions.

## Writing manifest.json

`roi` is the zone's rectangle as fractions of the photo: `x` and `y` are the top-left corner. Zones must not include each other's shelves.

```json
{
  "sets": [
    {
      "name": "cereal",
      "reference": "cereal/empty.jpg",
      "stocked": "cereal/full.jpg",
      "zones": [
        {
          "name": "Row 1",
          "roi": { "x": 0.05, "y": 0.1, "width": 0.9, "height": 0.28 },
          "items_full": 20
        },
        {
          "name": "Row 2",
          "roi": { "x": 0.05, "y": 0.4, "width": 0.9, "height": 0.28 },
          "items_full": 20
        }
      ],
      "frames": [
        { "file": "cereal/01.jpg", "items": { "Row 1": 20, "Row 2": 4 } },
        { "file": "cereal/02.jpg", "items": { "Row 1": 10, "Row 2": 0 } }
      ]
    }
  ]
}
```

Only `frames` are scored. The empty and full photos calibrate the zones and do not count.
