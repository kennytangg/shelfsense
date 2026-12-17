import "server-only";
import { withImageProcessing } from "./image-queue";
import { z, ZodError } from "zod";
import { createHash } from "node:crypto";
import { after } from "next/server";
import * as service from "./shelves";
import * as setup from "./shelf-setup";
import { overview } from "./overview";
import {
  compareShelfPhoto,
  detectedItems,
  renderZoneDiff,
} from "./shelf-comparison";
import { analyzeWithStatus } from "./shelf-checks";
import { sendAlerts } from "./notify";
import { query } from "./database";
import {
  HttpError,
  calibrationSchema,
  placementSchema,
  shelfSchema,
} from "./validation";
import { decode, MAX_BYTES } from "./shelf-analysis";
import { uploadTicket, uploadedBytes, blobUpload } from "./upload-tickets";
import { timed } from "./timing";
import { pendingMigrations } from "./migration-versions";
import { isCrossSiteWrite } from "./request-origin";
import type { HandleUploadBody } from "@vercel/blob/client";
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
async function body(request: Request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(422, "Invalid JSON request.");
  }
}
/** Runs non-critical work after the response; inline outside a Next request. */
function deferred(work: () => Promise<void>) {
  try {
    after(work);
  } catch {
    void work();
  }
}
type TempUpload = { remove: () => Promise<unknown> };
/**
 * Deletes the temporary client-upload blobs once the server has read the bytes
 * and handled the request (success, duplicate or handled failure). Dedup keys
 * on the stored original-byte digest, never on the temp blob.
 */
