# Prototype acceptance

Where each requirement stands, how to check it, and the demo script. Last updated 2026-12-17.

## Summary

| Item | Requirement                                                | Status                                   | How to check                                                                                          | Evidence                                                                                                                                                         |
| ---- | ---------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1   | JPEG/PNG shelf photos                                      | Done                                     | Open a shelf, **Check stock**, choose a photo                                                         | `e2e/specs/03-stock-check.spec.ts`, `tests/detector.test.ts`                                                                                                     |
| F3   | Split a photo into zones                                   | Done                                     | Shelf **Setup**: draw up to 12 named zones                                                            | `e2e/specs/12-zones.spec.ts`, `tests/api-zones.test.ts`                                                                                                          |
| F4   | Full / Low / Empty per zone, Low at 30%                    | Done                                     | Empty below 11% of a full zone, Low from 11% to 30%, Full above 30%                                   | `tests/detector.test.ts`, `tests/api-zones.test.ts`                                                                                                              |
| F5   | At least 85% accuracy on our test photos                   | **Not measured yet**                     | Add hand-counted retail photos as described in `tests/fixtures/retail/README.md`, then `npm run eval` | The scoring script is ready and fails below 85%. There are no retail photos in the repository, so there is no accuracy figure or confusion matrix                |
| F6   | Compare with the previous photo                            | Done                                     | Check a shelf twice; see **Changes since the previous photo**                                         | `e2e/specs/14-comparison.spec.ts`, [screenshot](../acceptance/screenshots/3-comparison.png)                                                                      |
| F7   | One-screen staff dashboard                                 | Done                                     | Open `/`: status per zone, active alerts, last analysis time                                          | `e2e/specs/06-dashboard.spec.ts`, [screenshot](../acceptance/screenshots/2-alerts.png)                                                                           |
| F8   | Alert within 5 seconds of analysis                         | Done                                     | Keep the dashboard open and upload a Low photo from another window                                    | `e2e/specs/13-live-alerts.spec.ts` fails above 5 s. 15 runs on a production build on the development laptop: 1.84 to 2.37 s. Not measured on a hosted deployment |
| F11  | Store shelf zones only, staff sign-in, JPEG/PNG validation | Done, with the limits listed below       | Open the app without signing in; upload a text file renamed to `.png`                                 | `e2e/specs/01-sign-in-gate.spec.ts`, `05-bad-input.spec.ts`, `15-privacy.spec.ts`                                                                                |
| F2   | Webcam capture (stretch)                                   | Done, not yet tried on a physical webcam | **Use camera** on the setup and check pages                                                           | `e2e/specs/16-camera.spec.ts`, `17-real-camera.spec.ts` (simulated cameras), [screenshot](../acceptance/screenshots/4-webcam-capture.png)                        |
| F9   | Email or off-app notification (stretch)                    | Not built                                |                                                                                                       | Not committed for the prototype                                                                                                                                  |
| F10  | Misplaced item flagging (stretch)                          | Not committed                            |                                                                                                       | An appearance comparison exists in the API only. It has no screens and no accuracy claim                                                                         |

Out of scope, by agreement: ERP or POS integration, price tags, OCR or barcodes, multiple stores, enterprise security.

## Demo script

The demo photos are drawn placeholders until the retail photos exist. Once `tests/fixtures/retail/manifest.json` is added, the same command uses its first setup.

### Before the audience arrives

1. `npm run dev`. Note the address and the staff username and password it prints.
2. In a second terminal: `npm run reset-demo -- --yes`. It puts **Demo shelf** in place with both zones Full and prints the two photos to use. Run it again before every demo. Photos from earlier runs stay in the history.
3. Set up one more shelf with the webcam for step 6: **Add shelf**, then **Use camera** for the empty and the fully stocked photo. Leave the camera where it is.
4. Open two browser windows on the app. Keep the dashboard window visible; browsers slow down tabs that stay hidden.

### On stage

| Step | Do                                                                                                    | The audience sees                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1    | Sign in                                                                                               | The staff sign-in prompt, then the dashboard                                                                       |
| 2    | Point at **Demo shelf**                                                                               | Top row Full, Bottom row Full, no alerts ([screenshot](../acceptance/screenshots/1-all-full.png))                  |
| 3    | In the second window: Demo shelf, **Check stock**, upload `tests/fixtures/demo/depleted.png`          | The photo being checked                                                                                            |
| 4    | Look at the first window. Do not reload it                                                            | Within 5 seconds: Top row Low, Bottom row Empty, two alerts ([screenshot](../acceptance/screenshots/2-alerts.png)) |
| 5    | In the second window, scroll to **Changes since the previous photo**                                  | Before and after, with the missing stock in red ([screenshot](../acceptance/screenshots/3-comparison.png))         |
| 6    | Open the webcam shelf, **Check stock**, **Use camera for current shot**, **Capture**, **Check stock** | A live capture checked like an upload                                                                              |
| 7    | Demo shelf, **Check stock**, upload `tests/fixtures/shelves/sh-01-full.png`                           | Both zones back to Full and their alerts gone ([screenshot](../acceptance/screenshots/5-cleared.png))              |

Rehearsed on 2026-12-17: all seven steps, twice in a row with `reset-demo` between them, on a production build with a fresh database. Step 4 took 1.8 s both times. The camera in the rehearsal was simulated.

## Known limits

- Accuracy on real retail shelves is unknown until F5 is measured.
- A reading is the average over its zone, so a bare patch in a large zone can still read Full. Draw one zone per shelf section or fridge door.
- Check photos are stored cropped to the shelf zones. A person standing inside a readable zone is still in the stored photo. The empty reference photo is stored in full, photos saved before this change are not cropped, and a zone covering the whole image crops nothing.
- Only a valid Full photo clears a restocking alert. The one exception is deleting the alert's zone in setup, which closes it as "Zone removed".

## Before running this on existing data

This version migrates the database to the zones schema, and `main` does not run against a migrated database. Run `npm run backup` first if you may want to go back.
