// Reads the local data again once the storage works, also without a server: an old tab that
// blocked it was closed, or the lifter came back to the app.
import type { LiftLabDb } from "@/storage/db";
import { useSyncStore } from "@/stores/syncStore";
import { useWorkoutStore } from "@/stores/workoutStore";

/** Does nothing while there is no storage problem. */
export function retryStorage(): void {
  const sync = useSyncStore.getState();
  if (sync.storageError !== null) {
    void sync.refresh();
  }
  const workout = useWorkoutStore.getState();
  if (workout.status === "unreadable") {
    void workout.load();
  }
}

export function watchStorage(
  db: LiftLabDb | null,
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">,
  retry: () => void = retryStorage,
): () => void {
  // Later: Dexie lets nobody read before all its "ready" listeners are done.
  const onReady = (): void => {
    setTimeout(retry, 0);
  };
  const onVisibility = (): void => {
    if (!page.hidden) {
      retry();
    }
  };
  db?.on("ready", onReady, true);
  page.addEventListener("visibilitychange", onVisibility);
  return () => {
    db?.on.ready.unsubscribe(onReady);
    page.removeEventListener("visibilitychange", onVisibility);
  };
}
