// Build-time step for public/sw.js. Imported by vite.config.ts and tests only;
// never by application code.
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";

export const SW_BUILD_PLACEHOLDER = "const BUILD = null;";

export interface SwBuild {
  readonly id: string;
  /** `[pathname, sha256]` for every file of the build except sw.js and source maps. */
  readonly assets: readonly (readonly [string, string])[];
}

/** Writes the build ID and asset list into `<distDir>/sw.js`. */
export async function injectServiceWorkerBuild(distDir: string): Promise<SwBuild> {
  const workerPath = join(distDir, "sw.js");
  const template = await readFile(workerPath, "utf8");
  if (!template.includes(SW_BUILD_PLACEHOLDER)) {
    throw new Error(`${workerPath} has no "${SW_BUILD_PLACEHOLDER}" line to replace`);
  }

  const entries = await readdir(distDir, { recursive: true, withFileTypes: true });
  const urls = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(distDir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter((path) => path !== "sw.js" && !path.endsWith(".map"))
    .map((path) => `/${path}`)
    .sort();

  const assets = await Promise.all(
    urls.map(async (url): Promise<readonly [string, string]> => {
      const bytes = await readFile(join(distDir, url));
      return [url, createHash("sha256").update(bytes).digest("hex")];
    }),
  );

  // The ID covers content only, so an unchanged build keeps its ID. The worker
  // source is included: a changed worker must not reuse the active cache.
  const id = createHash("sha256")
    .update(template)
    .update(JSON.stringify(assets))
    .digest("hex")
    .slice(0, 16);

  const build: SwBuild = { id, assets };
  await writeFile(
    workerPath,
    template.replace(SW_BUILD_PLACEHOLDER, () => `const BUILD = ${JSON.stringify(build)};`),
  );
  return build;
}

export function serviceWorkerBuildPlugin(): Plugin {
  let outDir = "";
  let failed = false;
  return {
    name: "lift-lab-service-worker-build",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    buildEnd(error) {
      failed = error !== undefined;
    },
    // closeBundle runs after public/ has been copied and every chunk written.
    closeBundle: {
      order: "post",
      async handler() {
        if (!failed) {
          await injectServiceWorkerBuild(outDir);
        }
      },
    },
  };
}
