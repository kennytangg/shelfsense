import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
/** Opt-in phase timing (SHELFSENSE_TIMING=1); a no-op wrapper otherwise. */
const enabled = () => process.env.SHELFSENSE_TIMING === "1";
const storage = new AsyncLocalStorage<{ count: number }>();
export function recordQuery() {
  const store = storage.getStore();
  if (store) store.count++;
}
export async function timed<T>(
  label: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!enabled()) return work();
  const start = performance.now(),
    parent = storage.getStore(),
    scope = { count: 0 };
  try {
    return await storage.run(scope, work);
  } finally {
    if (parent) parent.count += scope.count;
    console.log(
      `[timing] ${label} ${Math.round(performance.now() - start)}ms queries=${scope.count}`,
    );
  }
}
