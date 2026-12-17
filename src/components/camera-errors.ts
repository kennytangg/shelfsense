const MESSAGES: Record<string, string> = {
  NotAllowedError:
    "Camera access is blocked. Allow the camera for this site in your browser, or upload a photo instead.",
  NotFoundError:
    "No camera was found. Connect a camera, or upload a photo instead.",
  NotReadableError:
    "The camera could not be started. It may be in use by another app. Close that app and try again, or upload a photo instead.",
  Unsupported:
    "This browser only allows the camera on localhost or https. Open ShelfSense that way, or upload a photo instead.",
};

/** What to tell staff when the camera cannot be opened or read. */
export function cameraErrorMessage(error: unknown): string {
  const name =
    error instanceof Error || error instanceof DOMException ? error.name : "";
  return (
    MESSAGES[name] ??
    "The camera is not working. Try again, or upload a photo instead."
  );
}
