// Executes public/sw.js, after the real build injection, against fake Cache
// Storage, clients and server.
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { injectServiceWorkerBuild, type SwBuild } from "@/pwa/swBuild";

const uiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_TEMPLATE = join(uiRoot, "public/sw.js");
const ORIGIN = "http://lift.test";

type Files = Readonly<Record<string, string>>;

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function filesForBuild(tag: string): Files {
  return {
    "/index.html": `<html><script src="/assets/app-${tag}.js"></script></html>`,
    [`/assets/app-${tag}.js`]: `console.log("${tag}")`,
    "/icon.svg": "<svg></svg>",
  };
}

async function buildDist(
  files: Files,
  extraTemplate = "",
): Promise<{ readonly build: SwBuild; readonly source: string }> {
  const dir = await mkdtemp(join(tmpdir(), "ll-sw-"));
  tempDirs.push(dir);
  await mkdir(join(dir, "assets"));
  for (const [url, body] of Object.entries(files)) {
    await writeFile(join(dir, url), body);
  }
  await copyFile(WORKER_TEMPLATE, join(dir, "sw.js"));
  if (extraTemplate !== "") {
    await writeFile(join(dir, "sw.js"), (await readFile(WORKER_TEMPLATE, "utf8")) + extraTemplate);
  }
  const build = await injectServiceWorkerBuild(dir);
  return { build, source: await readFile(join(dir, "sw.js"), "utf8") };
}

function pathOf(input: string | Request): string {
  return new URL(typeof input === "string" ? input : input.url, ORIGIN).pathname;
}

class FakeCache {
  readonly entries = new Map<string, Response>();
  failPuts = false;

  async put(url: string, response: Response): Promise<void> {
    if (this.failPuts) {
      throw new Error("QuotaExceededError");
    }
    this.entries.set(pathOf(url), response);
  }

  async keys(): Promise<Request[]> {
    return Array.from(this.entries.keys(), (path) => new Request(`${ORIGIN}${path}`));
  }
}

class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();
  failPuts = false;

  async open(name: string): Promise<FakeCache> {
    const cache = this.stores.get(name) ?? new FakeCache();
    cache.failPuts = this.failPuts;
    this.stores.set(name, cache);
    return cache;
  }

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }

  async keys(): Promise<string[]> {
    return Array.from(this.stores.keys());
  }

  async match(key: string, options: { cacheName: string }): Promise<Response | undefined> {
    return this.stores.get(options.cacheName)?.entries.get(pathOf(key))?.clone();
  }
}

/** The origin server plus the browser's caches, shared by successive workers. */
function createOrigin() {
  const caches = new FakeCacheStorage();
  let served: Files = {};
  const requested: string[] = [];

  const fetchFromServer = async (input: string | Request): Promise<Response> => {
    const path = pathOf(input);
    requested.push(path);
    const body = served[path];
    return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
  };

  const startWorker = (source: string) => {
    const listeners = new Map<string, (event: unknown) => void>();
    const calls = { skipWaiting: 0, claim: 0 };
    const registration: { installing: object | null; waiting: object | null } = {
      installing: null,
      waiting: null,
    };
    const scope = {
      location: new URL(ORIGIN),
      registration,
      clients: {
        claim: async () => {
          calls.claim += 1;
        },
      },
      skipWaiting: async () => {
        calls.skipWaiting += 1;
      },
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners.set(type, listener);
      },
    };
    new Function("self", "caches", "fetch", source)(scope, caches, fetchFromServer);

    const dispatch = async (type: string, event: Record<string, unknown> = {}): Promise<void> => {
      const pending: Promise<unknown>[] = [];
      listeners.get(type)?.({
        ...event,
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      });
      await Promise.all(pending);
    };

    /** Resolves to null when the worker leaves the request to the browser. */
    const request = async (
      path: string,
      init: { mode?: string; method?: string } = {},
    ): Promise<string | null> => {
      let answer: Promise<Response> | null = null;
      listeners.get("fetch")?.({
        request: {
          url: new URL(path, ORIGIN).href,
          method: init.method ?? "GET",
          mode: init.mode ?? "cors",
        },
        respondWith: (response: Promise<Response>) => {
          answer = response;
        },
      });
      return answer === null ? null : (await (answer as Promise<Response>)).text();
    };

    return { calls, registration, dispatch, request };
  };

  return {
    caches,
    requested,
    startWorker,
    deploy(files: Files) {
      served = files;
    },
  };
}

const cacheName = (build: SwBuild): string => `lift-lab-shell-${build.id}`;

describe("service worker build injection", () => {
  it("derives the ID from content: stable when unchanged, new when a file or the worker changes", async () => {
    const first = await buildDist(filesForBuild("a"));
    const again = await buildDist(filesForBuild("a"));
    const otherAsset = await buildDist({ ...filesForBuild("a"), "/icon.svg": "<svg/>" });
    const otherWorker = await buildDist(filesForBuild("a"), "\n// changed worker\n");

    expect(first.build.id).toMatch(/^[0-9a-f]{16}$/);
    expect(again.source).toBe(first.source);
    expect(otherAsset.build.id).not.toBe(first.build.id);
    expect(otherWorker.build.id).not.toBe(first.build.id);
  });

  it("lists every file of the build except sw.js and source maps", async () => {
    const { build } = await buildDist({
      ...filesForBuild("a"),
      "/assets/app-a.js.map": "{}",
    });

    expect(build.assets.map(([url]) => url)).toEqual([
      "/assets/app-a.js",
      "/icon.svg",
      "/index.html",
    ]);
  });
});

