// Lift Lab service worker.
// The production build replaces the `null` below with the build ID and the full
// asset list (ui/src/pwa/swBuild.ts). The Vite dev server serves this file as is,
// and the worker then caches and intercepts nothing.
const BUILD = null;

const CACHE_PREFIX = "lift-lab-shell-";
const CACHE_NAME = `${CACHE_PREFIX}${BUILD === null ? "dev" : BUILD.id}`;
const SHELL_URL = "/index.html";
/** Pathname -> SHA-256 of every file that belongs to this build. */
const ASSETS = new Map(BUILD === null ? [] : BUILD.assets);
/** Live data: never served or stored by the worker. Dexie is its only offline source. */
const NETWORK_ONLY = /^\/(api|ws|health|config\/ui)(\/|$)/;

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fetchAsset([url, expectedDigest]) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok || response.redirected) {
    throw new Error(`Precache of ${url} failed with HTTP ${response.status}`);
  }
  // A deploy that lands during install must not mix two builds in one cache.
  if ((await sha256Hex(await response.clone().arrayBuffer())) !== expectedDigest) {
    throw new Error(`${url} does not belong to build ${BUILD.id}`);
  }
  return [url, response];
}

// All or nothing: a rejected install leaves the previous worker and cache serving.
async function installShell() {
  if (BUILD === null) {
    return;
  }
  const responses = await Promise.all(Array.from(ASSETS, fetchAsset));
  // The same build can be installed again (redeploy) while its cache is in use.
  const existed = await caches.has(CACHE_NAME);
  try {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
  } catch (error) {
    if (!existed) {
      await caches.delete(CACHE_NAME);
    }
    throw error;
  }
}

async function activateShell() {
  // A newer worker that is still installing owns a cache this one does not know.
  // Leave the cleanup to that worker's activate.
  if (!self.registration.installing && !self.registration.waiting) {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map((name) => caches.delete(name)),
    );
  }
  await self.clients.claim();
}

async function fromShellCache(key, request) {
  const cached = await caches.match(key, { cacheName: CACHE_NAME, ignoreVary: true });
  // Only reached if the browser evicted the entry.
  return cached ?? fetch(request);
}

async function replyCacheStatus(replyTarget) {
  const cache = (await caches.has(CACHE_NAME)) ? await caches.open(CACHE_NAME) : null;
  const requests = cache === null ? [] : await cache.keys();
  replyTarget.postMessage({
    type: "CACHE_STATUS",
    cacheVersion: CACHE_NAME,
    cachedUrls: requests.map((request) => new URL(request.url).pathname),
    offlineCapable: BUILD !== null,
  });
}

// No skipWaiting here: the page asks for it from the "Update ready" banner.
self.addEventListener("install", (event) => {
  event.waitUntil(installShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(activateShell());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (BUILD === null || request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || NETWORK_ONLY.test(url.pathname)) {
    return;
  }

  const isAppRoute = request.mode === "navigate" && !url.pathname.split("/").pop().includes(".");
  const key = url.pathname === "/" || isAppRoute ? SHELL_URL : url.pathname;
  if (ASSETS.has(key)) {
    event.respondWith(fromShellCache(key, request));
  }
});

self.addEventListener("message", (event) => {
  const type = event.data?.type;
  if (type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
    return;
  }
  if (type === "GET_CACHE_STATUS") {
    const replyTarget = event.ports?.[0] ?? event.source;
    if (replyTarget) {
      event.waitUntil(replyCacheStatus(replyTarget));
    }
  }
});
