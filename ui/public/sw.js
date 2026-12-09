const CACHE_NAME = "lift-lab-shell-v1";
const CORE_SHELL_URLS = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

function extractHashedAssetUrls(htmlText) {
  const urls = new Set();
  const attrPattern = /(?:src|href)=["'](\/assets\/[^"']+)["']/g;
  let match = attrPattern.exec(htmlText);
  while (match !== null) {
    if (match[1]) {
      urls.add(match[1]);
    }
    match = attrPattern.exec(htmlText);
  }
  return Array.from(urls);
}

async function precacheShell() {
  const cache = await caches.open(CACHE_NAME);

  // Cache static shell files first.
  await Promise.allSettled(
    CORE_SHELL_URLS.map(async (url) => {
      try {
        const response = await fetch(url, { cache: "no-cache" });
        if (response.ok) {
          await cache.put(url, response.clone());
        }
      } catch {
        // Ignore transient offline errors during install.
      }
    }),
  );

  // Discover Vite-hashed /assets/* bundles from index.html so the very first
  // Airplane-Mode reload works immediately after SW activation.
  try {
    const indexResponse = (await cache.match("/index.html")) ?? (await cache.match("/"));
    if (indexResponse) {
      const htmlText = await indexResponse.clone().text();
      const assetUrls = extractHashedAssetUrls(htmlText);
      await Promise.allSettled(
        assetUrls.map(async (assetUrl) => {
          try {
            const response = await fetch(assetUrl, { cache: "no-cache" });
            if (response.ok) {
              await cache.put(assetUrl, response.clone());
            }
          } catch {
            // Individual asset fetch failures will be retried dynamically.
          }
        }),
      );
    }
  } catch {
    // Ignore HTML parsing issues in non-production environments.
  }

  // Warm /config/ui in cache as best effort.
  try {
    const configResponse = await fetch("/config/ui", { cache: "no-cache" });
    if (configResponse.ok) {
      await cache.put("/config/ui", configResponse.clone());
    }
  } catch {
    // Offline or backend unavailable during install.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheShell().then(() => {
      return self.skipWaiting();
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_NAME)
            .map((staleName) => caches.delete(staleName)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function handleNetworkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  if (typeof self.navigator !== "undefined" && self.navigator.onLine === false) {
    const cachedOffline = await cache.match(request);
    if (cachedOffline) {
      return cachedOffline;
    }
    return Response.error();
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cached = await cache.match(request);
    if (cached) {
      return cached;
    }
    return Response.error();
  }
}

async function handleNavigationRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  const cachedShell = (await cache.match("/")) ?? (await cache.match("/index.html"));

  if (cachedShell) {
    // Background refresh keeps the cached shell fresh when online without
    // blocking offline / lie-fi cold boot or triggering offline fetch errors.
    if (typeof self.navigator === "undefined" || self.navigator.onLine !== false) {
      void fetch("/index.html", { cache: "no-cache" })
        .then(async (freshResponse) => {
          if (freshResponse.ok) {
            await cache.put("/", freshResponse.clone());
            await cache.put("/index.html", freshResponse.clone());
          }
        })
        .catch(() => {
          // Offline — cached shell already served cleanly.
        });
    }
    return cachedShell;
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      await cache.put("/", networkResponse.clone());
      await cache.put("/index.html", networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const fallback = (await cache.match("/index.html")) ?? (await cache.match("/"));
    if (fallback) {
      return fallback;
    }
    return Response.error();
  }
}

async function handleStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok && networkResponse.type === "basic") {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    return Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (url.pathname === "/config/ui" || url.pathname.startsWith("/api/")) {
    event.respondWith(handleNetworkFirst(request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  event.respondWith(handleStaticAsset(request));
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") {
    return;
  }

  if (data.type === "SKIP_WAITING") {
    void self.skipWaiting();
    return;
  }

  if (data.type === "GET_CACHE_STATUS") {
    const replyTarget = event.ports?.[0] ?? event.source;
    event.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.keys())
        .then((requests) => {
          const payload = {
            type: "CACHE_STATUS",
            cacheVersion: CACHE_NAME,
            cachedUrls: requests.map((req) => new URL(req.url).pathname),
          };
          if (replyTarget && typeof replyTarget.postMessage === "function") {
            replyTarget.postMessage(payload);
          }
        }),
    );
  }
});
