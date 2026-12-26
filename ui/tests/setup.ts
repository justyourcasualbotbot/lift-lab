// Runs before every test file. DOM tests opt in with `// @vitest-environment jsdom`
// and get fake IndexedDB plus Testing Library cleanup; Node tests get neither.
import { afterEach } from "vitest";

if (typeof window !== "undefined") {
  // Must load before anything imports Dexie, which reads indexedDB at import time.
  await import("fake-indexeddb/auto");
  const { cleanup } = await import("@testing-library/react");
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  afterEach(cleanup);
}
