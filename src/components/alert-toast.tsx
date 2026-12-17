"use client";
import { X } from "lucide-react";
import type { ProblemItem, RestockingItem } from "./dashboard-alerts";
import { Button } from "./ui/button";

const MAX_LISTED = 3;

interface AlertToastProps {
  items: RestockingItem[];
  problems: ProblemItem[];
  onDismiss: () => void;
}

/** Announces alerts raised while the dashboard is open. Stays until dismissed. */
export function AlertToast({ items, problems, onDismiss }: AlertToastProps) {
  const messages = [
    ...items.map((item) => ({
      key: item.key,
      text: `${item.title} is ${item.severity}`,
    })),
    ...problems.map((item) => ({
      key: `${item.shelfId}:${item.label}`,
      text: `${item.title}: ${item.label}`,
    })),
  ];
  return (
    // The live region stays mounted so screen readers announce what appears in it.
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-40 sm:left-auto sm:w-96"
    >
      {messages.length > 0 && (
        <div className="pointer-events-auto flex items-start gap-2 rounded-lg border border-destructive/30 bg-danger-background p-4 text-sm leading-5 text-destructive shadow-lg">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-bold">
              {messages.length === 1
                ? "New alert"
                : `${messages.length} new alerts`}
            </p>
            <ul className="space-y-1">
              {messages.slice(0, MAX_LISTED).map((item) => (
                <li key={item.key} className="wrap-anywhere">
                  {item.text}
                </li>
              ))}
            </ul>
            {messages.length > MAX_LISTED && (
              <p>and {messages.length - MAX_LISTED} more</p>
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
