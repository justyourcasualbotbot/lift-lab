import { useSyncExternalStore } from "react";

/** The three layouts of the UI guidelines: below 640 px, up to 1023 px, and wider. */
export type ViewportClass = "mobile" | "split" | "desktop";

const SPLIT_QUERY = "(min-width: 640px)";
const DESKTOP_QUERY = "(min-width: 1024px)";

function canMatch(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function";
}

function subscribe(listener: () => void): () => void {
  if (!canMatch()) {
    return () => {};
  }
  const queries = [window.matchMedia(SPLIT_QUERY), window.matchMedia(DESKTOP_QUERY)];
  for (const query of queries) {
    query.addEventListener("change", listener);
  }
  return () => {
    for (const query of queries) {
      query.removeEventListener("change", listener);
    }
  };
}

function read(): ViewportClass {
  if (!canMatch() || window.matchMedia(DESKTOP_QUERY).matches) {
    return "desktop";
  }
  return window.matchMedia(SPLIT_QUERY).matches ? "split" : "mobile";
}

export function useViewportClass(): ViewportClass {
  return useSyncExternalStore(subscribe, read, () => "desktop" as const);
}
