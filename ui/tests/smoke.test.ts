import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRegistry } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  andThen,
  createErrorDisplayMap,
  err,
  isErr,
  isOk,
  makeError,
  mapResult,
  ok,
  type Result,
  type WsError,
} from "ws-error-typescript";

const testsDir = dirname(fileURLToPath(import.meta.url));
const uiRoot = resolve(testsDir, "..");

type DemoErrorCode = "VALIDATION_FAILED" | "NOT_FOUND";

const demoDisplayMap = createErrorDisplayMap<DemoErrorCode>({
  entries: {
    VALIDATION_FAILED: (error) => ({
      title: "Invalid input",
      message: error.message ?? "Check your entry.",
    }),
    NOT_FOUND: {
      title: "Not found",
      message: "The requested item does not exist.",
    },
  },
  fallback: (error) => ({
    title: "Unexpected error",
    message: `${error.code}: ${error.message ?? "Unknown failure"}`,
  }),
});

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

    expect(pkg.dependencies?.["ws-error-typescript"]).toMatch(
      /^git\+https:\/\/github\.com\/ws-base-libs\/ws-error-typescript\.git#[0-9a-f]{40}$/,
    );
    expect(pkg.devDependencies?.["@playwright/test"]).toBe("1.65.1");
    expect(pkg.dependencies?.["@bufbuild/protobuf"]).toBe(
      pkg.devDependencies?.["@bufbuild/protoc-gen-es"],
    );
  });

  it("loads @bufbuild/protobuf runtime cleanly under ESM", () => {
    const registry = createRegistry();
    expect(registry.getMessage("lift_lab.nonexistent.Message")).toBeUndefined();
  });

  it("consumes promoted ws-error-typescript Result helpers and display map fallback", () => {
    const parsePositive = (raw: number): Result<number, WsError<DemoErrorCode>> => {
      if (raw <= 0) {
        return err(makeError("VALIDATION_FAILED", "value must be positive", "smoke.parsePositive"));
      }
      return ok(raw);
    };

    const doubled = mapResult(parsePositive(21), (n) => n * 2);
    expect(isOk(doubled)).toBe(true);
    if (isOk(doubled)) {
      expect(doubled.value).toBe(42);
    }

    const chained = andThen(parsePositive(10), (n) =>
      n === 10 ? err(makeError("NOT_FOUND", "record missing", "smoke.lookup")) : ok(n),
    );
    expect(isErr(chained)).toBe(true);
    if (isErr(chained)) {
      expect(chained.error.code).toBe("NOT_FOUND");
      expect(chained.error.source).toBe("smoke.lookup");
    }

    expect(demoDisplayMap.has("VALIDATION_FAILED")).toBe(true);
    expect(demoDisplayMap.has("UNKNOWN_CODE")).toBe(false);

    expect(demoDisplayMap.resolve(makeError("NOT_FOUND"))).toEqual({
      title: "Not found",
      message: "The requested item does not exist.",
    });

    expect(demoDisplayMap.resolve(makeError("VALIDATION_FAILED", "must be > 0"))).toEqual({
      title: "Invalid input",
      message: "must be > 0",
    });

    // Mandatory fallback handles unmapped codes without crashing.
    expect(demoDisplayMap.resolve(makeError("UNEXPECTED_CODE", "backend reset"))).toEqual({
      title: "Unexpected error",
      message: "UNEXPECTED_CODE: backend reset",
    });
  });
});
