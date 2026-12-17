"use client";
import { useEffect, useState } from "react";
import { cameraErrorMessage } from "./camera-errors";

/** Remembered so stock checks use the same camera as the setup photos. */
const STORAGE_KEY = "shelfsense.camera";

function savedCamera() {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    // Storage can be unavailable (private windows); the default camera is fine.
    return "";
  }
}
function saveCamera(id: string) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Not remembering the choice is harmless.
  }
}

async function openStream(deviceId: string) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Object.assign(new Error(), { name: "Unsupported" });
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      ...(deviceId
        ? { deviceId: { ideal: deviceId } }
        : { facingMode: { ideal: "environment" } }),
    },
  });
}

async function listCameras() {
  const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
  return devices.filter((d) => d.kind === "videoinput" && d.deviceId);
}

/** Opens a camera for as long as the calling component is mounted. */
export function useCamera() {
  const [deviceId, setDeviceId] = useState(savedCamera);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let closed = false;
    let opened: MediaStream | null = null;
    const stop = () => opened?.getTracks().forEach((track) => track.stop());
    setError("");
    openStream(deviceId)
      .then(async (result) => {
        opened = result;
        // Permission prompts can outlive the component that asked.
        if (closed) return stop();
        setStream(result);
        // Camera names are only available once access has been granted.
        const found = await listCameras().catch(() => []);
        if (!closed) setCameras(found);
      })
      .catch((e: unknown) => {
        if (closed) return;
        console.error("Could not open the camera", e);
        setError(cameraErrorMessage(e));
      });
    return () => {
      closed = true;
      stop();
      setStream(null);
    };
  }, [deviceId]);
  const choose = (id: string) => {
    saveCamera(id);
    setDeviceId(id);
  };
  return { stream, cameras, error, choose };
}
