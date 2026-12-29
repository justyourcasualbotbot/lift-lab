// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ok } from "ws-error-typescript";
import { makeCatalogApiError } from "@/api/errorMap";
import { serverFetch, watchServerConnection } from "@/pwa/serverConnection";
import { RootShellLayout } from "@/routes/__root";
import { DashboardRouteView } from "@/routes/index";
import { reloadAfterReconnect, resetCatalogStore, useCatalogStore } from "@/stores/catalogStore";
import { selectConnection, useShellStore } from "@/stores/shellStore";

const connection = () => selectConnection(useShellStore.getState());
/** A reply of the server itself, which marks every one. */
const answer = (status = 200) => new Response("", { status, headers: { "X-Correlation-Id": "7" } });

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let stop: (() => void) | null = null;
let hidden = false;

function deviceOnline(value: boolean): void {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  deviceOnline(true);
  fetchMock = vi.fn<typeof fetch>(async () => answer());
  vi.stubGlobal("fetch", fetchMock);
  resetCatalogStore();
  useShellStore.getState().reset();
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("serverFetch", () => {
  it("is online only while the server itself answers", async () => {
    expect(connection()).toBe("connecting");
    await serverFetch("/api");
    expect(connection()).toBe("online");

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(serverFetch("/api")).rejects.toThrow("Failed to fetch");
    expect(connection()).toBe("no_server");

    // Any answer of the server counts, an error too.
    fetchMock.mockResolvedValueOnce(answer(500));
    await serverFetch("/api");
    expect(connection()).toBe("online");

    // A proxy answers for a stopped server, and a Wi-Fi login page for anything.
    for (const status of [502, 200]) {
      fetchMock.mockResolvedValueOnce(new Response("", { status }));
      await serverFetch("/api");
      expect(connection()).toBe("no_server");
      fetchMock.mockResolvedValueOnce(answer(503));
      await serverFetch("/api");
      expect(connection()).toBe("online");
    }
  });

  it("ignores a failure that is older than the last answer", async () => {
    let fail: (cause: Error) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((_resolve, reject) => {
        fail = reject;
      }),
    );
    const slow = serverFetch("/slow").catch(() => "failed");
    await serverFetch("/fast");
    fail(new Error("timed out"));
    expect(await slow).toBe("failed");
    expect(connection()).toBe("online");
  });
});