export function releaseTempUploads(
  upload: TempUpload & { stocked?: TempUpload },
  run: (work: () => Promise<void>) => void = deferred,
) {
  run(async () => {
    await upload.stocked?.remove().catch(() => {});
    await upload.remove().catch(() => {});
  });
}
export async function imageRequest(
  request: Request,
  id: string,
  op: string,
  readUpload: typeof uploadedBytes = uploadedBytes,
) {
  if (request.headers.get("content-type")?.includes("application/json")) {
    const payload = await body(request),
      reuse =
        op === "calibration" &&
        payload.reuse_reference === true &&
        payload.upload_ticket == null,
      token = reuse ? undefined : z.string().parse(payload.upload_ticket);
    const stockedToken =
      id && op === "calibration" && typeof payload.stocked_ticket === "string"
        ? payload.stocked_ticket
        : undefined;
    // The two blob downloads are independent, so they run concurrently.
    const [first, second] = await timed("blob-read", () =>
      Promise.allSettled([
        token ? readUpload(token, id, op) : Promise.resolve(undefined),
        stockedToken
          ? readUpload(stockedToken, id, "stocked")
          : Promise.resolve(undefined),
      ]),
    );
    if (first.status === "rejected" || second.status === "rejected") {
      // Never leave an already uploaded photo behind.
      if (first.status === "fulfilled")
        await first.value?.remove().catch(() => {});
      if (second.status === "fulfilled")
        await second.value?.remove().catch(() => {});
      throw first.status === "rejected"
        ? first.reason
        : (second as PromiseRejectedResult).reason;
    }
    const uploaded = first.value,
      stocked = second.value;
    return {
      bytes: uploaded?.bytes ?? null,
      remove: uploaded?.remove ?? (async () => {}),
      uploadId: uploaded?.uploadId,
      stocked,
      config: payload.config,
      version: payload.calibration_version,
      // Staff may check the same photo again; only the folder watcher skips repeats.
      deduplicate: payload.ingestion === true,
      reuseReference: reuse,
      expectedVersion:
        uploaded?.expectedVersion ??
        stocked?.expectedVersion ??
        payload.expected_version,
    };
  }
  if (process.env.VERCEL)
    throw new HttpError(422, "Use a direct image upload before processing.");
  const size = Number(request.headers.get("content-length") ?? 0);
  if (size > 2 * MAX_BYTES + 1024 * 1024)
    throw new HttpError(
      413,
      "Image exceeds 10 MB. Choose a smaller PNG or JPEG.",
    );
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(422, "Invalid multipart upload.");
  }
  const file = form.get("file"),
    reuse =
      op === "calibration" && form.get("reuse_reference") === "true" && !file;
  if (!reuse && !(file instanceof File))
    throw new HttpError(422, "Choose an image first.");
  let config;
  try {
    config = JSON.parse(String(form.get("config") ?? "{}"));
  } catch {
    throw new HttpError(422, "Invalid image settings.");
  }
  const stockedFile = op === "calibration" ? form.get("stocked") : null;
  if (stockedFile !== null && !(stockedFile instanceof File))
    throw new HttpError(422, "Choose a stocked photo image.");
  // decodeUpload records failures while preserving the previous measured reading.
  return {
    bytes:
      file instanceof File
        ? file.size > MAX_BYTES
          ? Buffer.alloc(MAX_BYTES + 1)
          : Buffer.from(await file.arrayBuffer())
        : null,
    uploadId: undefined,
    stocked: stockedFile
      ? {
          bytes:
            stockedFile.size > MAX_BYTES
              ? Buffer.alloc(MAX_BYTES + 1)
              : Buffer.from(await stockedFile.arrayBuffer()),
          remove: async () => {},
        }
      : undefined,
    config,
    version: Number(form.get("calibration_version")),
    remove: async () => {},
    deduplicate: form.get("ingestion") === "true",
    reuseReference: reuse,
    expectedVersion: form.has("expected_version")
      ? Number(form.get("expected_version"))
      : undefined,
  };
}
async function dispatch(request: Request) {
  try {
    const url = new URL(request.url),
      parts = url.pathname.slice(5).split("/").filter(Boolean),
      method = request.method;
    if (parts.join("/") === "health" && method === "GET") {
      const missing = await pendingMigrations();
      if (missing.length)
        return json(
          {
            api: "ready",
            database: "ready",
            schema: "outdated",
            missing_migrations: missing,
          },
          503,
        );
      return json({ api: "ready", database: "ready", schema: "ready" });
    }
    if (parts.join("/") === "store" && method === "GET")
      return json(await service.activeStore());
    if (parts.join("/") === "uploads" && method === "POST") {
      const b = await body(request);
      return json(
        await uploadTicket(
          z.string().parse(b.shelf_id),
          z.string().parse(b.operation),
        ),
      );
    }
    if (parts.join("/") === "uploads/blob" && method === "POST")
      return json(
        await blobUpload(request, (await body(request)) as HandleUploadBody),
      );
    if (parts.join("/") === "overview" && method === "GET")
      return json(await overview());
    if (parts.join("/") === "dashboard" && method === "GET") {
      const shelves = await service.listShelves(),
        placement = (s: (typeof shelves)[number]) =>
          s.current?.placement_result?.status === "Placement review";
      return json({
        total: shelves.length,
        full: shelves.filter((s) => s.status === "Full").length,
        low: shelves.filter((s) => s.status === "Low").length,
        empty: shelves.filter((s) => s.status === "Empty").length,
        unavailable: shelves.filter((s) => !s.current).length,
        placement_review: shelves.filter(placement).length,
        attention: shelves.filter(
          (s) => ["Low", "Empty"].includes(s.status) || placement(s),
        ),
      });
    }
    if (parts[0] === "shelves" && parts.length === 1) {
      if (method === "POST")
        return json(
          await service.shelfOut(
            await service.createShelf(shelfSchema.parse(await body(request))),
          ),
          201,
        );
      if (method === "GET") {
        const search = (url.searchParams.get("search") ?? "").toLowerCase(),
          status = url.searchParams.get("status"),
          aisle = url.searchParams.get("aisle");
        return json(
          (await service.listShelves()).filter(
            (s) =>
              (!search ||
                `${s.identifier} ${s.name}`.toLowerCase().includes(search)) &&
              (!status ||
                s.status === status ||
                (status === "Unavailable" && !s.current) ||
                (status === "Placement review" &&
                  s.current?.placement_result?.status ===
                    "Placement review")) &&
              (!aisle || s.location === aisle),
          ),
        );
      }
    }
    if (parts[0] === "shelves" && parts[1]) {
      const id = parts[1],
        op = parts[2];
      await service.getShelf(id);
      if (parts.length === 2 && method === "DELETE") {
        await service.deleteShelf(id);
        return json({ deleted: true });
      }
      if (parts.length === 2 && method === "GET")
        return json(await service.shelfOut(await service.getShelf(id)));
      if (parts.length === 3) {
        if (op === "analyses" && method === "GET") {
          const limit = z.coerce
            .number()
            .int()
            .min(1)
            .max(200)
            .parse(url.searchParams.get("limit") ?? 50);
          return json(await service.shelfHistory(id, limit));
        }
        if (op === "comparison" && method === "GET")
          return json(
            await compareShelfPhoto(id, url.searchParams.get("photo")),
          );
        if (op === "items" && method === "GET")
          return json(await detectedItems(id));
        if (op === "diff" && method === "GET")
          return new Response(
            new Uint8Array(
              await renderZoneDiff(
                id,
                z.string().parse(url.searchParams.get("analysis")),
              ),
            ),
            {
              headers: {
                "Content-Type": "image/png",
                "Cache-Control": "private, max-age=3600",
              },
            },
          );
        if (op === "placement" && method === "DELETE") {
          await setup.disablePlacement(id);
          return json(await service.shelfOut(await service.getShelf(id)));
        }
        if (
          ["calibration", "placement", "analyses"].includes(op) &&
          method === "POST"
        ) {
          const upload = await imageRequest(request, id, op);
          try {
            const config =
              op === "calibration"
                ? calibrationSchema.parse(upload.config)
                : op === "placement"
                  ? placementSchema.parse(upload.config)
                  : null;
            const version =
              op === "placement"
                ? z.number().int().min(0).parse(upload.version)
                : undefined;
            const expectedVersion =
              upload.expectedVersion === undefined
                ? undefined
                : z.number().int().min(0).parse(upload.expectedVersion);
            const [image, stocked] = await timed("decode", () =>
              Promise.all([
                op === "analyses"
                  ? service.decodeUpload(id, upload.bytes!)
                  : upload.bytes
                    ? decode(upload.bytes)
                    : Promise.resolve(null),
                op === "calibration" && upload.stocked
                  ? decode(upload.stocked.bytes)
                  : undefined,
              ]),
            );
            if (op === "calibration")
              await setup.calibrate(
                id,
                image,
                config as z.infer<typeof calibrationSchema>,
                false,
                {
                  uploadId: upload.uploadId,
                  expectedVersion,
                  stocked,
                },
              );
            else if (op === "placement")
              await setup.configurePlacement(
                id,
                image!,
                config as z.infer<typeof placementSchema>,
                version!,
                false,
                upload.uploadId,
              );
            else {
              const outcome = await timed("analyze", () =>
                analyzeWithStatus(id, image!, {
                  saveEvidence: false,
                  digest: upload.deduplicate
                    ? createHash("sha256").update(upload.bytes!).digest("hex")
                    : undefined,
                  expectedVersion,
                }),
              );
              if (outcome.alerts.length)
                deferred(() => sendAlerts(outcome.alerts, url.origin));
              return json(
                {
                  ...(await service.analysisOut(
                    (
                      await query("SELECT * FROM analyses WHERE id=$1", [
                        outcome.id,
                      ])
                    )[0],
                  )),
                  duplicate: outcome.duplicate,
                },
                201,
              );
            }
            return json(await service.shelfOut(await service.getShelf(id)));
          } finally {
            releaseTempUploads(upload);
          }
        }
      }
    }
    if (parts[0] === "images" && parts.length === 2 && method === "GET") {
      const a = (
        await query("SELECT * FROM image_assets WHERE id=$1", [parts[1]])
      )[0];
      if (!a) throw new HttpError(404, "Image not found.");
      await service.getShelf(a.shelf_id);
      return json(await service.assetOut(a.id));
    }
    if (parts[0] === "alerts") {
      if (parts.length === 1 && method === "GET") {
        const store = await service.activeStore(),
          state = url.searchParams.get("state");
        return json(await service.listAlerts(store.id, state));
      }
      if (parts.length === 2 && method === "PATCH") {
        const action = z
          .enum(["acknowledge"])
          .parse((await body(request)).action);
        return json(await service.staffAction(parts[1], action));
      }
    }
    throw new HttpError(404, "Route not found.");
  } catch (e) {
    return errorResponse(e);
  }
}
export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return json({ detail: e.message }, e.status);
  if (e instanceof ZodError)
    return json({ detail: e.issues.map((i) => i.message).join("; ") }, 422);
  let cause = e as {
    code?: string;
    constraint?: string;
    cause?: unknown;
  } | null;
  while (cause && !cause.code && cause.cause)
    cause = cause.cause as typeof cause;
  const code = cause?.code;
  if (code?.startsWith("23")) {
    console.error("Database constraint violation", {
      code,
      constraint: cause?.constraint,
    });
    if (cause?.constraint === "analyses_check")
      return json(
        {
          detail:
            "The database schema is out of date for photo checks. Ask the operator to run `npm run migrate`, then retry.",
        },
        503,
      );
    return json(
      {
        detail:
          "This change conflicts with an existing record. Check the shelf identifier and refresh.",
      },
      409,
    );
  }
  const message = e instanceof Error ? e.message : "";
  if (
    code?.startsWith("08") ||
    ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "ECONNRESET", "57P01"].includes(
      code ?? "",
    ) ||
    /timeout exceeded when trying to connect|Connection terminated/i.test(
      message,
    ) ||
    /timeout exceeded when trying to connect|Connection terminated/i.test(
      String((e as { cause?: { message?: string } }).cause?.message ?? ""),
    )
  )
    return json(
      { detail: "PostgreSQL is unavailable. Start the database and retry." },
      503,
    );
  console.error(
    "ShelfSense request failed",
    e instanceof Error ? e.message : "Unknown failure",
  );
  return json(
    {
      detail: "Unable to complete this request. Retry or contact the operator.",
    },
    500,
  );
}

export async function handle(request: Request) {
  try {
    if (isCrossSiteWrite(request))
      throw new HttpError(
        403,
        "This request came from another website and was refused.",
      );
    const imageOperation =
      request.method === "POST" &&
      /^\/api\/shelves\/[^/]+\/(analyses|calibration|placement)$/.test(
        new URL(request.url).pathname,
      );
    return imageOperation
      ? await timed("image-request", () =>
          withImageProcessing(() => dispatch(request)),
        )
      : await dispatch(request);
  } catch (e) {
    return errorResponse(e);
  }
}
