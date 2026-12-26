// Deploying a second build over an installed one. Self-contained: builds the app
// twice and serves it from a static server on a free port (no C++ server).
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { build, type Plugin } from "vite";

const uiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

/** Stamps a build so the page can tell which one its HTML and its script come from. */
function markBuild(tag: string): Plugin {
  return {
    name: "e2e-build-mark",
    enforce: "pre",
    transform(code, id) {
      return id.endsWith("/src/main.tsx")
        ? `${code}\ndocument.documentElement.dataset["llScript"] = "${tag}";`
        : null;
    },
    transformIndexHtml: () => [{ tag: "meta", attrs: { name: "ll-html", content: tag } }],
  };
}

async function buildApp(tag: string, outDir: string): Promise<void> {
  await build({
    root: uiRoot,
    configFile: join(uiRoot, "vite.config.ts"),
    logLevel: "silent",
    plugins: [markBuild(tag)],
    build: { outDir, emptyOutDir: true },
  });
}

/** A static host whose document root can be swapped (deploy) or shut down (offline). */
async function startSite(initialDir: string) {
  const uiConfig = await readFile(resolve(uiRoot, "../config/ui.json"), "utf8");
  let dir = initialDir;
  let server: Server | null = null;
  let port = 0;

  const listen = async (): Promise<void> => {
    const next = createServer(async (request, response) => {
      const path = normalize(new URL(request.url ?? "/", "http://site").pathname);
      if (path === "/config/ui") {
        response.writeHead(200, { "content-type": "application/json" }).end(uiConfig);
        return;
      }
      const file = extname(path) === "" ? "/index.html" : path;
      try {
        const body = await readFile(join(dir, file));
        response
          .writeHead(200, {
            "content-type": MIME_TYPES[extname(file)] ?? "application/octet-stream",
            "cache-control": file.startsWith("/assets/")
              ? "public, max-age=31536000, immutable"
              : "no-cache",
          })
          .end(body);
      } catch {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((done) => next.listen(port, "127.0.0.1", done));
    port = (next.address() as AddressInfo).port;
    server = next;
  };

  const stop = async (): Promise<void> => {
    const current = server;
    server = null;
    if (current !== null) {
      current.closeAllConnections();
      await new Promise((done) => current.close(done));
    }
  };

  await listen();
  return {
    url: `http://127.0.0.1:${port}/`,
    deploy(nextDir: string) {
      dir = nextDir;
    },
    stop,
    start: listen,
  };
}

type Site = Awaited<ReturnType<typeof startSite>>;

const builtFrom = (page: Page) =>
  page.evaluate(() => ({
    html: document.querySelector('meta[name="ll-html"]')?.getAttribute("content") ?? null,
    script: document.documentElement.dataset["llScript"] ?? null,
  }));

const BUILD_A = { html: "A", script: "A" };
const BUILD_B = { html: "B", script: "B" };

const cacheNames = (page: Page) => page.evaluate(() => caches.keys());

function countLoads(page: Page): () => number {
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  return () => loads;
}

/** First visit: the worker installs, claims the page, and the page does not reload. */
async function installFirstBuild(page: Page, site: Site): Promise<string> {
  const loads = countLoads(page);
  await page.goto(site.url);
  await expect(page.getByTestId("sw-status-value")).toHaveText("ready");
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await expect(page.getByTestId("update-banner")).toHaveCount(0);
  expect(loads()).toBe(1);
  const [name, ...others] = await cacheNames(page);
  expect(others).toEqual([]);
  expect(name).toMatch(/^lift-lab-shell-[0-9a-f]{16}$/);
  await expect(page.getByTestId("pwa-readiness-card")).toContainText(name ?? "");
  return name ?? "";
}

async function expectOfflineBoot(
  page: Page,
  context: BrowserContext,
  site: Site,
  expected: typeof BUILD_A,
): Promise<void> {
  await site.stop();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("shell-dashboard")).toBeVisible();
  expect(await builtFrom(page)).toEqual(expected);
  await context.setOffline(false);
  await site.start();
}

test.describe("Service Worker update between two builds", () => {
  let workDir = "";
  let distA = "";
  let distB = "";
  let site: Site;

  test.beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "ll-pwa-"));
    distA = join(workDir, "a");
    distB = join(workDir, "b");
    await buildApp("A", distA);
    await buildApp("B", distB);
  });

  test.afterAll(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  test.beforeEach(async () => {
    site = await startSite(distA);
  });

  test.afterEach(async () => {
    await site.stop();
  });

  test("works offline before and after the update, and reloads once on request", async ({
    page,
    context,
  }) => {
    const cacheA = await installFirstBuild(page, site);
    expect(await builtFrom(page)).toEqual(BUILD_A);

    site.deploy(distB);
    await page.reload();
    await expect(page.getByTestId("update-banner")).toBeVisible();
    expect(await builtFrom(page)).toEqual(BUILD_A);
    expect(await cacheNames(page)).toHaveLength(2);

    await expectOfflineBoot(page, context, site, BUILD_A);
    await expect(page.getByTestId("update-banner")).toBeVisible();

    const loads = countLoads(page);
    await page.getByTestId("update-apply-btn").click();
    await expect.poll(() => builtFrom(page).catch(() => null)).toEqual(BUILD_B);
    await expect(page.getByTestId("sw-status-value")).toHaveText("ready");
    await expect(page.getByTestId("update-banner")).toHaveCount(0);
    expect(loads()).toBe(1);

    const [cacheB, ...others] = await cacheNames(page);
    expect(others).toEqual([]);
    expect(cacheB).not.toBe(cacheA);
    await expect(page.getByTestId("pwa-readiness-card")).toContainText(cacheB ?? "");

    await expectOfflineBoot(page, context, site, BUILD_B);
  });

  test("reloads only the tab that asked; other tabs are offered the reload", async ({
    page,
    context,
  }) => {
    await installFirstBuild(page, site);
    const other = await context.newPage();
    await other.goto(site.url);
    await expect(other.getByTestId("sw-status-value")).toHaveText("ready");

    site.deploy(distB);
    await page.reload();
    await expect(page.getByTestId("update-banner")).toBeVisible();
    await expect(other.getByTestId("update-banner")).toBeVisible();

    const otherLoads = countLoads(other);
    await page.getByTestId("update-apply-btn").click();
    await expect.poll(() => builtFrom(page).catch(() => null)).toEqual(BUILD_B);

    await expect(other.getByTestId("update-banner")).toContainText("was updated");
    expect(await builtFrom(other)).toEqual(BUILD_A);
    expect(otherLoads()).toBe(0);

    const opened = await context.newPage();
    await opened.goto(site.url);
    await expect(opened.getByTestId("shell-dashboard")).toBeVisible();
    expect(await builtFrom(opened)).toEqual(BUILD_B);

    await other.getByTestId("update-apply-btn").click();
    await expect.poll(() => builtFrom(other).catch(() => null)).toEqual(BUILD_B);
    expect(otherLoads()).toBe(1);
  });

  test("keeps the old build serving when the new one cannot be cached completely", async ({
    page,
    context,
  }) => {
    const cacheA = await installFirstBuild(page, site);
    const broken = join(workDir, "broken");
    await cp(distB, broken, { recursive: true });
    await rm(join(broken, "icon.svg"));

    site.deploy(broken);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const settled = new Promise<void>((done) => {
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "redundant") {
              done();
            }
          });
        });
      });
      await registration.update();
      await settled;
    });

    expect(await cacheNames(page)).toEqual([cacheA]);
    await expect(page.getByTestId("update-banner")).toHaveCount(0);
    await expectOfflineBoot(page, context, site, BUILD_A);
  });
});