describe("watchServerConnection", () => {
  it("notices a lost server while idle, and its return", async () => {
    const onAnswer = vi.fn();
    stop = watchServerConnection(onAnswer);
    await vi.advanceTimersByTimeAsync(0);
    expect(connection()).toBe("online");
    expect(onAnswer).toHaveBeenCalledTimes(1);

    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(connection()).toBe("no_server");
    expect(onAnswer).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(async () => answer());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(connection()).toBe("online");
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  it("checks again soon after any other request failed", async () => {
    stop = watchServerConnection(() => {});
    await vi.advanceTimersByTimeAsync(0);
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await serverFetch("/api").catch(() => {});
    expect(connection()).toBe("no_server");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(connection()).toBe("online");
  });

  it("rests while the page is hidden and checks when it is shown", async () => {
    stop = watchServerConnection(() => {});
    await vi.advanceTimersByTimeAsync(0);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("says there is no network without asking the server", async () => {
    stop = watchServerConnection(() => {});
    await vi.advanceTimersByTimeAsync(0);
    deviceOnline(false);
    window.dispatchEvent(new Event("offline"));
    expect(connection()).toBe("no_network");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    deviceOnline(true);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(connection()).toBe("online");
  });
});

/** A request that ends only when it is aborted. */
const hang = (_input: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
  });

describe("checks that are cut off", () => {
  it("starts afresh after sleep, without calling the server offline", async () => {
    stop = watchServerConnection(() => {});
    await vi.advanceTimersByTimeAsync(0);
    fetchMock.mockImplementationOnce(hang);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const seen: string[] = [];
    const unsubscribe = useShellStore.subscribe(() => seen.push(connection()));
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60_000);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    unsubscribe();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(seen).not.toContain("no_server");
    expect(connection()).toBe("online");
  });

  it("does not wait for a dead check when the network changes", async () => {
    fetchMock.mockImplementationOnce(hang);
    stop = watchServerConnection(() => {});
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(connection()).toBe("online");
  });

  it("gives up on a server that does not reply", async () => {
    fetchMock.mockImplementation(hang);
    stop = watchServerConnection(() => {});
    await vi.advanceTimersByTimeAsync(4_999);
    expect(connection()).toBe("connecting");
    await vi.advanceTimersByTimeAsync(1);
    expect(connection()).toBe("no_server");
  });

  it("stops for good, and never checks a page opened in the background", async () => {
    const onAnswer = vi.fn();
    watchServerConnection(onAnswer)();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    hidden = true;
    stop = watchServerConnection(onAnswer);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("what the user sees", () => {
  it("shows offline with a red dot until the server answers", async () => {
    vi.useRealTimers();
    // The overview loads the programs; any answer would count as "online".
    fetchMock.mockImplementation(hang);
    window.scrollTo = () => {};
    const rootRoute = createRootRoute({ component: RootShellLayout });
    const router = createRouter({
      routeTree: rootRoute.addChildren([
        createRoute({
          getParentRoute: () => rootRoute,
          path: "/",
          component: DashboardRouteView,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(<RouterProvider router={router as never} />);
    const pill = await screen.findByTestId("network-state-pill");
    const badge = screen.getByTestId("connection-status-badge");
    useShellStore.getState().setSwState({ status: "ready" });
    expect(badge.textContent).toBe("Connecting…");

    act(() => useShellStore.getState().setServerReachable(false));
    for (const label of [badge, pill]) {
      expect(label.textContent).toBe("Offline • Not connected to server");
      expect(label.querySelector(".bg-danger")).not.toBeNull();
      expect(label.querySelector(".bg-success")).toBeNull();
    }
    act(() => useShellStore.getState().setServerReachable(true));
    expect(badge.textContent).toBe("Online • Offline Ready");
    expect(pill.textContent).toBe("Online");
    expect(badge.querySelector(".bg-success")).not.toBeNull();
    act(() => useShellStore.getState().setOnline(false));
    expect(badge.textContent).toBe("Offline • No network");
  });

  it("replaces saved copies after a reconnect, and leaves live data alone", async () => {
    vi.useRealTimers();
    const listPrograms = vi.fn(async () => ok([]));
    const listExercises = vi.fn(async () =>
      ok({ masterExercises: [], overlays: [], equipmentProfiles: [], pinnedNotes: [] }),
    );
    useCatalogStore.getState().setApiClient({
      listPrograms,
      listExercises,
      listMuscleGroups: async () => ok([]),
    } as never);
    useCatalogStore.setState({
      programsStatus: "ready",
      programsSource: "cache",
      catalogStatus: "ready",
      catalogSource: "live",
    });
    reloadAfterReconnect();
    await waitFor(() => expect(useCatalogStore.getState().programsSource).toBe("live"));
    reloadAfterReconnect();
    expect(listPrograms).toHaveBeenCalledTimes(1);
    expect(listExercises).not.toHaveBeenCalled();

    // A failed connection is retried; an error of the server itself is not.
    const failed = (code: "NETWORK_ERROR" | "PERMISSION_DENIED") =>
      useCatalogStore.setState({
        programsStatus: "error",
        programsSource: null,
        programsError: makeCatalogApiError({ code, message: code }),
      });
    failed("PERMISSION_DENIED");
    reloadAfterReconnect();
    expect(listPrograms).toHaveBeenCalledTimes(1);
    failed("NETWORK_ERROR");
    reloadAfterReconnect();
    await waitFor(() => expect(useCatalogStore.getState().programsStatus).toBe("ready"));
    expect(listPrograms).toHaveBeenCalledTimes(2);
  });
});
