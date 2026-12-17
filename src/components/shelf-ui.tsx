"use client";
import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  PackageOpen,
  Boxes,
} from "lucide-react";
import { useEffect } from "react";
import { Badge } from "./ui/badge";
import { Alert, AlertDescription } from "./ui/alert";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";
export function Status({
  status,
  percent = null,
  size = "default",
}: {
  status: string;
  /** "large" for the one answer a page exists to give. */
  size?: "default" | "large";
  /** How stocked the reading was, so "Full" at 41% does not read as nearly full. */
  percent?: number | null;
}) {
  const value = status;
  const Icon =
    value === "Full" || value === "Matches reference"
      ? CheckCircle2
      : value === "Low" || value === "Placement review"
        ? AlertCircle
        : value === "Empty"
          ? PackageOpen
          : CircleDashed;
  return (
    <Badge
      variant="secondary"
      className={cn(
        "max-w-full gap-1.5 whitespace-normal text-sm font-normal leading-5",
        value === "Full" && "bg-success-background text-success",
        value === "Low" && "bg-warning-background text-warning",
        value === "Empty" && "bg-danger-background text-destructive",
        size === "large" &&
          "h-auto gap-2 px-4 py-2 text-2xl font-bold leading-8 [&>svg]:size-6!",
      )}
    >
      <Icon
        className={cn("shrink-0", size === "large" ? "size-6" : "size-3.5")}
        aria-hidden="true"
      />
      {status}
      {percent !== null && (
        <span className="font-bold tabular-nums">· {percent}%</span>
      )}
    </Badge>
  );
}
export const OUTDATED_SETUP =
  "Detection was improved since this shelf was set up. Update the setup with a fully stocked photo, then check stock again.";
export function Notice({
  children,
  error = false,
  variant = "info",
}: {
  children: React.ReactNode;
  error?: boolean;
  variant?: "info" | "processing" | "success" | "warning" | "error";
}) {
  const kind = error ? "error" : variant;
  return (
    <Alert
      role={
        kind === "error"
          ? "alert"
          : kind === "processing" || kind === "success"
            ? "status"
            : undefined
      }
      className={cn(
        "my-4 p-4 text-base leading-6",
        kind === "error" &&
          "border-destructive/30 bg-danger-background text-destructive",
        kind === "success" && "bg-success-background text-success",
        kind === "warning" && "bg-warning-background text-warning",
        kind === "processing" && "border-dashed",
      )}
    >
      {kind === "success" && (
        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
      )}
      <AlertDescription className="text-base leading-6 text-inherit wrap-anywhere">
        {children}
      </AlertDescription>
    </Alert>
  );
}
/** Plain load failure; the technical detail goes to the console, not the page. */
export function LoadError({
  what,
  error,
  onRetry,
}: {
  what: string;
  error: Error;
  onRetry: () => void;
}) {
  useEffect(() => {
    console.error(`Could not load ${what}`, error);
  }, [what, error]);
  return (
    <Notice error>
      Could not load {what}. Try again.{" "}
      <Button variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </Notice>
  );
}
export function Brand() {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap font-serif text-base font-bold text-primary">
      <Boxes className="size-6 shrink-0" aria-hidden="true" />
      ShelfSense
    </span>
  );
}
