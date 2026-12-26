// Knows whether the server answers. `navigator.onLine` only says that the device
// has some network, which is also true on mobile data away from home.
import { useShellStore } from "@/stores/shellStore";

export const SERVER_CHECK_TIMEOUT_MS = 5_000;
const CHECK_WHILE_ONLINE_MS = 30_000;
const CHECK_WHILE_OFFLINE_MS = 5_000;

let answers = 0;

/**
 * `fetch` that records whether the server answered. Only the server's own replies
 * count: they carry this header, a proxy's or a login page's do not.
 */
export async function serverFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  isCancelled: () => boolean = () => false,
): Promise<Response> {
  const answersBefore = answers;
  const report = (reachable: boolean): void => {
    if (reachable) {
      answers += 1;
    } else if (isCancelled() || answers !== answersBefore) {
      return; // Says nothing, or something newer was answered meanwhile.
    }
    useShellStore.getState().setServerReachable(reachable);
  };
  try {
    const response = await globalThis.fetch(input, init);
    report(response.headers.has("X-Correlation-Id"));
    return response;
  } catch (cause) {
    report(false);
    throw cause;
  }
}

/**
 * Keeps the connection state current while the page is visible. `onAnswer` runs
 * when the server is reachable again and after every check it answers.
 */
export function watchServerConnection(onAnswer: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: AbortController | null = null;
  let stopped = false;
  const reachable = (): boolean => useShellStore.getState().serverReachable === true;
  const answered = (): void => {
    useShellStore.getState().countServerAnswer();
    onAnswer();
  };

  /** Also drops a running check: after sleep or a network change it proves nothing. */
  const pause = (): void => {
    clearTimeout(timer);
    running?.abort();
    running = null;
  };

  const schedule = (): void => {
    clearTimeout(timer);
    if (!stopped && !document.hidden) {
      timer = setTimeout(check, reachable() ? CHECK_WHILE_ONLINE_MS : CHECK_WHILE_OFFLINE_MS);
    }
  };

  const check = async (): Promise<void> => {
    pause();
    // Without any network a request can only fail; "online" starts the next check.
    if (stopped || document.hidden || navigator.onLine === false) {
      return;
    }
    const mine = new AbortController();
    running = mine;
    const isCancelled = (): boolean => running !== mine;
    const timeout = setTimeout(() => mine.abort(), SERVER_CHECK_TIMEOUT_MS);
    try {
      await serverFetch("/health", { cache: "no-store", signal: mine.signal }, isCancelled);
    } catch {
      // Recorded by serverFetch.
    }
    clearTimeout(timeout);
    if (isCancelled()) {
      return;
    }
    running = null;
    if (reachable()) {
      answered();
    }
    schedule();
  };

  const unsubscribe = useShellStore.subscribe((state, previous) => {
    // A running check does both of these when it ends.
    if (state.serverReachable === previous.serverReachable || running !== null) {
      return;
    }
    schedule();
    if (state.serverReachable === true) {
      answered();
    }
  });
  const handleOnline = (): void => {
    useShellStore.getState().setOnline(true);
    void check();
  };
  const handleOffline = (): void => {
    useShellStore.getState().setOnline(false);
    pause();
  };
  const handleVisibility = (): void => {
    void check();
  };
  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  document.addEventListener("visibilitychange", handleVisibility);
  void check();

  return () => {
    stopped = true;
    pause();
    unsubscribe();
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
    document.removeEventListener("visibilitychange", handleVisibility);
  };
}
