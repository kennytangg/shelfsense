"use client";
import { useSyncExternalStore } from "react";

/**
 * Client-side links change the hash with pushState, which fires no hashchange
 * event, so the Navigation API is the main signal. The others cover browsers
 * without it.
 */
function subscribe(onChange: () => void): () => void {
  // Next.js pushes the URL from inside a commit, where React drops updates.
  const notify = () => queueMicrotask(onChange);
  const { navigation } = window as { navigation?: EventTarget };
  navigation?.addEventListener("currententrychange", notify);
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    navigation?.removeEventListener("currententrychange", notify);
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
}

export function useLocationHash(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
}