describe("service worker behaviour", () => {
  it("precaches the whole shell on install without skipping the waiting phase", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    const worker = origin.startWorker(a.source);

    await worker.dispatch("install");

    const cache = origin.caches.stores.get(cacheName(a.build));
    expect(Array.from(cache?.entries.keys() ?? []).sort()).toEqual([
      "/assets/app-a.js",
      "/icon.svg",
      "/index.html",
    ]);
    expect(worker.calls.skipWaiting).toBe(0);
  });

  it.each([
    [
      "an asset is missing",
      (files: Files) =>
        Object.fromEntries(Object.entries(files).filter(([url]) => url !== "/icon.svg")),
    ],
    [
      "a later deploy replaced a file mid-install",
      (files: Files) => ({ ...files, "/index.html": filesForBuild("c")["/index.html"] ?? "" }),
    ],
  ])("fails the install and keeps the old worker serving when %s", async (_label, damage) => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    const b = await buildDist(filesForBuild("b"));
    origin.deploy(filesForBuild("a"));
    const oldWorker = origin.startWorker(a.source);
    await oldWorker.dispatch("install");
    await oldWorker.dispatch("activate");

    origin.deploy(damage(filesForBuild("b")));
    const newWorker = origin.startWorker(b.source);
    await expect(newWorker.dispatch("install")).rejects.toThrow();

    expect(await origin.caches.keys()).toEqual([cacheName(a.build)]);
    expect(await oldWorker.request("/", { mode: "navigate" })).toBe(
      filesForBuild("a")["/index.html"],
    );
    expect(await oldWorker.request("/assets/app-a.js")).toBe('console.log("a")');
  });

  it("removes a half-written cache, but never one that already existed", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    origin.caches.failPuts = true;
    await expect(origin.startWorker(a.source).dispatch("install")).rejects.toThrow("Quota");
    expect(await origin.caches.keys()).toEqual([]);

    origin.caches.failPuts = false;
    await origin.startWorker(a.source).dispatch("install");
    origin.caches.failPuts = true;
    await expect(origin.startWorker(a.source).dispatch("install")).rejects.toThrow("Quota");
    expect(await origin.caches.keys()).toEqual([cacheName(a.build)]);
  });

  it("deletes older shell caches on activate, leaving unrelated caches alone", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    await origin.caches.open("lift-lab-shell-v1");
    await origin.caches.open("someone-elses-cache");
    const worker = origin.startWorker(a.source);

    await worker.dispatch("install");
    await worker.dispatch("activate");

    expect((await origin.caches.keys()).sort()).toEqual(
      [cacheName(a.build), "someone-elses-cache"].sort(),
    );
    expect(worker.calls.claim).toBe(1);
  });

  it("leaves cache cleanup to a newer worker that is still installing", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    await origin.caches.open("lift-lab-shell-newer");
    const worker = origin.startWorker(a.source);
    await worker.dispatch("install");
    worker.registration.installing = {};

    await worker.dispatch("activate");

    expect(await origin.caches.keys()).toContain("lift-lab-shell-newer");
  });

  it("serves navigations and assets of its own build only, even after a newer deploy", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    const worker = origin.startWorker(a.source);
    await worker.dispatch("install");

    origin.deploy(filesForBuild("b"));
    origin.requested.length = 0;

    for (const path of ["/", "/registry", "/programs/abc-123", "/index.html"]) {
      expect(await worker.request(path, { mode: "navigate" })).toBe(
        filesForBuild("a")["/index.html"],
      );
    }
    expect(await worker.request("/assets/app-a.js")).toBe('console.log("a")');
    expect(await worker.request("/icon.svg", { mode: "navigate" })).toBe("<svg></svg>");
    expect(origin.requested).toEqual([]);
    // Another build's asset is left to the network and never stored here.
    expect(await worker.request("/assets/app-b.js")).toBeNull();
  });

  it("never intercepts live data, sockets, writes or other origins", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    const worker = origin.startWorker(a.source);
    await worker.dispatch("install");

    for (const path of ["/api", "/api/programs", "/ws", "/health", "/config/ui"]) {
      expect(await worker.request(path), path).toBeNull();
      expect(await worker.request(path, { mode: "navigate" }), path).toBeNull();
    }
    expect(await worker.request("/", { method: "POST" })).toBeNull();
    expect(await worker.request("http://elsewhere.test/index.html")).toBeNull();
  });

  it("skips waiting only on request and reports its real cache name", async () => {
    const origin = createOrigin();
    const a = await buildDist(filesForBuild("a"));
    origin.deploy(filesForBuild("a"));
    const worker = origin.startWorker(a.source);
    await worker.dispatch("install");

    const replies: unknown[] = [];
    await worker.dispatch("message", {
      data: { type: "GET_CACHE_STATUS" },
      ports: [{ postMessage: (payload: unknown) => replies.push(payload) }],
    });
    expect(replies).toEqual([
      expect.objectContaining({ cacheVersion: cacheName(a.build), offlineCapable: true }),
    ]);

    await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
    expect(worker.calls.skipWaiting).toBe(1);
  });

  it("caches and intercepts nothing when served uninjected by the dev server", async () => {
    const origin = createOrigin();
    origin.deploy(filesForBuild("a"));
    const worker = origin.startWorker(await readFile(WORKER_TEMPLATE, "utf8"));

    await worker.dispatch("install");
    await worker.dispatch("activate");

    expect(origin.requested).toEqual([]);
    expect(await origin.caches.keys()).toEqual([]);
    expect(await worker.request("/", { mode: "navigate" })).toBeNull();
  });
});
