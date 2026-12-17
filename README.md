# ShelfSense

ShelfSense is a prototype web app that checks from a photo whether a shelf is Full, Low or Empty, and creates an alert when it needs restocking. It is built with Next.js 16, React 19 and PostgreSQL.

## How to use it

1. Sign in and add a shelf.
2. Upload a photo of the shelf while it is empty, then mark the area to monitor. This photo is stored in full, so take it with nobody in frame.
3. Upload a current photo of the same shelf to check the stock. Only the monitored zones are kept from this photo.
4. Read the result. A Low or Empty result opens a restocking alert.
5. After restocking, upload a new photo. A Full result clears the alert.

## Using the dashboard

The menu has three pages: **Shelves**, **Alerts** and **Help**.

- **Shelves** is the dashboard. It shows how many shelves are Empty, Low and Full, the three most recent alerts, the time of the last analysis, and every shelf with the most urgent first.
- Click Empty, Low or Full at the top to show only those shelves.
- **Alerts** lists every shelf area that needs restocking. The tabs filter it by Empty or Low stock, show alerts that have been resolved, and show shelves that need review (an unreadable photo, an outdated setup or possible misplaced items).
- New alerts appear by themselves, so you don't need to refresh.
- Open a shelf to upload a new photo, see its check history or compare it with the previous photo.

## How detection works

The app lines up the current photo with the empty shelf photo and measures how much of the marked area has changed. That coverage decides whether the shelf is Full, Low or Empty. It uses image comparison with Sharp and OpenCV/WASM, with no OCR and no AI model.

## How to run it locally

You need Node.js 24 and Docker (or your own PostgreSQL database).

```sh
npm install
npm run dev
```

Open the address printed in the terminal and sign in with username `prototype` and password `testing123`. Set `OPERATOR_USERNAME` and `OPERATOR_PASSWORD` to choose your own.

Without `DATABASE_URL`, the app starts a local PostgreSQL database in Docker. To use your own database, copy `.env.example` to `.env` and set `DATABASE_URL`. Photos are saved in the `media/` folder.

## Scheduled upload

The app can check new photos automatically from a folder, for example one that a camera saves into.

1. Set up the shelf in the app first.
2. While signed in, open `/api/shelves` in the browser and copy the shelf's `identifier`.
3. Create a folder with a subfolder named after that identifier, such as `shelf-photos/<identifier>/`.
4. With the app running, start the watcher in a second terminal:

```sh
npm run watch -- --folder shelf-photos --url http://127.0.0.1:3000 --interval 2
```

Any new JPEG or PNG saved in the subfolder is checked within a few seconds. `--interval` is how often it looks, in seconds. Change the port if the app printed a different one.

## How to test it

```sh
npm run typecheck
npm run format:check
npm test
npm run build
```

API tests are skipped unless `TEST_DATABASE_URL` points to a separate, empty database. `npm run test:browser` and `npm run test:e2e` run browser checks against a production build.

`npm run sample-data` fills the app with 14 sample supermarket shelves for presentations (photos from `local-samples/store-photos/`, results set by hand); `npm run sample-data -- remove` takes them out again.

`npm run eval:simulated` scores the detector on generated shelf photos (target 85%). `npm run eval` does the same on hand-counted retail photos once they are added.

## Deployment

The app is set up to deploy on Vercel with a Neon PostgreSQL database and private Vercel Blob storage. It needs these environment variables:

- `DATABASE_URL`
- `BLOB_READ_WRITE_TOKEN`
- `UPLOAD_SIGNING_SECRET`
- `OPERATOR_USERNAME`
- `OPERATOR_PASSWORD`

Run `npm run migrate` against the target database when releasing. Migrations do not run per request.
