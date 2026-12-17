"use client";
import { useEffect, useState } from "react";
import { Camera, UploadCloud } from "lucide-react";
import { PhotoFrame } from "./photo-frame";
import { Button } from "./ui/button";
import { CameraCapture } from "./camera-capture";
import { cn } from "@/lib/utils";
import { Notice } from "./shelf-ui";

export function FilePicker({
  file,
  setFile,
  children,
  disabled = false,
  prompt = "Choose a shelf photo",
  existingPreview = "",
  label = "Shelf photo",
  cameraFor,
}: {
  file: File | null;
  setFile: (file: File) => void;
  children?: React.ReactNode;
  disabled?: boolean;
  prompt?: string;
  existingPreview?: string;
  label?: string;
  /** Names what the camera button photographs, to tell several buttons apart. */
  cameraFor: string;
}) {
  const [error, setError] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [preview, setPreview] = useState("");
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!file) {
      setPreview(existingPreview);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, existingPreview]);
  function select(file?: File) {
    if (!file || disabled) return;
    if (!["image/png", "image/jpeg"].includes(file.type)) {
      setError("Choose a PNG or JPEG image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Image must be 10 MB or smaller.");
      return;
    }
    setError("");
    setFile(file);
  }
  if (cameraOpen && !disabled)
    return (
      <>
        <CameraCapture
          onCapture={(photo) => {
            setCameraOpen(false);
            select(photo);
          }}
          onCancel={() => setCameraOpen(false)}
        />
        {children}
      </>
    );
  return (
    <>
      {!children && (
        <PhotoFrame>
          {preview ? (
            <img
              className="h-full w-full object-contain"
              src={preview}
              alt="Selected shelf photo preview"
            />
          ) : (
            <span className="px-4">Choose a photo to preview it.</span>
          )}
        </PhotoFrame>
      )}
      <label
        className={cn(
          "relative flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-input bg-background p-3 text-center text-sm leading-5 text-primary focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-ring hover:bg-accent has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
          dragging && "bg-accent",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          select(e.dataTransfer.files[0]);
        }}
      >
        <UploadCloud size={20} aria-hidden="true" />
        <span>{preview ? "Replace photo" : prompt}</span>
        <span>PNG or JPEG · up to 10 MB</span>
        <input
          className="absolute inset-0 h-full w-full cursor-inherit opacity-0"
          type="file"
          disabled={disabled}
          aria-label={label}
          accept="image/png,image/jpeg"
          onChange={(e) => {
            select(e.target.files?.[0]);
            // Lets the same file be chosen again after it was removed.
            e.target.value = "";
          }}
        />
      </label>
      <Button
        variant="outline"
        disabled={disabled}
        aria-label={`Use camera for ${cameraFor}`}
        onClick={() => {
          setError("");
          setCameraOpen(true);
        }}
      >
        <Camera aria-hidden="true" className="size-4" />
        Use camera
      </Button>
      {file && (
        <p className="text-sm leading-5 text-muted-foreground wrap-anywhere">
          {file.name}
        </p>
      )}
      {error && <Notice error>{error}</Notice>}

      {children}
    </>
  );
}
