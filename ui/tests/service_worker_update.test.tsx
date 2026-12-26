// @vitest-environment jsdom
// Page side of the update flow: registration, banner, reload rules.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker, type SwRegistrationState } from "@/pwa/registerSw";
import { UpdateBanner } from "@/pwa/UpdateBanner";
import { setUnsavedChanges } from "@/pwa/unsavedChanges";
import { useShellStore } from "@/stores/shellStore";

class FakeWorker extends EventTarget {
  readonly messages: string[] = [];

  constructor(
    public state: ServiceWorkerState,
    readonly cacheVersion: string,
  ) {
    super();
  }

  postMessage(message: { type: string }, ports?: MessagePort[]): void {
    this.messages.push(message.type);
    ports?.[0]?.postMessage({
      cacheVersion: this.cacheVersion,
      cachedUrls: ["/index.html"],
      offlineCapable: true,
    });
  }

  become(state: ServiceWorkerState): void {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
}

class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  readonly registration = new FakeRegistration();
  private markReady: () => void = () => {};
  readonly ready: Promise<FakeRegistration> = new Promise((resolve) => {
    this.markReady = () => resolve(this.registration);
  });

  async register(): Promise<FakeRegistration> {
    return this.registration;
  }

  /** What clients.claim() does to a page. */
  takeControl(worker: FakeWorker): void {
    this.registration.waiting = null;
    this.registration.installing = null;
    this.registration.active = worker;
    this.controller = worker;
    worker.state = "activated";
    this.markReady();
    this.dispatchEvent(new Event("controllerchange"));
  }
}

function installContainer(container: FakeContainer): void {
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: container });
}

/** A page controlled by build A, with build B installed and waiting. */
function pageWithWaitingUpdate() {
  const container = new FakeContainer();
  const oldWorker = new FakeWorker("activated", "lift-lab-shell-a");
  const newWorker = new FakeWorker("installed", "lift-lab-shell-b");
  container.takeControl(oldWorker);
  container.registration.waiting = newWorker;
  installContainer(container);
  return { container, newWorker };
}

async function mount(reload: () => void) {
  render(<UpdateBanner />);
  await act(() =>
    registerServiceWorker(
      (state: SwRegistrationState) => useShellStore.getState().setSwState(state),
      reload,
    ),
  );
}

describe("service worker update flow", () => {
  beforeEach(() => {
    useShellStore.getState().reset();
    setUnsavedChanges("test-editor", false);
  });

  it("does not reload or show a banner on the very first install", async () => {
    const container = new FakeContainer();
    installContainer(container);
    const worker = new FakeWorker("installing", "lift-lab-shell-a");
    container.registration.installing = worker;
    const reload = vi.fn();

    render(<UpdateBanner />);
    const registered = registerServiceWorker(
      (state) => useShellStore.getState().setSwState(state),
      reload,
    );
    await act(async () => {
      await Promise.resolve();
      worker.become("installed");
      container.takeControl(worker);
      await registered;
    });

    await waitFor(() => expect(useShellStore.getState().swStatus).toBe("ready"));
    expect(useShellStore.getState().swCacheVersion).toBe("lift-lab-shell-a");
    expect(screen.queryByTestId("update-banner")).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reports an error instead of hanging when the first install fails", async () => {
    const container = new FakeContainer();
    installContainer(container);
    const worker = new FakeWorker("installing", "lift-lab-shell-a");
    container.registration.installing = worker;

    const registered = registerServiceWorker((state) => useShellStore.getState().setSwState(state));
    await Promise.resolve();
    container.registration.installing = null;
    worker.become("redundant");

    expect((await registered).ok).toBe(false);
    expect(useShellStore.getState().swStatus).toBe("error");
  });

  it("keeps the old worker until the button is pressed, then reloads exactly once", async () => {
    const { container, newWorker } = pageWithWaitingUpdate();
    const reload = vi.fn();
    await mount(reload);

    expect(screen.getByTestId("update-banner").textContent).toContain("Update ready");
    expect(useShellStore.getState().swCacheVersion).toBe("lift-lab-shell-a");
    expect(newWorker.messages).not.toContain("SKIP_WAITING");

    await userEvent.click(screen.getByTestId("update-apply-btn"));
    expect(newWorker.messages).toEqual(["SKIP_WAITING"]);
    expect(reload).not.toHaveBeenCalled();

    act(() => {
      container.takeControl(newWorker);
      container.dispatchEvent(new Event("controllerchange"));
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("announces an update that finishes installing while the page is open", async () => {
    const container = new FakeContainer();
    container.takeControl(new FakeWorker("activated", "lift-lab-shell-a"));
    installContainer(container);
    await mount(vi.fn());
    expect(screen.queryByTestId("update-banner")).toBeNull();

    const newWorker = new FakeWorker("installing", "lift-lab-shell-b");
    act(() => {
      container.registration.installing = newWorker;
      container.registration.dispatchEvent(new Event("updatefound"));
      container.registration.installing = null;
      container.registration.waiting = newWorker;
      newWorker.become("installed");
    });

    expect(screen.getByTestId("update-banner")).toBeDefined();
  });

  it("does not reload a second tab by itself when another tab activates the update", async () => {
    const { container, newWorker } = pageWithWaitingUpdate();
    const reload = vi.fn();
    await mount(reload);

    act(() => container.takeControl(newWorker));

    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByTestId("update-banner").textContent).toContain("was updated");
    await userEvent.click(screen.getByTestId("update-apply-btn"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("warns about unsaved changes and reloads only after the user discards them", async () => {
    const { container, newWorker } = pageWithWaitingUpdate();
    const reload = vi.fn();
    setUnsavedChanges("test-editor", true);
    await mount(reload);

    await userEvent.click(screen.getByTestId("update-apply-btn"));
    expect(screen.getByTestId("update-banner").textContent).toContain("unsaved changes");
    expect(newWorker.messages).not.toContain("SKIP_WAITING");

    await userEvent.click(screen.getByTestId("update-cancel-btn"));
    expect(screen.getByTestId("update-banner").textContent).toContain("Update ready");

    await userEvent.click(screen.getByTestId("update-apply-btn"));
    await userEvent.click(screen.getByTestId("update-discard-btn"));
    act(() => container.takeControl(newWorker));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("holds the reload when changes appear between the press and the takeover", async () => {
    const { container, newWorker } = pageWithWaitingUpdate();
    const reload = vi.fn();
    await mount(reload);

    await userEvent.click(screen.getByTestId("update-apply-btn"));
    act(() => {
      setUnsavedChanges("test-editor", true);
      container.takeControl(newWorker);
    });

    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("update-apply-btn"));
    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("update-discard-btn"));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
