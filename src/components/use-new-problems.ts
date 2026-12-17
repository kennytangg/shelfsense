"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { newProblems, problemKeys, type ProblemItem } from "./dashboard-alerts";

/** Problems found since the dashboard opened, until dismissed or resolved. */
export function useNewProblems(items: ProblemItem[], loaded: boolean) {
  const previous = useRef<ReadonlySet<string> | null>(null);
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!loaded) return;
    const fresh = problemKeys(newProblems(previous.current, items));
    const present = problemKeys(items);
    previous.current = present;
    // A problem that went away stops being announced, and can be announced again.
    setKeys(
      (current) =>
        new Set([...current, ...fresh].filter((key) => present.has(key))),
    );
  }, [items, loaded]);
  const dismiss = useCallback(() => setKeys(new Set()), []);
  return {
    fresh: items.filter((item) => keys.has(`${item.shelfId}:${item.label}`)),
    dismiss,
  };
}
