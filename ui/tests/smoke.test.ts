import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRegistry } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

const testsDir = dirname(fileURLToPath(import.meta.url));
const uiRoot = resolve(testsDir, "..");

interface PackageJsonShape {
  readonly name: string;
  readonly type: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

describe("ui scaffold smoke", () => {
  it("pins all dependencies and devDependencies to exact versions", () => {
    const raw = readFileSync(resolve(uiRoot, "package.json"), "utf8");
    const pkg = JSON.parse(raw) as PackageJsonShape;

    expect(pkg.type).toBe("module");

    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    };

    for (const [name, version] of Object.entries(allDeps)) {
      expect(version, `${name} must use an exact version pin`).not.toMatch(/^[~^><=*]/);
    }

    expect(pkg.devDependencies?.["@playwright/test"]).toBe("1.65.1");
    expect(pkg.dependencies?.["@bufbuild/protobuf"]).toBe(
      pkg.devDependencies?.["@bufbuild/protoc-gen-es"],
    );
  });

  it("loads @bufbuild/protobuf runtime cleanly under ESM", () => {
    const registry = createRegistry();
    expect(registry.getMessage("lift_lab.nonexistent.Message")).toBeUndefined();
  });
});
