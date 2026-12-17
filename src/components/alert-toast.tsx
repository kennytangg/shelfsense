"use client";
import { X } from "lucide-react";
import type { RestockingItem } from "./dashboard-alerts";
import { Button } from "./ui/button";

const MAX_LISTED = 3;

interface AlertToastProps {
  items: RestockingItem[];
  onDismiss: () => void;
}

/** Announces alerts raised while the dashboard is open. Stays until dismissed. */
export function AlertToast({ items, onDismiss }: AlertToastProps) {
  return (
    // The live region stays mounted so screen readers announce what appears in it.
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-40 sm:left-auto sm:w-96"
    >
      {items.length > 0 && (
        <div className="pointer-events-auto flex items-start gap-2 rounded-lg border border-destructive/30 bg-danger-background p-4 text-sm leading-5 text-destructive shadow-lg">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-bold">
              {items.length === 1 ? "New alert" : `${items.length} new alerts`}
            </p>
            <ul className="space-y-1">
              {items.slice(0, MAX_LISTED).map((item) => (
                <li key={item.key} className="wrap-anywhere">
                  {item.title} is {item.severity}
                </li>
              ))}
            </ul>
            {items.length > MAX_LISTED && (
              <p>and {items.length - MAX_LISTED} more</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label="Dismiss new alerts"
            onClick={onDismiss}
          >
            <X aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
