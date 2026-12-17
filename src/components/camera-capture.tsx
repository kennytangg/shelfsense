"use client";
import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Notice } from "./shelf-ui";
import { cameraErrorMessage } from "./camera-errors";
import { useCamera } from "./use-camera";

const JPEG_QUALITY = 0.92;

function frameToFile(video: HTMLVideoElement): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("Canvas is unavailable"));
  context.drawImage(video, 0, 0);
  const taken = new Date().toISOString().replace(/[:.]/g, "-");
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(
              new File([blob], `camera-${taken}.jpg`, { type: blob.type }),
            )
          : reject(new Error("The camera frame could not be encoded")),
      "image/jpeg",
      JPEG_QUALITY,
    ),
  );
}

interface CameraCaptureProps {
  onCapture: (file: File) => void;
  onCancel: () => void;
}

/** Live preview with a Capture button. The camera is on only while this is shown. */
export function CameraCapture({ onCapture, onCancel }: CameraCaptureProps) {
  const { stream, cameras, error, choose } = useCamera();
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [captureError, setCaptureError] = useState("");
  useEffect(() => {
    setReady(false);
    if (video.current) video.current.srcObject = stream;
  }, [stream]);
  async function capture() {
    if (!video.current) return;
    try {
      onCapture(await frameToFile(video.current));
    } catch (e) {
      console.error("Could not capture a photo", e);
      setCaptureError(cameraErrorMessage(e));
    }
  }
  const problem = error || captureError;
  return (
    <div className="grid gap-3">
      {problem ? (
        <Notice error>{problem}</Notice>
      ) : (
        <video
          ref={video}
          className="aspect-video w-full rounded-lg bg-muted object-contain"
          aria-label="Camera preview"
          autoPlay
          muted
          playsInline
          onLoadedData={() => setReady(true)}
        />
      )}
      {cameras.length > 1 && !problem && (
        <label className="grid gap-2 text-sm leading-5">
          Camera
          <select
            className="min-h-11 rounded-lg border bg-background px-3"
            value={stream?.getVideoTracks()[0]?.getSettings().deviceId ?? ""}
            onChange={(e) => choose(e.target.value)}
          >
            {cameras.map((camera, i) => (
              <option key={camera.deviceId} value={camera.deviceId}>
                {camera.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {!problem && (
          <Button disabled={!ready} onClick={capture}>
            <Camera aria-hidden="true" className="size-4" />
            Capture
          </Button>
        )}
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
