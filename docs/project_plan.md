# Project Plan — `lift-lab`

- **Document:** Doc 5 (`docs/project_plan.md`)
- **Status:** Accepted *(2026-12-01)* · **Amended:** *(2026-12-19 — full 5-spec sync: `base_tech_spec.md`, `cpp23_tech_spec.md`, `system_architecture_spec.md`, `typescript_tech_spec.md`, `web_ui_tech_spec.md`; aligned Gate 3.5 / Gate 4A–4B doc checks, D22 Multi-Display Contract & `/ui-design-blueprint`, manifest authority + two-checkpoint live GitHub org scans, and phase-gate library lifecycle reviews)*
- **Project Name / Root:** `lift-lab`
- **Inputs:** `docs/base_tech_spec.md`, `docs/cpp23_tech_spec.md`, `docs/typescript_tech_spec.md`, `docs/system_architecture_spec.md`, `docs/web_ui_tech_spec.md`, `docs/project_understanding.md`, `docs/testing_spec.md`, `docs/git_workflow.md`

---

## Global Plan Invariants *(Inlined Reference for Main Agent Scheduling)*

- **Self-contained execution rule:** When dispatching any task, the main agent passes **the owning Stage Brief followed by the Task Brief** as the executor's complete prompt (plus any listed dependency handoff files under `tmp/handoff/<task-id>.md`). Executors never open spec docs or conversation history.
- **Disjoint parallel surfaces:** Parallel tasks within a stage have provably disjoint `Files touched` lists. Any task touching a shared file is serialized via `Depends on`.
- **Single git writer:** Code-writing executors never run `git` or `gh`. After Gates 1–2 pass, the main agent invokes the version-control sub-agent (`docs/git_workflow.md` §8) with the exact `Files touched` list.
- **Four-Gate Closure, Optional Gate 3.5 & Two-Stage Gate 4 *(Every Stage — `base_tech_spec.md` §9, §13)*:** Every stage closes **all four gates** before the next stage begins (catching and fixing issues immediately rather than compounding until phase end): Gates 1–3 → **Pre-4A Token & Gate 3.5 Pause** (concise Gates 1–3 findings report to the lead + optional **Gate 3.5 External Review** recommendation via shared `external-code-review` skill [`ai-studio` + dedicated read-only Review-Triage Sub-Agent / `fallback` local read-only reviewer / `skip` logged in `docs/worklog.md`]) → **Gate 4A** (dedicated testing sub-agent runs `tests/stage_<phase>_<stage>_user_test.md` first — strictly without re-running automated Gate 1–3 suites — exercising live UX and cold-reader clarity of deliverable docs `README.md`/user/dev/agent guides) → **Gate 4B** (lead hands-on verification & sign-off). On each phase's final stage, Gate 4B also closes the Phase Gate (mandatory **Library Lifecycle Review**; per `docs/git_workflow.md` §7, the version-control sub-agent opens the phase PR `dev → main`, the **lead merges** into `main`, and the version-control sub-agent tags `phase/<N>` and syncs `dev`).
- **Timeout realism:** If any test times out, diagnose hang vs. legitimate load under the active preset and verify timer realism before calibrating an explicit per-test/preset override.
- **Manifest Authority, Two-Checkpoint Live GitHub Org Scans & Library Lifecycle (`base_tech_spec.md` §3, §8; `cpp23_tech_spec.md` §11; `typescript_tech_spec.md` §10–§11):** One authoritative manifest per dependency: root `deps.json` owns unmanaged C++23 / cross-language pins (`$WS_ROOT/ws-libs/`, hydrated via `$WS_ROOT/ws-tools/sync`, never vendored in-tree) and indexes `native_manifests.ui -> ui/package.json` without duplicating UI pins; `ui/package.json` + `ui/pnpm-lock.yaml` (`PNPM_STORE_DIR` → `$WS_ROOT/ws-cache/pnpm`) is the sole authoritative manifest for UI packages. Base libs are developed in standalone out-of-tree workshops; before creating any *new* mid-project base lib, scan **both** `$WS_ROOT/{ws-libs,ws-cache,ws-workspaces,ws-sandboxes}` **and** live GitHub orgs (`gh repo list ws-base-libs`, `ws-workspaces`, `ws-sandboxes`) across both legacy un-suffixed and `<language>`-suffixed names and obtain explicit lead sign-off. Every Phase Gate audits pin hygiene, branch-ref register, continued justification, and workshop cleanliness.
- **Accepted Phase 0–1 Baselines *(Do Not Churn Completed Code)*:** Completed Phase 0 and Stage `1.1–1.3` implementations (`deps.json` pins, existing `ws-*-cpp23` repos, `ui/` layout, Protobuf wire contracts, and `docs/api_projection.md` tiebreaker) stay intact — apply newly synced spec rules (D22 multi-display, Gate 3.5, `native_manifests` hygiene, 3-level error `severity`, `config_types.h` internal-only boundary) forward across Stage `1.3` Gate 4 and Phases 2–5 without gratuitous rewrites of passing Phase 0–1 code.
- **UI Multi-Display, Blueprint & Lifecycle Contract (`web_ui_tech_spec.md` §4 rule 8, §10.6, §12.4, §14):** Before building any upcoming UI screen (Phases 2–5), run `/ui-design-blueprint` to lock its visual reference under `docs/ui-blueprints/<screen-slug>/`. Active D22 display classes (`testing_spec.md` §3.4.1): **Classes 2 & 4** `Primary`; **Classes 1** (cap `2560px`), **3a, 3b, 5** `Supported` (authoring/analytics routes enforce `1, 2, 3a, 3b, 5` in Phases 1–4 and full Class `4` parity in Stage `5.2`; `/workout/today` & `/sync` enforce all six from Stage `2.3`). `shell/` owns viewport-class macro layout, structural transitions, and state preservation across resizes/orientation flips; `views/` & `ui-kit/` adapt via `@container` + design tokens; Tier-2 layout/density prefs clamp safely per display class; Gates 2–4 verify container extremes, min/max edges, and continuous cross-class transitions per screen. Closing any Phase Gate also runs the **phase library lifecycle review** across `deps.json`, `ui/package.json` (`native_manifests.ui`), and `ws-base-libs`.

---

# Phase 0 — Scaffold, Base Primitives & Offline PWA Shell

**Phase Goal:** Establish the buildable repository skeleton, Protobuf pipeline, initial `ws-base-libs`, minimal `config`/`transport` C++23 app shell, and installable offline-capable custom PWA verifiable in Airplane Mode.

## Stage 0.1 — Workspace Container, Repo Bootstrap, Build Tooling & Protobuf Pipeline

- **Stage ID:** `0.1`
- **Goal:** Build the isolated dev/build Docker workspace image (`ws-workspaces/cpp23-web`), then create the repository layout, CMake presets, Protobuf codegen pipeline, TypeScript/React/Vite UI scaffold, runtime container/Caddy templates, CI workflows, and canonical `scripts/` wrappers.
- **Delivers:** Containerized dev/build workspace (`$WS_ROOT/ws-workspaces/cpp23-web/`), root build system, `deps.json`, `schemas/proto/`, `ui/` scaffold, `scripts/`, `.github/workflows/`, `deploy/{Dockerfile.runtime,compose.yaml,Caddyfile.local}`, `README.md`.
- **Depends on:** None (Phase 0 start; lead creates GitHub repos `ws-workspaces/cpp23-web` and `<account>/lift-lab` before first push).
- **Stage context:**
  - **Containerized build boundary:** All compilers, generators, and dev dependencies (GCC 15.2+, Clang 21.1+, CMake 4.x, Ninja, `clang-format`, `clang-tidy`, Emscripten `emcc`, Boost, SQLite3 dev, `protoc`, `buf`, Node 24 LTS, `pnpm` 12.x, Playwright browser deps) live strictly inside the `ws-workspaces-cpp23-web` container (`$WS_ROOT/ws-workspaces/cpp23-web/run.sh`, mounting `$PROJ:/work` and `$WS_ROOT:/ws` as host UID:GID). The host server stays completely clean. Every `scripts/*.sh` wrapper automatically delegates into `run.sh` when not already inside `$WS_WORKSPACE=cpp23-web`.
  - All paths are relative to project root (`lift-lab/`). Zero absolute paths in project files (only `search_paths` in `deps.json` may reference `$WS_ROOT/ws-libs/`).
  - C++23 rules: GCC 15.2+ (`libstdc++`) primary, Clang 21.1+ CI cross-check, CMake 4.x + Ninja, `CMakePresets.json` presets `debug`, `release`, `asan`, `tsan`, `wasm` building into `build/<preset>`, `-Wall -Wextra -Werror` on all project targets, plain headers everywhere (no C++ modules).
  - TypeScript rules: strict ESM TypeScript 5.x + `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature`; `pnpm` 12.x + committed lockfile (exact version pins); Node 24 LTS; Vite + `tsc --noEmit`; Biome (format + lint + import boundary rules); Vitest (L1–L2) + Playwright (L3); React 19 + Tailwind CSS + TanStack Router + Zustand + Dexie.js + `uPlot`.
  - Protobuf contract: `buf` + `@bufbuild/protobuf` (Protobuf-ES) + `protoc` C++ plugin generating into build-owned generated directories plus `docs/api_projection.md`. Generated files are never hand-edited.
  - Canonical scripts are the sole invocation vocabulary across briefs, README, and CI: `scripts/gen_proto.sh`, `scripts/build.sh <preset>`, `scripts/test.sh <preset>`, `scripts/lint_cpp.sh`, `scripts/build_ui.sh`, `scripts/test_ui.sh [unit|e2e]`, `scripts/lint_ui.sh`, `scripts/dev_ui.sh`, `scripts/test_wasm_parity.sh`.
  - Never run `git` or `gh` commands inside code tasks.
- **Stage gate:**
  - Gate 1: `ws-workspaces-cpp23-web:latest` image builds cleanly and passes toolchain smoke-check; `scripts/gen_proto.sh`, `scripts/build.sh debug`, `scripts/build.sh wasm`, `scripts/lint_cpp.sh`, `scripts/lint_ui.sh`, `scripts/build_ui.sh` all succeed inside the container with zero warnings.
  - Gate 2: Smoke C++ Catch2 test (`scripts/test.sh debug`) and smoke Vitest test (`scripts/test_ui.sh unit`) pass inside the container.
  - Gate 3: `scripts/build.sh asan && scripts/test.sh asan`, Clang 21.1 cross-check, and runtime Docker build (`deploy/Dockerfile.runtime`) pass; `scripts/gen_proto.sh` produces zero diff on re-run.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_0_1_user_test.md`) → **Gate 4B** (lead verifies workspace container, canonical scripts, Protobuf offline regen, and runtime image before Stage `0.2`).

### Task `0.1.0`
- **Goal:** Create, build, and smoke-check the containerized dev/build workspace (`$WS_ROOT/ws-workspaces/cpp23-web/`) isolating all compilers, Emscripten, Protobuf/`buf`, Node/`pnpm`, and Playwright dependencies off the host server.
- **Context:** Follows the exact `$WS_ROOT/ws-workspaces/stm32/` convention: `Dockerfile`, `run.sh` (mounts project at `/work`, `$WS_ROOT` at `/ws`, sets `WS_ROOT=/ws` and `WS_WORKSPACE=cpp23-web`, runs as host `$(id -u):$(id -g)` with writable cache/home paths under `/tmp` or mounted cache volume), `.gitignore`, and `README.md`. Smoke-check runs inside `Dockerfile` or immediately after `docker build` to verify every pinned tool version (`g++`, `clang++`, `cmake`, `ninja`, `emcc`, `protoc`, `buf`, `sqlite3`, `node`, `pnpm`). Lead creates `ws-workspaces/cpp23-web` repo before version-control sub-agent pushes.
- **Inputs:** None.
- **Outputs:** `$WS_ROOT/ws-workspaces/cpp23-web/` (`Dockerfile`, `run.sh`, `.gitignore`, `README.md`) and local image `ws-workspaces-cpp23-web:latest`.
- **Files touched:** `$WS_ROOT/ws-workspaces/cpp23-web/Dockerfile`, `$WS_ROOT/ws-workspaces/cpp23-web/run.sh`, `$WS_ROOT/ws-workspaces/cpp23-web/.gitignore`, `$WS_ROOT/ws-workspaces/cpp23-web/README.md`.
- **Steps:**
  1. Author `Dockerfile` installing pinned GCC 15+, Clang 21+, CMake 4+, Ninja, `clang-format`, `clang-tidy`, Boost dev, SQLite3 dev, Emscripten SDK (`emcc`), `protoc`, `buf`, Node 24 LTS, `pnpm` 12+, and Playwright system browser dependencies, with a build-time version & tiny C++23/WASM/Node smoke-check.
  2. Author executable `run.sh` mirroring the `stm32/run.sh` contract (project at `/work`, `$WS_ROOT` at `/ws`, host UID:GID, optional port forwarding flag for `dev_ui.sh` / E2E).
  3. Build `ws-workspaces-cpp23-web:latest`, run smoke verification via `run.sh`, and write `README.md`.
- **Tests:** `~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g -t ws-workspaces-cpp23-web:latest .` succeeds and `$WS_ROOT/ws-workspaces/cpp23-web/run.sh` verifies every required toolchain binary and versions cleanly without touching host packages.
- **Depends on:** None.
- **Handoff note:** Write `tmp/handoff/0.1.0.md` recording exact installed tool versions inside `ws-workspaces-cpp23-web:latest`, Emscripten toolchain file path inside container, and `run.sh` invocation contract.

### Task `0.1.1`
- **Goal:** Create `.gitignore`, root C++23/CMake scaffold, `deps.json` schema/manifest, and canonical C++ `scripts/` wrappers delegating into `ws-workspaces/cpp23-web/run.sh`.
- **Context:** CMake presets must expose `debug`, `release`, `asan`, `tsan`, and `wasm` (Emscripten toolchain file from container) outputting to `build/<preset>`. Include Catch2 v3 in `deps.json` and one smoke test under `tests/cpp/smoke_test.cpp` so CTest passes immediately. Enforce `-Wall -Wextra -Werror` on all project targets. Each script in `scripts/` checks `[ "${WS_WORKSPACE:-}" = "cpp23-web" ]` and auto-invokes `$WS_ROOT/ws-workspaces/cpp23-web/run.sh` when executed on the host.
- **Inputs:** `0.1.0` (`tmp/handoff/0.1.0.md`).
- **Outputs:** `.gitignore`, `CMakeLists.txt`, `CMakePresets.json`, `cmake/warnings.cmake`, `deps.json`, `schemas/deps.schema.json`, `scripts/_in_workspace.sh`, `scripts/portmap.sh`, `scripts/build.sh`, `scripts/test.sh`, `scripts/lint_cpp.sh`, `tests/cpp/smoke_test.cpp`.
- **Files touched:** `.gitignore`, `CMakeLists.txt`, `CMakePresets.json`, `cmake/warnings.cmake`, `deps.json`, `schemas/deps.schema.json`, `scripts/_in_workspace.sh`, `scripts/portmap.sh`, `scripts/build.sh`, `scripts/test.sh`, `scripts/lint_cpp.sh`, `tests/cpp/smoke_test.cpp`.
- **Steps:**
  1. Write `.gitignore` excluding `build/`, `tmp/`, `ui/dist/`, `ui/node_modules/`, `*.db*`, `*.log`, `.env*`, and local certs.
  2. Create `CMakePresets.json` (`debug`, `release`, `asan`, `tsan`, `wasm`), `cmake/warnings.cmake` (`-Wall -Wextra -Werror`), and root `CMakeLists.txt` enabling C++23, CTest, and `deps.json` consumption.
  3. Create `deps.json` and `schemas/deps.schema.json` pinning Catch2 v3 (and declaring `$WS_ROOT/ws-libs/` search path).
  4. Install the thin `scripts/portmap.sh` wrapper via `~/.ops-toolkit/portmap/install.sh --into-project` (never vendor `portmap.py`), write `scripts/_in_workspace.sh` container trampoline plus executable `scripts/build.sh`, `scripts/test.sh`, `scripts/lint_cpp.sh` invoking presets verbatim, and `tests/cpp/smoke_test.cpp`.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/lint_cpp.sh`.
- **Depends on:** `0.1.0`.
- **Handoff note:** Write `tmp/handoff/0.1.1.md` listing exact CMake target names, Catch2 link target, and container trampoline usage.

### Task `0.1.2`
- **Goal:** Set up the Protobuf schema pipeline (`buf` + `protoc` C++ + `@bufbuild/protobuf`) and `scripts/gen_proto.sh`.
- **Context:** Schemas live under `schemas/proto/`. `scripts/gen_proto.sh` must be deterministic (idempotent re-run produces zero diff), emit C++23 headers/sources into `generated/cpp/`, strict-ESM TS modules into `ui/src/generated/proto/`, and a human-readable `docs/api_projection.md` summary.
- **Inputs:** `0.1.1` (`CMakeLists.txt`, `scripts/build.sh`).
- **Outputs:** `buf.yaml`, `buf.gen.yaml`, `schemas/proto/common.proto`, `scripts/gen_proto.sh`, `docs/api_projection.md`.
- **Files touched:** `buf.yaml`, `buf.gen.yaml`, `schemas/proto/common.proto`, `scripts/gen_proto.sh`, `docs/api_projection.md`.
- **Steps:**
  1. Define `schemas/proto/common.proto` containing shared wire primitives (`Uuid`, `TimestampMs`, `WeightUnit`, `ErrorPayload`, `HealthStatus`).
  2. Configure `buf.yaml` (lint/breaking rules) and `buf.gen.yaml` targeting C++23 and `@bufbuild/protobuf` (strict ESM).
  3. Implement `scripts/gen_proto.sh` running `buf lint`, code generation, and `docs/api_projection.md` regeneration.
- **Tests:** `scripts/gen_proto.sh` succeeds twice consecutively with clean diff on the second run.
- **Depends on:** `0.1.1`.
- **Handoff note:** Write `tmp/handoff/0.1.2.md` with exact generated C++ include path and TS import path for proto types.

### Task `0.1.3`
- **Goal:** Scaffold the `ui/` TypeScript + React 19 + Vite + Tailwind + Biome + Vitest + Playwright project and canonical `scripts/*_ui.sh` wrappers.
- **Context:** Runs in parallel with `0.1.2` (disjoint file surfaces). Configure `ui/tsconfig.json` with strict mode plus `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature`, and bundler module resolution. Configure Biome as single formatter/linter with import boundary rules preventing UI components from bypassing the contract layer. Emitted `ui/dist/` uses content-hashed filenames and hidden source maps.
- **Inputs:** `0.1.1` (`.gitignore`).
- **Outputs:** `ui/package.json`, `ui/pnpm-lock.yaml`, `ui/tsconfig.json`, `ui/vite.config.ts`, `ui/biome.json`, `ui/vitest.config.ts`, `ui/playwright.config.ts`, `ui/index.html`, `ui/src/main.tsx`, `ui/src/styles/tokens.css`, `ui/tests/smoke.test.ts`, `scripts/build_ui.sh`, `scripts/test_ui.sh`, `scripts/lint_ui.sh`, `scripts/dev_ui.sh`, `scripts/test_wasm_parity.sh`.
- **Files touched:** `ui/package.json`, `ui/pnpm-lock.yaml`, `ui/tsconfig.json`, `ui/vite.config.ts`, `ui/biome.json`, `ui/vitest.config.ts`, `ui/playwright.config.ts`, `ui/index.html`, `ui/src/main.tsx`, `ui/src/styles/tokens.css`, `ui/tests/smoke.test.ts`, `scripts/build_ui.sh`, `scripts/test_ui.sh`, `scripts/lint_ui.sh`, `scripts/dev_ui.sh`, `scripts/test_wasm_parity.sh`.
- **Steps:**
  1. Initialize `ui/package.json` with exact pinned versions (`react`, `react-dom`, `vite`, `tailwindcss`, `@tanstack/react-router`, `zustand`, `dexie`, `@bufbuild/protobuf`, `uplot`, `@biomejs/biome`, `vitest`, `@playwright/test`) and generate `ui/pnpm-lock.yaml`.
  2. Configure `ui/tsconfig.json`, `ui/vite.config.ts` (content hashes, hidden source maps, dev proxy to local backend), `ui/biome.json`, `ui/vitest.config.ts` (`5 s` test timeout), `ui/playwright.config.ts` (`60 s` spec timeout, Desktop `1440×900` & Mobile `390×844` projects).
  3. Create `ui/src/styles/tokens.css` (Light + Dark Tailwind design tokens), minimal `ui/src/main.tsx`, `ui/tests/smoke.test.ts`, and executable `scripts/build_ui.sh` (with gzipped bundle size assertion `≤ 500 KB`), `scripts/test_ui.sh`, `scripts/lint_ui.sh`, `scripts/dev_ui.sh`, `scripts/test_wasm_parity.sh` stub.
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `0.1.1`.
- **Handoff note:** Write `tmp/handoff/0.1.3.md` recording exact pinned TypeScript/Node/pnpm/Vite versions and script invocation flags.

### Task `0.1.4`
- **Goal:** Add GitHub Actions fast/deep CI workflows (using the workspace image), minimal runtime container + Caddy LAN TLS deployment files, and `README.md` with the verbatim canonical command set.
- **Context:** CI YAML must invoke **only** canonical `scripts/` wrappers inside the pinned `ws-workspaces-cpp23-web` container—never raw compiler or bundler flags. `deploy/Dockerfile.runtime` packages only the release `lift-lab` binary + `ui/dist/` + SQLite runtime libs (zero compilers/dev tools); `deploy/compose.yaml` pairs it with Caddy (`deploy/Caddyfile.local`) for local-CA LAN HTTPS so mobile browsers allow PWA Service Workers while keeping the host server clean.
- **Inputs:** `0.1.2`, `0.1.3`.
- **Outputs:** `.github/workflows/ci-fast.yml`, `.github/workflows/ci-deep.yml`, `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, `deploy/Caddyfile.local`, `README.md`.
- **Files touched:** `.github/workflows/ci-fast.yml`, `.github/workflows/ci-deep.yml`, `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, `deploy/Caddyfile.local`, `README.md`.
- **Steps:**
  1. Author `.github/workflows/ci-fast.yml` (push/branch: `gen_proto.sh` clean check, GCC `debug` build+test, `wasm` build, `lint_cpp.sh`, `lint_ui.sh`, `build_ui.sh`, `test_ui.sh unit`).
  2. Author `.github/workflows/ci-deep.yml` (PR to `main` & `phase/*` tags: Fast Gate + Clang 21.1 cross-check, `asan`, `tsan`, `test_wasm_parity.sh`, `test.sh integration`, `test_ui.sh e2e`).
  3. Author `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, `deploy/Caddyfile.local`, and `README.md` documenting Docker workspace prerequisites and verbatim canonical `scripts/` commands.
- **Tests:** Validate YAML syntax, verify `deploy/Dockerfile.runtime` syntax/buildability, and run local fast-gate scripts end-to-end inside the container.
- **Depends on:** `0.1.2`, `0.1.3`.
- **Handoff note:** Write `tmp/handoff/0.1.4.md` confirming CI job names, runtime container ports, and Caddy local bind config.

---

## Stage 0.2 — Base Libraries Workshop & Promotion (`ws-base-libs`)

- **Stage ID:** `0.2`
- **Goal:** Build, standalone-test, and promote the four reusable base libraries (`ws-error-cpp23`, `ws-error-typescript`, `ws-bus-cpp23`, `ws-config-cpp23`) to `ws-base-libs`, then pin and consume them uniformly through `deps.json`.
- **Delivers:** Tagged `v0.1.0` repos in `ws-base-libs`, updated `deps.json` & `ui/package.json` pins, empty `libs/base/` workshop.
- **Depends on:** `0.1`.
- **Stage context:**
  - Base libs are **domain-free reusable primitives**: zero references to `lift-lab`, workouts, or project types.
  - Workshop lifecycle: develop and standalone-test inside `libs/base/<name>/` → promote to `ws-base-libs/<name>` (lead creates GitHub repos; version-control sub-agent pushes & tags `v0.1.0`) → pin in `deps.json` linked from `$WS_ROOT/ws-libs/` → delete `libs/base/<name>/` copy. No consumer ever includes or links `libs/base/`.
  - C++23 naming & error contract: `ws-error-cpp23` provides `ws::Error<CodeEnum>` (code + optional message + optional source location) and `ws::Result<T, CodeEnum>` (`std::expected` realization); exceptions never cross public boundaries.
  - `ws-bus-cpp23` provides typed in-process event publish (broadcast, past-tense), directed command dispatch (single handler per command type/target, imperative), correlation ID propagation, bounded per-system ring buffers with explicit overflow policy (`DropOldest | DropNewest | Reject`), and serial per-system dispatch.
  - `ws-config-cpp23` provides three-tier config merge (`defaults → system → user`), strict whitelist validation (fail loud naming invalid/non-whitelisted keys), and field-level hot-reload diffing with `requires_restart` flags.
- **Stage gate:**
  - Gate 1: All 4 libs build standalone with zero warnings.
  - Gate 2: Standalone unit tests pass (`debug`, `asan`, `tsan` for C++23 libs; Vitest + Biome for TS lib).
  - Gate 3: Root project links promoted libs strictly through `deps.json` / `$WS_ROOT/ws-libs/` with `libs/base/` empty.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_0_2_user_test.md`) → **Gate 4B** (lead verifies promoted `ws-base-libs` consumption and clean root build before Stage `0.3`).

### Task `0.2.1`
- **Goal:** Author and standalone-test `ws-error-cpp23` in `libs/base/ws-error-cpp23/`.
- **Context:** Public header root `include/ws/error/result.hpp`; CMake target `ws-error-cpp23`. Zero project dependencies.
- **Inputs:** `0.1.1`.
- **Outputs:** `libs/base/ws-error-cpp23/` (`CMakeLists.txt`, `include/ws/error/result.hpp`, `tests/error_test.cpp`).
- **Files touched:** `libs/base/ws-error-cpp23/CMakeLists.txt`, `libs/base/ws-error-cpp23/include/ws/error/result.hpp`, `libs/base/ws-error-cpp23/tests/error_test.cpp`.
- **Steps:**
  1. Implement `ws::Error<Code>` and `ws::Result<T, Code>` with optional context message, source trace, and monadic helpers.
  2. Write standalone Catch2 unit tests covering success, typed error propagation, context formatting, and `void` result specialization.
- **Tests:** Standalone configure/build/test under `debug`, `asan`, and `tsan` (timeout `≤ 5 s`/case).
- **Depends on:** `0.1.1`.
- **Handoff note:** Write `tmp/handoff/0.2.1.md` with public header path, namespace, and CMake target name.

### Task `0.2.2`
- **Goal:** Author and standalone-test `ws-error-typescript` in `libs/base/ws-error-typescript/`.
- **Context:** Runs in parallel with `0.2.1`. Strict ESM TypeScript package providing `Result<T, Code>`, `ErrorValue<Code>`, `ok()`, `err()`, and exhaustive error-display map builder with mandatory fallback arm.
- **Inputs:** `0.1.3`.
- **Outputs:** `libs/base/ws-error-typescript/` (`package.json`, `tsconfig.json`, `src/index.ts`, `tests/result.test.ts`).
- **Files touched:** `libs/base/ws-error-typescript/package.json`, `libs/base/ws-error-typescript/tsconfig.json`, `libs/base/ws-error-typescript/src/index.ts`, `libs/base/ws-error-typescript/tests/result.test.ts`.
- **Steps:**
  1. Implement `ErrorValue<Code>`, `Result<T, Code>`, `ok`, `err`, `isOk`, `isErr`, and `createErrorDisplayMap` (requiring a fallback arm for unknown codes).
  2. Write standalone Vitest unit tests verifying known codes, unknown code fallback, and type narrowing.
- **Tests:** Standalone Biome lint, `tsc --noEmit`, and Vitest pass.
- **Depends on:** `0.1.3`.
- **Handoff note:** Write `tmp/handoff/0.2.2.md` with exported symbol signatures and package name.

### Task `0.2.3`
- **Goal:** Author and standalone-test `ws-bus-cpp23` and `ws-config-cpp23` in `libs/base/`.
- **Context:** Both consume `ws-error-cpp23`'s error/result contract. `ws-bus-cpp23` must guarantee non-recursive enqueue-on-publish, single-handler command routing, correlation ID tagging, bounded ring-buffer overflow reporting, and clean drain before shutdown. `ws-config-cpp23` must guarantee fail-loud rejection of non-whitelisted Tier-3 user fields and field-level diff output separating hot-applicable changes from `requires_restart` changes.
- **Inputs:** `0.2.1` (`tmp/handoff/0.2.1.md`).
- **Outputs:** `libs/base/ws-bus-cpp23/*`, `libs/base/ws-config-cpp23/*`.
- **Files touched:** `libs/base/ws-bus-cpp23/CMakeLists.txt`, `libs/base/ws-bus-cpp23/include/ws/bus/bus.hpp`, `libs/base/ws-bus-cpp23/include/ws/bus/ring_buffer.hpp`, `libs/base/ws-bus-cpp23/src/bus.cpp`, `libs/base/ws-bus-cpp23/tests/bus_test.cpp`, `libs/base/ws-config-cpp23/CMakeLists.txt`, `libs/base/ws-config-cpp23/include/ws/config/config_loader.hpp`, `libs/base/ws-config-cpp23/src/config_loader.cpp`, `libs/base/ws-config-cpp23/tests/config_test.cpp`.
- **Steps:**
  1. Implement `ws-bus-cpp23` (typed event broadcast, directed command dispatch, correlation IDs, bounded ring buffers, serial per-system inbox drain).
  2. Implement `ws-config-cpp23` (three-tier JSON merge, whitelist validator, field-level hot-reload diff with `requires_restart` reporting).
  3. Write standalone Catch2 tests covering ring-buffer overflow, concurrent publisher/consumer stress under `tsan`, correlation routing, non-whitelisted key rejection, and hot vs. restart-required diffs.
- **Tests:** Standalone build & tests under `debug`, `asan`, and `tsan`.
- **Depends on:** `0.2.1`.
- **Handoff note:** Write `tmp/handoff/0.2.3.md` with exact public API signatures and CMake targets for both libs.

### Task `0.2.4`
- **Goal:** Promote all four base libs to `ws-base-libs` (`v0.1.0`), pin in `deps.json`, sync into `$WS_ROOT/ws-libs/`, and retire workshop copies.
- **Context:** Lead creates the 4 GitHub repos under `ws-base-libs` first; version-control sub-agent pushes and tags `v0.1.0`; manifest update lands in its own dedicated commit.
- **Inputs:** `0.2.2`, `0.2.3`.
- **Outputs:** Updated `deps.json`, `ui/package.json`, `ui/pnpm-lock.yaml`, removed `libs/base/*`.
- **Files touched:** `deps.json`, `ui/package.json`, `ui/pnpm-lock.yaml`, `CMakeLists.txt`.
- **Steps:**
  1. Request lead creation of `ws-base-libs/{ws-error-cpp23,ws-bus-cpp23,ws-config-cpp23,ws-error-typescript}` and verify reachability.
  2. Push & tag `v0.1.0` for each repo via version-control sub-agent; sync into `$WS_ROOT/ws-libs/`.
  3. Pin exact refs in `deps.json` and `ui/package.json`, wire targets in `CMakeLists.txt`, delete `libs/base/` workshop copies, and verify clean project build.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `0.2.2`, `0.2.3`.
- **Handoff note:** Write `tmp/handoff/0.2.4.md` listing pinned SHAs/tags in `deps.json`.

---

## Stage 0.3 — App Shell, `config` & `transport` Skeleton + Custom Offline PWA

- **Stage ID:** `0.3`
- **Goal:** Wire the four-artifact C++23 App layer with live `config` and `transport` systems serving the installable offline-capable custom PWA shell.
- **Delivers:** Runnable `lift-lab` server (`GET /health`, `GET /config/ui`, static `ui/dist/`), custom Service Worker + Web App Manifest + Dexie v1 store + Light/Dark theme shell, and `tests/stage_0_3_user_test.md`.
- **Depends on:** `0.2`, `0.1.4`.
- **Stage context:**
  - App layer 4-artifact split (enforced by CMake target visibility): `include/user/user_api.h` (only header user code may include), build-generated `generated/include/user/user_types.h`, hidden `src/app/app_api.cpp` (wires systems at startup, orchestrates via bus only after start, drains bus and calls `stop()` in reverse order on shutdown), and user entry point `app/main.cpp` (only creates app & calls `start()`).
  - `config` watches `config/app.json` and `config/ui.json`, fails loud on unknown/invalid keys.
  - `transport` uses Boost.Beast (Asio) HTTP/1.1 + WebSocket listener, serves content-hashed `ui/dist/`, `/health`, and `/config/ui`.
  - Custom PWA Service Worker (`ui/public/sw.js`) caches app shell assets by build hash (cache-first for static assets, network-first for `/api` & `/config/ui`), ensuring full Airplane-Mode boot with zero network calls.
- **Stage gate (Phase 0 Gate):**
  - Gate 1: `scripts/build.sh debug`, `scripts/lint_cpp.sh`, `scripts/lint_ui.sh`, `scripts/build_ui.sh` green.
  - Gate 2: `config` & `transport` standalone Catch2 tests + UI Vitest L1/L2 tests (including fail-loud `config/ui.json` check) pass.
  - Gate 3: `asan` + `tsan` + Clang cross-check + Playwright offline Airplane-Mode boot test (`< 1500 ms` cold offline boot, `≤ 500 KB` gzipped bundle).
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_0_3_user_test.md` incl. Phase 0 regression) → **Gate 4B** (lead verifies PWA install & Airplane-Mode boot, approves Stage `0.3` & `phase/0` tag).

### Task `0.3.1`
- **Goal:** Implement `config` system, `transport` Boost.Beast skeleton, and the 4-artifact C++23 App layer (`include/user/user_api.h`, generated `user_types.h`, `src/app/app_api.cpp`, `app/main.cpp`).
- **Context:** User target `lift_lab_app` links only `user_api` and cannot include internal headers under `src/` (verified by compile-failure or CMake visibility test). Pin Boost.Beast/Asio and `nlohmann/json` in `deps.json`.
- **Inputs:** `0.2.4`, `0.1.2`.
- **Outputs:** `include/user/user_api.h`, `src/app/app_api.cpp`, `app/main.cpp`, `src/systems/config/*`, `src/systems/transport/*`, `config/app.json`, `config/ui.json`, `cmake/gen_user_types.cmake`, `tests/cpp/config_system_test.cpp`, `tests/cpp/transport_system_test.cpp`.
- **Files touched:** `deps.json`, `CMakeLists.txt`, `cmake/gen_user_types.cmake`, `include/user/user_api.h`, `src/app/app_api.cpp`, `app/main.cpp`, `src/systems/config/config_system.hpp`, `src/systems/config/config_system.cpp`, `src/systems/transport/transport_system.hpp`, `src/systems/transport/transport_system.cpp`, `config/app.json`, `config/ui.json`, `tests/cpp/config_system_test.cpp`, `tests/cpp/transport_system_test.cpp`.
- **Steps:**
  1. Add Boost.Asio/Beast and `nlohmann/json` pins to `deps.json` and CMake wiring.
  2. Implement `config` system (3-tier load, whitelist enforcement, `config/ui.json` serving via `GetUiRuntimeConfig`) with standalone Catch2 tests against in-process bus.
  3. Implement `transport` Boost.Beast HTTP/WS server (`/health`, `/config/ui`, static `ui/dist/`, auth middleware seam defaulting to `local_single_user`) with standalone Catch2 tests.
  4. Implement `cmake/gen_user_types.cmake`, `include/user/user_api.h`, hidden `src/app/app_api.cpp`, and `app/main.cpp`.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/build.sh asan && scripts/test.sh asan && scripts/build.sh tsan && scripts/test.sh tsan`.
- **Depends on:** `0.2.4`, `0.1.2`.
- **Handoff note:** Write `tmp/handoff/0.3.1.md` with binary run path, default bind port, and `/config/ui` schema.

### Task `0.3.2`
- **Goal:** Build the custom offline PWA shell (manifest, Service Worker, Dexie v1, TanStack Router, Zustand shell store, Light/Dark theme switcher) and `tests/stage_0_3_user_test.md`.
- **Context:** Runs in parallel with `0.3.1`. Must fail loud visibly in dev mode if `/config/ui` contains unknown keys. Must render responsive Desktop vs. Phone layout shell and load cleanly offline after initial visit.
- **Inputs:** `0.1.3`, `0.2.4`.
- **Outputs:** `ui/public/manifest.webmanifest`, `ui/public/sw.js`, `ui/src/pwa/registerSw.ts`, `ui/src/storage/db.ts`, `ui/src/config/uiConfig.ts`, `ui/src/routes/*`, `ui/src/stores/shellStore.ts`, `ui/tests/pwa_shell.test.ts`, `ui/e2e/phase0_offline_boot.spec.ts`, `tests/stage_0_3_user_test.md`.
- **Files touched:** `ui/public/manifest.webmanifest`, `ui/public/sw.js`, `ui/src/pwa/registerSw.ts`, `ui/src/storage/db.ts`, `ui/src/config/uiConfig.ts`, `ui/src/routes/__root.tsx`, `ui/src/routes/index.tsx`, `ui/src/stores/shellStore.ts`, `ui/src/main.tsx`, `ui/tests/pwa_shell.test.ts`, `ui/e2e/phase0_offline_boot.spec.ts`, `tests/stage_0_3_user_test.md`.
- **Steps:**
  1. Author `manifest.webmanifest`, versioned `sw.js`, and `registerSw.ts` with explicit offline-ready state reporting.
  2. Author Dexie v1 database (`ui/src/storage/db.ts`), `uiConfig.ts` (strict validation + dev fail-loud banner), Light/Dark theme toggle, and responsive Desktop/Phone navigation shell via TanStack Router.
  3. Write Vitest L1/L2 tests, Playwright offline Airplane-Mode boot E2E test, and Gate-4 checklist `tests/stage_0_3_user_test.md`.
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit` (plus `scripts/test_ui.sh e2e` at Stage 0.3 Gate 3).
- **Depends on:** `0.1.3`, `0.2.4`.
- **Handoff note:** Write `tmp/handoff/0.3.2.md` with Service Worker cache version key and Dexie schema version.

---

# Phase 1 — Core Domain, Two-Tier Registry & Desktop Authoring

**Phase Goal:** Deliver the complete SQLite WAL persistence layer, two-tier exercise registry, collapsed equipment setup profiles, unified set/cluster schema, and Desktop Program & Mesocycle Builder with live muscle-group frequency/volume balance preview.

## Stage 1.1 — Protobuf Domain Contracts & Pure `lift_core` Validators

- **Stage ID:** `1.1`
- **Goal:** Define canonical Protobuf domain/authoring contracts and implement pure zero-I/O domain validation & math in `lift_core`.
- **Delivers:** `schemas/proto/domain.proto`, `schemas/proto/catalog_api.proto`, generated C++/TS types + `docs/api_projection.md`, pure `lift_core` C++23 library.
- **Depends on:** `0.3` (Phase 0 closed).
- **Stage context:**
  - `lift_core` has **zero I/O, zero SQLite, zero Boost dependencies** so it compiles cleanly both natively (GCC/Clang) and to Emscripten WASM (`wasm` preset).
  - Domain invariants enforced in `lift_core`: `MasterExercise` is append-only; `is_benchmark == true` is legal only when `structural_type == standard` and `is_benchmark_eligible == true`; `starting_weight` is optional; unified `PerformedSet` contains ordered `SetClusterEntry[]` covering `primary`, `dropset`, `myorep_mini`, `myorep_match_mini`, `long_length_partial`; `avg_rep_time_sec` is `null` (distinct from `0`) when untimed; muscle-group balance counts `1.0` per primary set and configured fractional weight (`0.5` default) per secondary set.
  - All user-owned entities carry `user_id`.
- **Stage gate:**
  - Gate 1: `scripts/gen_proto.sh`, `scripts/build.sh debug`, `scripts/build.sh wasm`, `scripts/lint_cpp.sh` clean.
  - Gate 2: `lift_core` Catch2 unit tests pass all domain/set/benchmark/balance invariants.
  - Gate 3: `asan`, `tsan`, and Clang 21.1 pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_1_1_user_test.md`) → **Gate 4B** (lead verifies Protobuf schemas, `docs/api_projection.md`, and `lift_core` validation invariants before Stage `1.2`).

### Task `1.1.1`
- **Goal:** Author `schemas/proto/domain.proto` and `schemas/proto/catalog_api.proto` and regenerate C++/TS contracts and `docs/api_projection.md`.
- **Context:** Cover `MuscleGroup`, `MasterExercise`, `UserExerciseOverlay`, `EquipmentSetupProfile`, `PinnedNote`, `SessionLogNote`, `Program`, `Mesocycle`, `WorkoutSplitDay`, `ProgramExerciseSlot`, `WorkoutSession`, `PerformedExercise`, `PerformedSet`, `SetClusterEntry`, `ScheduleAdjustment`, `MuscleGroupBalanceState`, and catalog CRUD envelopes.
- **Inputs:** `0.1.2`.
- **Outputs:** `schemas/proto/domain.proto`, `schemas/proto/catalog_api.proto`, updated `docs/api_projection.md`, generated C++/TS proto outputs.
- **Files touched:** `schemas/proto/domain.proto`, `schemas/proto/catalog_api.proto`, `docs/api_projection.md`.
- **Steps:**
  1. Define all domain entities and enums (structural types, intensifier cluster types, mesocycle phases, skipped-day/muscle-group resolution modes) with `user_id` scoping on user-owned records.
  2. Define catalog & program authoring request/response envelopes and run `scripts/gen_proto.sh`.
- **Tests:** `scripts/gen_proto.sh` passes `buf lint` and regenerates cleanly; `scripts/build.sh debug && scripts/lint_ui.sh`.
- **Depends on:** `0.3.1`, `0.3.2`.
- **Handoff note:** Write `tmp/handoff/1.1.1.md` listing message names and package namespaces.

### Task `1.1.2`
- **Goal:** Implement pure C++23 `lift_core` domain validators, e1RM/rep-time math, equipment increment quantization, and muscle-group frequency/effective-set calculators.
- **Context:** Compiles under both native presets and `wasm` preset. Uses `ws-error-cpp23` error values; no exceptions cross boundaries.
- **Inputs:** `1.1.1`.
- **Outputs:** `src/core/lift_core/*`, `tests/cpp/lift_core_domain_test.cpp`.
- **Files touched:** `CMakeLists.txt`, `src/core/lift_core/CMakeLists.txt`, `src/core/lift_core/include/lift_core/validators.hpp`, `src/core/lift_core/include/lift_core/metrics.hpp`, `src/core/lift_core/include/lift_core/balance.hpp`, `src/core/lift_core/src/validators.cpp`, `src/core/lift_core/src/metrics.cpp`, `src/core/lift_core/src/balance.cpp`, `tests/cpp/lift_core_domain_test.cpp`.
- **Steps:**
  1. Implement unified `PerformedSet`/`SetClusterEntry[]` validator, Benchmark eligibility validator, and `ScheduleAdjustment` validator.
  2. Implement e1RM estimator, `avg_rep_time_sec` (preserving untimed `nullopt`), equipment increment quantizer (`kg`/`lb`), and rolling 7-day muscle-group frequency + effective-set balance calculator.
  3. Write Catch2 unit tests covering every structural type, intensifier combination, benchmark rejection cases, and frequency over/under-training thresholds.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/build.sh wasm`.
- **Depends on:** `1.1.1`.
- **Handoff note:** Write `tmp/handoff/1.1.2.md` documenting `lift_core` public header signatures and CMake target.

---

## Stage 1.2 — `persistence` & `catalog_program` C++23 Systems

- **Stage ID:** `1.2`
- **Goal:** Implement SQLite WAL persistence (`user_id`-scoped) and the `catalog_program` bus-mediated system, wired into `transport` HTTP/Protobuf routes.
- **Delivers:** `persistence` system, `catalog_program` system, SQLite migrations + master exercise seed data, wired Desktop authoring endpoints, 1-year SQLite storage/latency budget test.
- **Depends on:** `1.1`.
- **Stage context:**
  - Every system is tested standalone against an in-process bus (no second real system in unit tests).
  - SQLite runs in WAL mode with foreign keys enabled; keep SQL standard and encapsulated behind `persistence` repository interfaces so future multi-user PostgreSQL migration touches only `persistence`.
  - `MasterExercise` rows are strictly append-only (no DELETE/destructive UPDATE). All user queries filter explicitly by `user_id`.
- **Stage gate:**
  - Gate 1: `scripts/build.sh debug && scripts/lint_cpp.sh` clean.
  - Gate 2: Standalone Catch2 unit tests for `persistence` (incl. tenant isolation & 1-year storage/latency budgets: `< 15 MB` target / `≤ 30 MB` CI, analytics query `< 150 ms` CI) and `catalog_program` pass.
  - Gate 3: Full-app integration test against real SQLite WAL & Boost.Beast server + `asan`/`tsan` pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_1_2_user_test.md`) → **Gate 4B** (lead verifies live SQLite/Boost.Beast catalog endpoints and 1-year storage/latency budgets before Stage `1.3`).

### Task `1.2.1`
- **Goal:** Implement the `persistence` C++23 system (SQLite WAL, migrations, `user_id`-scoped repositories, append-only ledger tables, backup/export).
- **Context:** Pin SQLite3 in `deps.json`. Include synthetic 1-year volume growth test (~200 sessions / ~4,000 sets) asserting DB size `≤ 30 MB` and analytics window query `< 150 ms`.
- **Inputs:** `1.1.1`.
- **Outputs:** `migrations/0001_initial.sql`, `src/systems/persistence/*`, `tests/cpp/persistence_system_test.cpp`.
- **Files touched:** `deps.json`, `migrations/0001_initial.sql`, `src/systems/persistence/persistence_system.hpp`, `src/systems/persistence/persistence_system.cpp`, `src/systems/persistence/sqlite_store.hpp`, `src/systems/persistence/sqlite_store.cpp`, `tests/cpp/persistence_system_test.cpp`.
- **Steps:**
  1. Author `migrations/0001_initial.sql` with global `muscle_groups` & `master_exercises` tables and `user_id`-scoped tables for overlays, setup profiles, pinned notes, programs, mesocycles, split days, slots, sessions, performed exercises/sets, session notes, schedule adjustments, and recommendations.
  2. Implement `persistence` bus command handlers, WAL checkpointing, migration runner, and user-data export.
  3. Write standalone Catch2 tests for migrations, append-only immutability, multi-user `user_id` isolation, and the 1-year storage/query-latency budget.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug`.
- **Depends on:** `1.1.1`.
- **Handoff note:** Write `tmp/handoff/1.2.1.md` with migration version and bus command/event payloads.

### Task `1.2.2`
- **Goal:** Implement the `catalog_program` C++23 system (master exercise seed, overlay/archive, collapsed equipment profiles, pinned notes, program & mesocycle builder, benchmark validation).
- **Context:** Runs in parallel with `1.2.1`. Uses `lift_core` validators and communicates with `persistence` solely via bus commands/events.
- **Inputs:** `1.1.2`.
- **Outputs:** `config/master_exercises_seed.json`, `src/systems/catalog_program/*`, `tests/cpp/catalog_program_system_test.cpp`.
- **Files touched:** `config/master_exercises_seed.json`, `src/systems/catalog_program/catalog_program_system.hpp`, `src/systems/catalog_program/catalog_program_system.cpp`, `tests/cpp/catalog_program_system_test.cpp`.
- **Steps:**
  1. Author baseline append-only `config/master_exercises_seed.json` covering major muscle groups and standard/variation exercises.
  2. Implement `catalog_program` bus handlers (`AppendMasterExercise`, `UpdateUserExerciseOverlay`, `SaveEquipmentProfile`, `UpsertPinnedNote`, `DismissPinnedNote`, `CreateOrUpdateProgram`, `AdvanceMesocyclePhase`).
  3. Write standalone Catch2 tests against simulated `persistence` events covering append-only rejection, benchmark eligibility rejection, optional starting weight, and auto-populated equipment profiles.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug`.
- **Depends on:** `1.1.2`.
- **Handoff note:** Write `tmp/handoff/1.2.2.md` with seed count and error codes emitted.

### Task `1.2.3`
- **Goal:** Wire `persistence` and `catalog_program` into `src/app/app_api.cpp` and `transport` HTTP/Protobuf endpoints + full-app integration tests.
- **Context:** Expose `/api/v1/registry/*`, `/api/v1/profiles/*`, `/api/v1/notes/pinned/*`, `/api/v1/programs/*` using Protobuf envelopes and correlation IDs over the bus.
- **Inputs:** `1.2.1`, `1.2.2`.
- **Outputs:** Updated `CMakeLists.txt`, `src/app/app_api.cpp`, `src/systems/transport/*`, `tests/cpp/phase1_integration_test.cpp`.
- **Files touched:** `CMakeLists.txt`, `src/app/app_api.cpp`, `src/systems/transport/transport_system.cpp`, `src/systems/transport/routes_catalog.cpp`, `tests/cpp/phase1_integration_test.cpp`.
- **Steps:**
  1. Register `persistence` and `catalog_program` in `src/app/app_api.cpp` startup/shutdown sequence and `user_types.h` generation list.
  2. Add Protobuf HTTP route handlers in `routes_catalog.cpp` bridging to bus commands with timeout handling.
  3. Write integration test exercising end-to-end registry lookup, setup profile creation, program authoring, and invalid benchmark rejection against live SQLite + Boost.Beast.
- **Tests:** `scripts/test.sh debug && scripts/test.sh integration && scripts/test.sh asan && scripts/test.sh tsan`.
- **Depends on:** `1.2.1`, `1.2.2`.
- **Handoff note:** Write `tmp/handoff/1.2.3.md` listing exact HTTP/Protobuf endpoints and status/error mapping.

---

## Stage 1.3 — Desktop Authoring UI (`/registry`, `/programs`)

> **⚠️ CURRENT STAGE NOTICE (`2026-12-25` — Reconciled Spec Sync & Gate-4A Status):**
> - **Current position:** Stage `1.3` / Phase 1 Gates 1–3 passed (`2026-12-10`, `dev @ 95030dc`), **AND Gate 4A already ran and PASSED on `2026-12-10`** (`tmp/handoff/gate4_stage_1_3.md`: Pillars 1–3 PASS, 6 Light/Dark Desktop `1440×900` & Mobile `390×844` screenshots visually audited, `0` blockers, Phase 1 Library Lifecycle pin hygiene verified). **Awaiting Gate 4B lead sign-off**, Phase 1 PR (`dev → main`, lead merge), and `phase/1` tag before starting Phase 2.
> - **What changed (`2026-12-19` / `2026-12-25`):** All 5 project tech specs in `docs/` (`base_tech_spec.md`, `cpp23_tech_spec.md`, `system_architecture_spec.md`, `typescript_tech_spec.md`, `web_ui_tech_spec.md`) were synced to canonical specs, and `docs/testing_spec.md`, `docs/project_plan.md`, `docs/agent_workflow.md`, `tests/stage_1_3_user_test.md`, `README.md`, and Docker/CI memory limits were aligned:
>   1. **Testing, Gates & Heavy Commands (`base_tech_spec.md` §9/§13, `memory-guard`, `~/skills/global/AGENTS.md`):** Optional **Gate 3.5 External Review** (`external-code-review`) added to the Pre-4A Pause; **deliverable-doc cold-reader clarity checks** (`README.md`, user/dev/agent guides) added to Gate 4A/4B without re-running automated Gate 1–3 suites; all heavy builds/tests/sanitizers/linters run via `memguard` and `docker build` uses explicit `--resource memory=...` caps.
>   2. **Web UI Multi-Display & Blueprints (`web_ui_tech_spec.md` §4 rule 8, §10.6 `D22`, §11.3, §12, §14):** Orientation-aware 6-band D22 matrix (`1, 2, 3a, 3b, 4, 5`), `shell/` vs. `@container` ownership, `/ui-design-blueprint` (`docs/ui-blueprints/<screen-slug>/`) ahead of Phases 2–5 screens, L2 container-extreme & Tier-2 clamping checks, L3 Viewport Min/Max & Cross-Class Transition Matrix, and Gate 4 min/max + continuous resize/orientation sweeps.
>   3. **Manifests, Org Scans & Lifecycle (`base_tech_spec.md` §3/§8, `cpp23_tech_spec.md`, `typescript_tech_spec.md`, `system_architecture_spec.md`):** One-authoritative-manifest (`deps.json` + `native_manifests.ui -> ui/package.json` + `$WS_ROOT/ws-cache/pnpm`), mandatory two-checkpoint live GitHub org scans before any new mid-project base lib, and mandatory **Phase-Gate Library Lifecycle Review** at Phase 1 close (accepted Phase 0–1 working code stays intact — no gratuitous churn).
> - **Post-sync Gate-4A delta (optional before Gate 4B sign-off):** The `2026-12-10` Gate 4A pass predated the `2026-12-19` sync, so it did not cover (a) optional Gate 3.5 External Review (`run` or explicit `skip` log), (b) D22 min/max spot-checks & live resize sweep across Classes `1, 2, 3a, 3b, 5` (only `1440×900` Class 2 and `390×844` Class 4 were captured), or (c) cold-reader deliverable-doc audit of `README.md` / `docs/user/ssh-port-forwarding.md`. Lead decides whether to run that delta pass now or sign off Gate 4B and apply D22 starting Phase 2.

- **Stage ID:** `1.3`
- **Goal:** Build the Desktop/Tablet Exercise Registry, Equipment Setup Profile editor, and Program & Mesocycle Builder with live Muscle-Group Frequency & Volume Balance preview.
- **Delivers:** Shared TS Protobuf client & catalog stores, `/registry` view, `/programs` & `/programs/:id` authoring views, Playwright L3 Desktop smoke + visual tests, and `tests/stage_1_3_user_test.md`.
- **Depends on:** `1.2`.
- **Stage context:**
  - Desktop authoring & approvals use **pessimistic** updates (await server confirmation, surface inline errors with retry on failure).
  - Every view must render all 4 UX states (`loading`, `empty`, `populated`, `error`), map unknown backend errors to the fallback arm, and meet WCAG 2.2 AA in both Light and Dark themes.
  - Equipment setup fields stay collapsed behind the exercise name during creation/editing and auto-populate when added to a program slot.
  - Program Builder follows: Goal → Split Days → Ordered Daily Exercises (select Muscle Group first to filter active exercises) → Warm-ups, structural type (`standard | giant_set | myorep_match | superset`), intensifiers, optional starting weight → Benchmark toggle (enabled only for eligible `standard` exercises) + live Muscle-Group Frequency/Volume Balance badges.
- **Stage gate (Phase 1 Gate):**
  - Gate 1: `scripts/lint_ui.sh && scripts/build_ui.sh` clean (`≤ 500 KB` gzipped bundle).
  - Gate 2: Vitest L1 contract + L2 view/a11y tests pass.
  - Gate 3: Playwright L3 Desktop authoring smoke + Light/Dark `1440×900` visual checks pass against live C++23 server *(note: Stage 1.3 Gates 1–3 closed 2026-12-10 prior to the 2026-12-19 D22 update; full D22 matrix coverage for `/registry` & `/programs` folds in at Gate 4 spot-checks below and Stage `5.2`)*.
  - Gate 4: Token-Check Pause → **Gate 4A** (sub-agent runs `tests/stage_1_3_user_test.md` incl. Phase 1 regression and D22 min/max spot-checks + live resize sweep across Classes `1, 2, 3a, 3b, 5`) → **Gate 4B** (lead confirms authoring flow, multi-display resize feel, and Phase 1 library lifecycle review; approves Stage `1.3` & `phase/1` tag).

### Task `1.3.1`
- **Goal:** Implement shared TS Protobuf HTTP/WS client, error display map, and `catalogStore` + Dexie read-through cache with Vitest L1 contract tests.
- **Context:** Enforce clean API projection boundary (`ui/src/api/`) using `@bufbuild/protobuf` generated types and `ws-error-typescript`.
- **Inputs:** `1.2.3`, `0.3.2`.
- **Outputs:** `ui/src/api/client.ts`, `ui/src/api/errorMap.ts`, `ui/src/stores/catalogStore.ts`, `ui/tests/catalog_contract.test.ts`.
- **Files touched:** `ui/src/api/client.ts`, `ui/src/api/errorMap.ts`, `ui/src/stores/catalogStore.ts`, `ui/tests/catalog_contract.test.ts`.
- **Steps:**
  1. Implement typed Protobuf HTTP client with correlation headers, explicit timeout handling, and `Result<T, Code>` returns.
  2. Implement `errorMap.ts` mapping known backend codes + mandatory fallback arm for unknown codes.
  3. Implement `catalogStore.ts` actions for registry, overlays, setup profiles, pinned notes, and programs; write Vitest L1 contract tests against scripted mock transport.
- **Tests:** `scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `1.2.3`.
- **Handoff note:** Write `tmp/handoff/1.3.1.md` with store selectors and action signatures.

### Task `1.3.2`
- **Goal:** Build the Desktop `/registry` view (two-tier exercise registry, muscle-group filtering, custom exercises, archiving, collapsed Equipment Setup Profiles).
- **Context:** Runs in parallel with `1.3.3` (disjoint route/component files). Master exercises must never show a Delete action—only Hide/Archive overlay toggle.
- **Inputs:** `1.3.1`.
- **Outputs:** `ui/src/routes/registry.tsx`, `ui/src/components/registry/*`, `ui/tests/registry_view.test.tsx`.
- **Files touched:** `ui/src/routes/registry.tsx`, `ui/src/components/registry/ExerciseList.tsx`, `ui/src/components/registry/EquipmentProfileAccordion.tsx`, `ui/src/components/registry/CustomExerciseForm.tsx`, `ui/tests/registry_view.test.tsx`.
- **Steps:**
  1. Build muscle-group filter bar, active/archived master overlay list, custom exercise modal/panel, and collapsed Equipment Setup Profile drawer behind each exercise name.
  2. Write Vitest L2 tests covering all 4 UX states, unknown error fallback, keyboard navigation, and append-only master behavior.
- **Tests:** `scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `1.3.1`.
- **Handoff note:** Write `tmp/handoff/1.3.2.md` listing component props and test IDs.

### Task `1.3.3`
- **Goal:** Build the Desktop `/programs` & `/programs/:id` Program & Mesocycle Builder with live Muscle-Group Frequency/Volume Balance preview, Playwright L3 Desktop E2E tests, and `tests/stage_1_3_user_test.md`.
- **Context:** Runs in parallel with `1.3.2`. Must enforce selecting Muscle Group first to filter exercises, auto-populating collapsed setup profiles, optional starting weight, standard-only Benchmark validation, superset grouping, and live frequency/set-count balance chips.
- **Inputs:** `1.3.1`.
- **Outputs:** `ui/src/routes/programs.tsx`, `ui/src/routes/programs.$programId.tsx`, `ui/src/components/programs/*`, `ui/tests/program_builder.test.tsx`, `ui/e2e/phase1_desktop_authoring.spec.ts`, `tests/stage_1_3_user_test.md`.
- **Files touched:** `ui/src/routes/programs.tsx`, `ui/src/routes/programs.$programId.tsx`, `ui/src/components/programs/ProgramBuilder.tsx`, `ui/src/components/programs/SplitDayEditor.tsx`, `ui/src/components/programs/MuscleBalanceStrip.tsx`, `ui/tests/program_builder.test.tsx`, `ui/e2e/phase1_desktop_authoring.spec.ts`, `tests/stage_1_3_user_test.md`.
- **Steps:**
  1. Implement Goal → Split Days → Ordered Exercise Slot editor (muscle-group-first picker, auto-populated collapsed setup profile, warm-ups, structural types/supersets, intensifiers, optional starting weight, Benchmark toggle).
  2. Implement `MuscleBalanceStrip` using custom Tailwind HTML/SVG bars showing weekly hits & effective sets per muscle group with under/over-trained highlights.
  3. Write Vitest L2 tests, Playwright L3 happy-path + validation-error + Light/Dark `1440×900` visual checks, and `tests/stage_1_3_user_test.md`.
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit` (and `scripts/test_ui.sh e2e` at Gate 3).
- **Depends on:** `1.3.1`.
- **Handoff note:** Write `tmp/handoff/1.3.3.md` with E2E fixture setup and Phase 1 checklist items.

---

## Stage 1.4 — Pre-Phase-2 Audit Remediation

- **Stage ID:** `1.4` *(added `2026-12-26` on lead instruction: every finding of the `2026-12-26` full audit is fixed before Phase 2 starts)*
- **Goal:** Fix deployment, offline, data-integrity, security, CI, and authoring-UX defects found by the audit, and implement the three lead decisions below.
- **Depends on:** `1.3`.
- **Lead decisions (`2026-12-26`):**
  - **D-A New cycle per loop:** Advancing `benchmark → initial` closes the current `Mesocycle` and opens a **new** `Mesocycle` row in the same program (`cycle_number` = highest existing + 1). `program_id` + `cycle_number` is the link used to track and trend progress across cycles; old cycles are never overwritten or deleted.
  - **D-B Stale saves:** `Program` saves use optimistic locking and a stale save is **rejected**. `PinnedNote`, `EquipmentSetupProfile`, and `UserExerciseOverlay` keep the **newest** version (LWW, as §4 of `project_understanding.md`). Before the UI replaces a setup profile that was changed elsewhere since it was opened, it asks (added after the hand test).
  - **D-C Supersets:** A superset is **2 or more** exercises performed one after the other. One exercise alone is a regular set and is rejected as a superset.
- **Shared contract (binding on every task):**
  - `Program` gains `int64 version = 11`. A create sends `0`; the server stores `1`. An update must send the stored version; the server stores version + 1. A mismatch returns HTTP `409`, `ERROR_CODE_CONFLICT`, detail `catalog_error_code = "version_conflict"`. Exception: when the incoming program equals the stored one ignoring `version`, `created_at`, and `updated_at`, the server returns `200` with the stored program (safe retry after a lost response).
  - `AdvanceMesocyclePhaseResponse` gains `int64 program_version = 2`. Advancing increments the program version. On `benchmark → initial` the returned mesocycle is the new one (new `id`).
  - Deleting a program (added after the hand test): `POST /api/v1/programs/{id}/delete` with `DeleteProgramRequest` (stored `version` required). Removes the program, its split days, slots, mesocycles, and recommendations. A version mismatch returns `409`, `catalog_error_code = "version_conflict"`. A program with logged workouts or schedule adjustments is history and is never deleted: `409`, `catalog_error_code = "program_has_history"`. An unknown program returns `404`. The UI offers it for archived programs only.
  - `GetProgramResponse` and `CreateOrUpdateProgramResponse` gain `repeated Mesocycle mesocycles = 3` (all cycles of the program, ascending `cycle_number`).
  - `UpsertUserExerciseOverlayResponse`, `SaveEquipmentSetupProfileResponse`, `UpsertPinnedNoteResponse` gain `bool kept_newer = 2`. When the stored row is newer the server returns `200`, the **stored** row, and `kept_newer = true`. Newer means greater `(version, updated_at)`.
  - `ProgramExerciseSlot.equipment_profile_id`: **absent** = the server fills the default profile; **present but empty** = explicitly no profile, saved as none; otherwise the chosen profile. The UI always sends it present.
  - Superset rule (server and UI): within one split day, slots with `structural_type = superset` and the same `superset_group_id` number at least 2 and have consecutive positions. `superset_group_id` is only allowed on `superset` slots.
  - Bounds (server and UI): `history_window_x` 1–20; `target_sets` 1–20; reps 1–100; `total_rep_pool` 1–200; each phase week count 0–52; warm-up sets 1–10 and reps 1–50; weights 0–2000 kg; `load_increment_kg` > 0 and ≤ 100.
- **Stage gate:** Gates 1–2 per task; Gate 3 = `clang-debug`, `asan`, `tsan`, WASM parity, integration, Playwright E2E, runtime image booted behind Caddy with a verified TLS chain, and one green CI Deep Gate run on `dev`; then cross-model review, Pre-4A pause, and Gate 4 with `tests/stage_1_4_user_test.md`.

### Task `1.4.1` — Deployment, CI & dev scripts
- **Files touched:** `deploy/*`, `.dockerignore`, `.github/workflows/*`, `scripts/dev_ui.sh`, `scripts/dev_server.sh`, `README.md`, `docs/services.md`.
- **Steps:**
  1. **HTTPS:** Every TLS handshake currently fails because `:8443 { tls internal }` names no host. Use a required `LIFT_LAB_LAN_HOST` (LAN IP or hostname; Compose must fail with a clear message when unset) plus optional extra site addresses. Set `default_sni` so clients that connect by IP (no SNI) get a certificate valid for that IP. Remove HSTS (it would force HTTPS on every other port of that host). Add a strict CSP that the built UI runs under without console errors, allowing `'wasm-unsafe-eval'` for Phase 3. Pass `LIFT_LAB_ALLOWED_HOSTS` to the server container (consumed by `1.4.4`).
  2. **Runtime image:** strip `*.map`; `/app` owned by root and not writable by `liftlab`; pin `ubuntu` and `caddy` by digest; Compose services `read_only`, `cap_drop: [ALL]` (add back only what is proven necessary), tmpfs where needed. `.dockerignore` also excludes the TLS key and certificate patterns in `.gitignore`.
  3. **CI:** Fast and Deep Gates share `${{ github.workflow }}-${{ github.ref }}` as concurrency group, so the reusable Fast Gate never starts inside the Deep Gate. Use distinct literal prefixes. Add `permissions: contents: read`; pin `actions/checkout` by SHA. The runtime-image job must also check migrations, seed file, `sw.js`, absence of `*.map`, and start the container and get a healthy `/health`.
  4. **Dev scripts:** `dev_ui.sh` cannot reach `dev_server.sh` (separate container loopbacks). Join both to one user-defined Docker network with a stable alias and set `VITE_API_ORIGIN`, still overridable. Make `dev_server.sh` forward `LIFT_LAB_DATA_DIR`.
  5. Update `README.md` (setup with `LIFT_LAB_LAN_HOST`, trusting the CA, plain `docker build` fallback without memguard) and correct `docs/services.md`.
- **Tests:** Real TLS connections by IP and by hostname verified against the exported Caddy root (`curl --cacert`, no `-k`); `/health` and a static asset through Caddy; both dev scripts running together with the UI proxy returning `/config/ui`.

### Task `1.4.2` — Data integrity: persistence, catalog & core
- **Files touched:** `schemas/proto/*`, `docs/api_projection.md`, `migrations/0002_*.sql`, `src/core/lift_core/**`, `src/systems/persistence/**`, `src/systems/catalog_program/**`, `src/systems/transport/routes_catalog.cpp` *(field mapping and error mapping only)*, `CMakePresets.json`, `CMakeLists.txt`, `tests/cpp/**`.
- **Steps:**
  1. Implement the shared contract above. Migration `0002` adds `programs.version` (default `1`); `0001` is never edited.
  2. Program save: preserve stored `created_at`; reject a mesocycle `id` owned by another program and a duplicate `cycle_number`; `current_phase`, `cycle_number`, and `end_date` of an existing mesocycle change only through Advance, so a save that alters them is a validation error.
  3. Advance: guard the update on the expected current phase. On `benchmark → initial`, in one transaction: set `end_date` on the old row; insert the new row (server UUID, copied week plan, `start_date` = now, no `end_date`, `benchmark_discontinuous = false`); repoint the program.
  4. LWW for overlays, profiles, and notes, so an old write cannot revive a dismissed note. Clearing a sibling default bumps that sibling's version and timestamp. Align the `FakePersistenceBus` with the real store.
  5. Seed: an edited existing master exercise must **not** stop startup. Keep the stored append-only row, start normally, and report each conflicting ID in `MasterCatalogSeeded` and on stderr. Edited `muscle_groups` rows are updated from the seed.
  6. `ListExercises(include_archived=false)` omits archived master exercises; `muscle_group_id` and `search_query` apply to effective names and muscles, for master and custom entries.
  7. Reject: profiles or notes for unknown exercises, or that change the exercise of an existing row; custom overlays that reuse a master exercise ID.
  8. Store hardening: verify WAL mode took effect; fail on an unreadable migrations directory; no throwing directory iteration; export all mesocycles, in one read transaction.
  9. `lift_core`: enforce the superset rule and bounds; reject non-finite metric results; balance functions reject a mismatched `user_id`; follow-up targets cannot be `kPrimary`.
  10. Sanitizer presets: unit timeout 15 s, integration 60 s (`testing_spec.md` §4.1).
- **Tests:** One regression test per step that fails on the old code, including an upgrade test from a `0001`-only database holding data. `build/test debug`, `build wasm`, `lint_cpp`.

### Task `1.4.3` — Service worker & UI test foundation
- **Files touched:** `ui/package.json`, `ui/pnpm-lock.yaml`, `ui/vite.config.ts`, `ui/vitest.config.ts`, `ui/public/sw.js`, `ui/src/pwa/**`, `ui/src/main.tsx`, `ui/src/routes/__root.tsx`, `ui/src/stores/shellStore.ts`, `ui/src/styles/tokens.css`, `ui/tests/pwa_shell.test.ts`, `ui/tests/setup*`, `ui/tests/service_worker*`, `ui/tests/e2e/phase0_offline_boot.spec.ts`, `ui/tests/e2e/pwa_update.spec.ts`.
- **Steps:**
  1. Add the L2 stack `testing_spec.md` §1 already names: Testing Library (React, user-event), a DOM environment, `fake-indexeddb`; exact pins.
  2. At build time inject a content-based build ID and the full asset list into `dist/sw.js`. Each build has its own cache (`lift-lab-shell-<build-id>`); install caches the whole shell or fails; navigations and assets are served from the worker's own cache only; old caches go on activate. The shell HTML and its assets can never come from different builds.
  3. Never intercept `/api/*`, `/ws`, `/health`, or `/config/ui`; Dexie is their only offline source.
  4. No automatic `skipWaiting`. Show an "Update ready" banner whose button activates the new worker and reloads once. The banner must not reload over unsaved work without the user's action.
  5. Fix the header not sticking (`overflow-x-hidden` on the shell), use `dvh`, raise light-theme `success` and `warning` to ≥ 4.5:1 on `surface-elevated`, and stop first-run config defaults from overwriting a preference the user just chose.
- **Tests:** Service worker executed in tests, not text-matched. E2E: online visit → deploy a second build → one online visit → offline reload still works, for both builds.

### Task `1.4.4` — Transport, app & config hardening
- **Files touched:** `src/systems/transport/**`, `src/systems/config/**`, `src/app/**`, `include/user/**`, `app/main.cpp`, `config/app.json`, `tests/cpp/**`.
- **Steps:**
  1. Cross-site protection: mutating requests need an explicit supported `Content-Type` (also when the body is empty); if `Origin` is present it must match `Host`; reject `Sec-Fetch-Site: cross-site`; the same Origin check on `/ws`. Accept `Host` only when it is an IP literal, `localhost`, or in the new `allowed_hosts` config array / `LIFT_LAB_ALLOWED_HOSTS` (comma-separated); this stops DNS rebinding.
  2. Run request handling (bus calls, file reads) on a bounded worker pool, not the I/O threads; post responses back to the session strand; convert handler exceptions to `500`; join cleanly on stop.
  3. Set a fresh deadline before each response write. Bound the WebSocket write queue and close on overflow.
  4. Route on raw path segments and percent-decode each segment afterwards, so IDs containing `/` work. `5xx` bodies carry a generic message plus request ID; details go to stderr. Do not serve `*.map`.
  5. Stop transport before the bus. Resolve `migrations`, the seed file, and relative config paths from the app root (parent of the config directory) instead of the working directory. On config reload keep the running values of restart-only keys, so pending restarts stay reported.
- **Tests:** A regression test per step; `debug`, `asan`, `tsan`, `lint_cpp`.
- **Depends on:** `1.4.2`.

### Task `1.4.5` — Store, client & offline cache correctness
- **Files touched:** `ui/src/api/**`, `ui/src/stores/catalogStore.ts`, `ui/src/storage/db.ts`, `ui/biome.json`, `ui/tests/catalog_contract.test.ts`, `ui/tests/catalog_store.test.ts`.
- **Steps:**
  1. Map the shared contract, including `version_conflict` as its own error code and `kept_newer`.
  2. A partial program list must never be marked ready or written to Dexie; merge single programs into the cached list. Persist the catalog only from a complete, archived-inclusive load.
  3. Drop out-of-date responses (per-resource sequence); a load in flight when a mutation commits must not overwrite it; count concurrent mutations instead of a boolean.
  4. Encoding errors return a typed error and always release `mutating` and `previewLoading`.
  5. Fall back to Dexie on network errors, timeouts, and gateway failures (`502`/`503`/`504`), labelled as cached; `loadProgram` falls back too. Clear `previewError` after a successful save. Honour `api_base_path`.
  6. Restrict generated-proto imports to `src/api/**` for all of `src/**`.
- **Tests:** Store tests against `fake-indexeddb` for each step.
- **Depends on:** `1.4.2`, `1.4.3`.

### Task `1.4.6` — Program builder & registry UX
- **Files touched:** `ui/src/components/**`, `ui/src/routes/programs*.tsx`, `ui/src/routes/registry.tsx`, `ui/src/routes/index.tsx`, `ui/tests/program_builder.test.tsx`, `ui/tests/registry_view.test.tsx`, `ui/tests/e2e/phase1_desktop_authoring.spec.ts`, `tests/stage_1_4_user_test.md`.
- **Steps:**
  1. Unsaved changes: confirm before leaving by link, Back, Hide, Cancel, reload, or tab close. Advance is unavailable while there are unsaved changes, with the reason shown.
  2. On a program version conflict keep the draft on screen and offer "Load latest" (discards the draft after confirmation); never overwrite silently. When `kept_newer` is returned, say that a newer version was kept and show it.
  3. Number fields hold the raw text while typing and validate on blur and submit; editing min reps never rewrites max reps while typing. Enforce the shared bounds.
  4. Superset rule: allow an incomplete superset while drafting, block saving with a clear message, and delay the server preview until it is valid.
  5. "No setup profile" stays none after saving. New mesocycles start with `benchmark_discontinuous = false`. Show the current cycle number and a list of past cycles with their dates.
  6. Weight inputs follow the selected unit and convert to stored kg without drift when nothing was edited.
  7. Form errors link to their fields (`aria-invalid`, `aria-describedby`) and focus moves to the first. Inputs are ≥ 16 px on phones. The preview is not re-requested for unrelated edits. A cached or failed catalog is shown as such on the program page. Remove the unused placeholder views.
- **Tests:** Interaction tests (not static markup) per step. E2E: archive and restore, a rejected save, two-tab conflict, full cycle loop to cycle 2, offline registry and programs marked as cached.
- **Depends on:** `1.4.5`.

---

# Phase 2 — Offline Phone Execution, Skipped Days & Append-Only Sync *(Gym-Ready Milestone)*

**Phase Goal:** Deliver a complete, rock-solid offline phone gym tracker—pre-session hydration, focus-locked accordion cards, unified superset cards, single-button Rest/Rep timer, read-only swipeable history lookback, two-tier notes, on-the-fly swaps, skipped-day/muscle-group adjustments with frequency guardrails, and conflict-free append-only sync back to the home server.

## Stage 2.1 — `session_sync` System & Protobuf Sync Protocol

- **Stage ID:** `2.1` *(brief corrected `2026-12-27` against the code after Stage `1.4`; the former Task `2.1.2` is split into `2.1.2` and `2.1.3`)*
- **Goal:** Implement pre-session hydration packing, idempotent append-only session/schedule-adjustment ingestion, and newest-wins metadata merging on the C++23 backend.
- **Delivers:** `schemas/proto/sync_api.proto`, append-only workout ledger in `persistence`, `session_sync` system wired into `transport`, payload-size & idempotency verification, `tests/stage_2_1_user_test.md`.
- **Depends on:** `1.4` (Phase 1 closed).
- **State of the code this stage starts from:**
  - `persistence` has the tables (`workout_sessions`, `performed_*`, `session_log_notes`, `schedule_adjustments`), but `SaveWorkoutSession` **overwrites** a stored session, checks no mesocycle, and no command stores a `ScheduleAdjustment`. No route uses it yet.
  - `compute_rolling_7d_balance` fails as a whole when one session names an unknown exercise, so such a session must never be stored.
  - The core ↔ Protobuf mapping and the response helpers are private to `src/systems/transport/routes_catalog.cpp`; there is no mapping for sessions or adjustments.
- **Lead decisions:**
  - **D-D Program for the phone (`2026-12-27`):** Several programs can be `active` at once (it is the default for a new program). When more than one is active, the lifter picks one on the phone; the choice is remembered on the phone and only that program is downloaded.
  - **D-E Next training day (`2026-12-27`):** Split days rotate by `day_index`, not by weekday, as described under "Next day". Rest days are not tracked for now: the next workout is the one after the workout just finished. The date of every workout and of every skipped day is kept, so later policies can follow progress and trends from what the lifter really did.
  - **D-F Missed lifts (`2026-12-30`):** A set may have 0 completed reps. It is stored and shown as a failed attempt. A working set counts for weekly sets, training frequency, and "days since last hit" only when it has at least one completed rep in any of its clusters (`counts_as_working_set` in `lift_core`): a missed top weight followed by a 6-rep drop is one set. Strength (e1RM) is per cluster, so a cluster with 0 reps never gives a value. A workout of only missed lifts still moves the next day on. A warm-up may have 0 reps too. `reps_completed` must always be sent: left out, the workout is refused. `failure_rep_marker` is the rep that failed, counted from 1, so a missed first rep is 1. `avg_rep_time_sec` stays empty when the set has 0 completed reps.
- **Shared contract (binding on every task):**
  - **Routes:** `POST /api/v1/sync/hydrate` (`HydrationRequest` → `HydrationBundle`) and `POST /api/v1/sync/upload` (`IngestSessionBundleRequest` → `IngestSessionBundleResponse`). Existing `/api/v1` rules apply (Host, Origin, `Content-Type`, tenant check). Request-level errors use the existing `CatalogApiErrorResponse` envelope.
  - **Hydration content:** the chosen active program with all split days and its active mesocycle, `next_split_day_id`, master exercises, overlays (archived included, so old history keeps its names), equipment profiles, active pinned notes, muscle groups, exercise history, current `MuscleGroupBalanceState`, `hydration_epoch` (server time), and an optional `MicroPolicyArtifact` (absent until Phase 3).
  - **Program choice (D-D):** the request has `optional program_id`; the bundle lists every active program (`program_id`, `name`). Without a usable `program_id`, a single active program is used; with none or several, the bundle has no program and still succeeds with everything else. A program without an active mesocycle is returned without `next_split_day_id`.
  - **Next day (D-E):** look at the newest session or `skipped_day` of the active mesocycle (by `started_at` / `created_at`). After a session, or a skip with `skip_and_continue` or `redistribute_undertrained`, the next day is the following one by `day_index`, wrapping to the first. After `shift_schedule` it is the skipped day again. `muscle_group_override` does not move it. With no record, or when that day no longer exists in the program, it is the first day.
  - **Wrong phone clock:** a workout is stored whatever its date, but the next day and the balance ignore records dated more than 24 hours after the server's time, so one wrong date cannot hold them back for good. Up to 24 hours ahead counts as now: the balance is computed as of the later of the server's time and the newest accepted finish time.
  - **History:** grouped by `actual_exercise_ref_id`, only exercises with at least one set, newest first, across all programs and cycles. Each entry has session id, mesocycle id, split day id, phase, start time, the `PerformedExercise`, its own notes, and the notes on the whole session (not those on other exercises). Limits: `Program.history_window_x` for exercises in the program; `2` for other non-archived exercises that share a primary muscle with them. Every covered exercise is listed, even without entries, so a missing one means "not downloaded". Without a program the history is empty. The server clears IDs a read-only view does not need (`PerformedExercise.session_id`, `PerformedSet.id`, `PerformedSet.performed_exercise_id`).
  - **Size:** typical bundle (`X = 6`) `< 250 KB` target, `≤ 512 KB` hard ceiling. `history_window_x` may be up to 20, so above the ceiling the server drops the oldest history entries first (the newest entry of each exercise goes last) and sets `history_truncated = true`; it never drops anything else. One `LiveSetDelta` with 8 full clusters is `≤ 1 KB` (message only; its route comes in Phase 5).
  - **Upload:** at most 20 sessions, 100 adjustments, and 100 metadata deltas (notes and profiles together) per request, else `400`. Every item is stored on its own and gets one result (`id`, status, code, message), in request order. Status: `stored`, `already_stored`, `kept_newer`, `rejected`.
  - **Rejected is final, faults are not:** `rejected` means a retry can never succeed. A temporary fault (bus timeout, database error) fails the whole request with `5xx`; the phone keeps its queue and sends everything again. A rejected item leaves the send queue but stays on the phone, shown with its reason; a workout is never dropped silently.
  - **Request refused (`4xx`):** nothing is stored. The phone keeps its queue, stops automatic retries, and shows the error; after `413` (body over 1 MiB) it sends smaller batches. A wrong `user_id` on the request is `403`; inside one item it is `rejected`, code `validation_failed`.
  - **Append-only ledger:** the first stored version of a session or adjustment stays. The same `id` with the same content is `already_stored`; with other content it is `rejected`, code `content_conflict`. `sync_status` is ignored in the comparison and stored as `synced`. Both sides are normalised first: parent IDs and user IDs filled in, children in stored order. The session's own `device_id` is stored.
  - **Missing program:** a session or adjustment whose mesocycle does not exist for that user is `rejected`, code `mesocycle_not_found`. The check and the insert are one transaction, so a program delete cannot slip in between. A closed (earlier) mesocycle is accepted. A split day or slot that was since edited away is accepted.
  - **Session validity:** non-blank IDs, `phase_tag` set, known enum values, timestamps above 0, every number finite (including the equipment snapshot, which could otherwise not be read back), `completed_at` set and not before `started_at`, at least one performed set, unique child IDs, every set passes `validate_performed_set` (0 reps is allowed, see D-F), weights within `0–2000 kg`, and `planned`/`actual` exercises exist in the user's catalog (master, custom, or an own overlay of a master exercise; archived ones count). Otherwise `rejected`, code `validation_failed`. A child ID that already belongs to another session is `content_conflict`.
  - **Adjustment validity:** passes `validate_schedule_adjustment`, else `rejected`, code `validation_failed`.
  - **Metadata:** `PinnedNote` and `EquipmentSetupProfile` deltas go through the existing `catalog_program` upserts. The newest whole row wins, newer meaning greater `(version, updated_at)` *(D-B; not per field)*. A dismissed note is sent with status `dismissed`. Every permanent refusal by these upserts becomes `rejected`, code `validation_failed`, with the original reason in the message.
  - **Balance:** never stored; computed by `lift_core` at hydration. A skipped day adds no sets and no session.
- **Stage gate:**
  - Gate 1: `scripts/gen_proto.sh`, `scripts/build.sh debug`, `scripts/build.sh wasm`, `scripts/lint_cpp.sh`, `scripts/lint_ui.sh` clean.
  - Gate 2: `persistence` ledger tests and `session_sync` standalone Catch2 tests (idempotency, conflicts, newest-wins merge, next day, skipped-day balance, payload ceilings) pass.
  - Gate 3: Full-app integration test (hydration `< 500 ms` target / `< 1000 ms` CI, reconnect sync, late upload for a deleted program) + `clang-debug`/`asan`/`tsan` + WASM parity pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_2_1_user_test.md`) → **Gate 4B** (lead verifies hydration pack, idempotent upload, newest-wins merge, and payload budgets before Stage `2.2`).

### Task `2.1.1`
- **Goal:** Author `schemas/proto/sync_api.proto` and regenerate C++/TS Protobuf contracts and `docs/api_projection.md`.
- **Context:** Implement the messages of the Stage shared contract: `HydrationRequest`, `HydrationBundle` (with history, active-program, and `MicroPolicyArtifact` messages), `IngestSessionBundleRequest`, `IngestSessionBundleResponse`, `MetadataDeltaBatch`, per-item result and status, `LiveSetDelta`. Reuse `domain.proto` entities; change no existing message. Every message has a leading comment (it feeds `docs/api_projection.md`).
- **Inputs:** `1.1.1`, `1.4.2`.
- **Outputs:** `schemas/proto/sync_api.proto`, updated `docs/api_projection.md`, generated C++/TS outputs (gitignored), size test.
- **Files touched:** `schemas/proto/sync_api.proto`, `docs/api_projection.md`, `CMakeLists.txt`, `tests/cpp/sync_contract_test.cpp`.
- **Steps:**
  1. Author `schemas/proto/sync_api.proto`; run `scripts/gen_proto.sh`.
  2. Add `generated/cpp/sync_api.pb.cc` to `lift_lab_proto` in `CMakeLists.txt` (sources are listed by hand, so the new file is otherwise never compiled).
  3. Add `tests/cpp/sync_contract_test.cpp`: round trip of each envelope, and a `LiveSetDelta` with UUID IDs, a full target snapshot, and 8 fully filled clusters serializes to `≤ 1024` bytes.
- **Tests:** `scripts/gen_proto.sh && scripts/build.sh debug && scripts/test.sh debug && scripts/lint_cpp.sh && scripts/lint_ui.sh`.
- **Depends on:** `1.4.6`.
- **Handoff note:** Write `tmp/handoff/2.1.1.md` with exact message and field names and measured sizes.

### Task `2.1.2`
- **Goal:** Make the workout ledger in `persistence` append-only and add the queries hydration needs.
- **Context:** No Protobuf and no HTTP in this task. Follow the Stage shared contract for `already_stored`, `content_conflict`, `mesocycle_not_found`, and session validity. Migrations `0001` and `0002` are never edited; add `0003` only if a query needs an index.
- **Inputs:** `1.4.2`.
- **Outputs:** updated `persistence`, `lift_core` validator and shared exercise-attribution helper, tests.
- **Files touched:** `src/systems/persistence/**`, `src/core/lift_core/include/lift_core/validators.hpp`, `src/core/lift_core/include/lift_core/balance.hpp`, `src/core/lift_core/src/validators.cpp`, `src/core/lift_core/src/balance.cpp`, `src/systems/catalog_program/catalog_program_system.cpp` *(use the shared helper only)*, `migrations/0003_*.sql` *(only if needed)*, `tests/cpp/persistence_system_test.cpp`, `tests/cpp/data_integrity_test.cpp`, `tests/cpp/lift_core_domain_test.cpp`.
- **Steps:**
  1. Replace `SaveWorkoutSession` with `AppendWorkoutSession` and add `AppendScheduleAdjustment`. Each reply says whether the row was inserted or already there. Mesocycle check, comparison, and insert share one transaction. A child-ID clash is a content conflict, not a database error.
  2. Add the hydration queries: newest `N` performed exercises per exercise (`N` per exercise from the caller) with session header and notes, the newest session holding a working set for each exercise (for `days_since_last_hit`), and the newest session and `skipped_day` of a mesocycle.
  3. Add `validate_workout_session` to `lift_core`, and move the master-plus-overlay attribution merge there so `catalog_program` and `session_sync` use one rule.
  4. Give the existing session tests real mesocycles; the 1-year budget test keeps its limits.
- **Tests:** one regression test per rule that fails on the old code, `user_id` isolation, and an append racing a program delete. `scripts/build.sh debug && scripts/test.sh debug && scripts/build.sh wasm && scripts/lint_cpp.sh`.
- **Depends on:** `1.4.6`. *(Runs after `2.1.1` in the shared checkout: both build the same tree.)*
- **Handoff note:** Write `tmp/handoff/2.1.2.md` with the new bus requests, replies, and error codes.

### Task `2.1.3`
- **Goal:** Implement the `session_sync` C++23 system and wire `/api/v1/sync/hydrate` & `/api/v1/sync/upload` into `transport` and `app_api.cpp`.
- **Context:** Communicates with `persistence` and `catalog_program` only through the bus. The history limit for swap candidates is a `SessionSyncOptions` value (default `2`), not a config key. Each bus call has a 2 s timeout.
- **Inputs:** `2.1.1`, `2.1.2`, `1.4.4`.
- **Outputs:** `src/systems/session_sync/*`, `src/systems/transport/routes_sync.*`, shared transport mapping, updated `src/app/app_api.cpp`, tests, stage checklist.
- **Files touched:** `CMakeLists.txt`, `src/app/app_api.cpp`, `src/systems/session_sync/session_sync_types.hpp`, `src/systems/session_sync/session_sync_system.hpp`, `src/systems/session_sync/session_sync_system.cpp`, `src/systems/transport/routes_sync.hpp`, `src/systems/transport/routes_sync.cpp`, `src/systems/transport/routes_catalog.hpp`, `src/systems/transport/routes_catalog.cpp`, `src/systems/transport/api_response.hpp`, `src/systems/transport/api_response.cpp`, `src/systems/transport/proto_mapping.hpp`, `src/systems/transport/proto_mapping.cpp`, `src/systems/transport/transport_system.cpp`, `tests/cpp/session_sync_system_test.cpp`, `tests/cpp/phase2_sync_integration_test.cpp`, `tests/stage_2_1_user_test.md`.
- **Steps:**
  1. Move the core ↔ Protobuf mapping and the response helpers out of `routes_catalog.cpp` into `proto_mapping.*` and `api_response.*` without changing behaviour; add mappings for sessions, adjustments, and hydration.
  2. Implement `BuildHydrationBundle`, `IngestSessionBundle`, and `MergeMetadataDeltas` in `session_sync`. Size trimming is a pure function in `routes_sync.cpp`, applied to the mapped Protobuf bundle, because only there is the real serialized size known.
  3. Register `session_sync` in `app_api.cpp` (start after `catalog_program`, stop before it, counted in health), add `session_sync_types.hpp` to the `user_types.h` header list, and dispatch `/api/v1/sync/*`.
  4. Standalone tests against a simulated bus, and integration tests on the real server: retry after a lost response, conflicting content, newest-wins merge, skipped day without a fake workout, next-day rule, `user_id` isolation, a session with an unknown exercise refused while hydration keeps working, latency, and payload ceilings.
  5. **Deleted program:** author a program, delete it, upload a session and an adjustment for it. Both are `rejected` with `mesocycle_not_found`, nothing is stored, and other items in the same request are stored.
  6. Write `tests/stage_2_1_user_test.md`.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/test.sh integration && scripts/test.sh asan && scripts/test.sh tsan && scripts/lint_cpp.sh`.
- **Depends on:** `2.1.1`, `2.1.2`.
- **Handoff note:** Write `tmp/handoff/2.1.3.md` with exact sync HTTP routes, hydration response fields, and result codes.

---

## Stage 2.U — UI Overhaul & Design System *(inserted and signed off by the lead `2026-12-30`)*

- **Stage ID:** `2.U` *(lead priority: goes before every other open task, also before Gate 4A of Stage `2.1`)*
- **Goal:** Bring the existing pages in line with the new design system on all three layouts.
- **Source of truth, for this stage and for every later page and component:** `docs/ui-blueprints/lift_lab_ui_guidelines.md` (rules, tokens, layout matrix, checklist) and the three mockups beside it (`lift_lab_mobile_mockups.html`, `lift_lab_split_vertical_mockups.html`, `lift_lab_desktop_mockups.html`). The debugger toolbar in the mockups is never built into the app.
- **Layouts:** mobile below `640px`, split `640–1023px`, desktop from `1024px`. The guidelines leave `821–1023px` open; it uses the split layout. These replace the layout column of the D22 classes; the D22 sizes stay the sizes to test.
- **Delivers:** `Mono + Accents` tokens (`ui/src/styles/tokens.css`), shared pieces (`ui/src/components/ui/*`, `ui/src/components/shell/*`), new shell, Overview, Programs, Registry, Create Program (own route `/programs/new`), and layout tests.
- **Rules that hold beside the guidelines:** WCAG AA text contrast (status colours have a darker `*-text` variant in the light theme), 44px targets for touch, 16px inputs on phones, unsaved input survives a layout change.
- **Filled later:** the Overview shows weekly sets and recent sessions as empty until workouts exist. Task `2.2.5` fills both, and the next training day, from the downloaded data (`LOGGED_SETS`, `RecentSessionsCard`, and `firstDay` in `ui/src/routes/index.tsx`).
- **Gate:** Gates 1–3 for `ui/` and an independent review, then **the lead's explicit sign-off**. Nothing after this stage starts before that.

---

## Stage 2.2 — Offline Phone State Machines & Dexie Sync Engine

- **Stage ID:** `2.2` *(brief corrected `2027-01-01` against the code after Stages `2.1` and `2.U`; the former Task `2.2.2` is split into `2.2.2`, `2.2.4`, and `2.2.5`, and the server task `2.2.3` is new)*
- **Goal:** Implement the pure TypeScript execution state machines (focus-lock accordion, unified superset pointer, single-button Rest/Rep timer, read-only history lookback) and the Dexie offline storage/sync engine.
- **Delivers:** Pure unit-tested FSM modules, Dexie schema v2 (downloaded bundle, workouts, skipped days, metadata deltas), sync client and engine, `workoutStore`, the `/sync` page, and an Overview with real data.
- **Depends on:** `2.1.3`, `2.U` *(both signed off by the lead)*.
- **State of the code this stage starts from:**
  - No TypeScript type or mapping exists for workouts, skipped days, or the hydration bundle. All Protobuf mapping and the request helper are private to `ui/src/api/client.ts`. Only `ui/src/api/**` may import generated code (Biome rule).
  - `/sync` and `/workout/today` are placeholder views in `ui/src/routes/index.tsx`; routes are registered in `ui/src/main.tsx`.
  - Dexie v1 has a generic `pendingQueue` table that nothing writes. Its count is shown as `storageSummary.pendingQueueCount` in the navigation and on the Overview.
  - The Programs and Registry pages have their own cached copies in `appMeta`. They stay as they are; the workout side reads only the downloaded bundle.
  - `watchServerConnection(onAnswer)` in `ui/src/pwa/serverConnection.ts` already knows when the server is reachable again, and calls `onAnswer` after every check while the page is visible. Use it, not the browser's `online` event.
- **Stage context:**
  - **Focus-Lock Invariant:** `count(ActiveExpanded) <= 1` always. Final keystroke on the last set **never** auto-collapses a card; collapse requires explicit `"Complete Exercise"` or opening another card. `CompletedCollapsed` cards are always re-openable.
  - **Superset Invariant:** Linked slots sharing `superset_group_id` occupy one unified card with an alternating active slot pointer (`A1 → B1 → A2 → B2`).
  - **Timer Invariant:** Single-button cycle `Idle → SetActive → Resting → SetActive`, cleanly toggleable on/off; untimed sets store `null` (never `0`); long-press pauses without corrupting `avg_rep_time_sec`; timer persists uninterrupted during history lookback.
  - **History Lookback Invariant:** `offset -1..-X` is strictly read-only with one-tap return to `offset 0`.
  - **Optimistic-Local Policy:** All gym mutations persist immediately into Dexie so browser reload in Airplane Mode loses zero data.
- **Shared contract (binding on every task):**
  - **Downloaded bundle:** stored as one row with the raw Protobuf bytes, replaced as a whole. It is decoded once and mapped to domain types in memory. An unreadable row counts as "nothing downloaded", never as a crash.
  - **Local records:** a workout is `draft` (still running), `pending` (finished, waits for upload), `uploaded` (the server has it, the downloaded bundle does not show it yet), or `rejected` (refused for good). Skipped days and metadata deltas have the same states without `draft`. At most one draft exists.
  - **Deletion:** `uploaded` records are deleted in the same transaction that stores a bundle requested after their upload. `rejected` ones stay with their reason until the lifter removes them. `draft` and `pending` ones are never deleted by the app.
  - **Order of a sync:** upload everything, oldest first, then download. While a workout is running only the upload runs, so targets and history do not change under it; the download follows after the finish.
  - **Errors:** see "Rejected is final", "Request refused", and "Upload" in Stage `2.1`. No network, timeout, and `5xx`: keep all, retry later with growing pauses; after a timeout or `504` with smaller batches. `413`: halve the batch at once. Any other `4xx`: keep all, stop automatic retries, show the error. An item that cannot be encoded, or is too large alone, is `rejected` on the phone, so it cannot block the others.
  - **Next day on the phone:** `next_split_day_id` of the bundle, then the newest own record of the active mesocycle that the bundle does not contain yet (`pending` or `uploaded`, not `rejected`), by the rules of D-E. A record older than the newest history entry of that mesocycle does not move the day.
  - **Program choice (D-D):** kept on the device. Without a choice and with several active programs the bundle has no program; the app then asks for one.
  - **Times and IDs:** new IDs are UUIDv7 made with `crypto.getRandomValues` (`randomUUID` is missing outside HTTPS). Each browser has one random `device_id`, made once and kept in `appMeta`. `occurred_date` and "per day" use the phone's local date.
- **Stage gate:**
  - Gate 1: `scripts/gen_proto.sh`, `scripts/build.sh debug`, `scripts/lint_cpp.sh`, `scripts/lint_ui.sh`, `scripts/build_ui.sh` clean.
  - Gate 2: Exhaustive Vitest L1/L2 FSM & Dexie durability/sync contract tests and the `session_sync` Catch2 tests pass.
  - Gate 3: Playwright sync smoke against a live server (pending workout → offline reload → reconnect → stored on the server → Overview updated) + `clang-debug`/`asan`/`tsan` + WASM parity pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_2_2_user_test.md`) → **Gate 4B** (lead verifies FSM invariants and `/sync` offline queue behavior before Stage `2.3`).

### Task `2.2.1`
- **Goal:** Implement pure TypeScript execution FSMs (`accordionFsm`, `timerFsm`, `historyLookbackFsm`) with exhaustive Vitest unit tests.
- **Context:** Pure functions with zero DOM/React dependencies so every invariant is provably tested in milliseconds. Runs in parallel with `2.2.2` and `2.2.3`.
- **Inputs:** `2.1.1`.
- **Outputs / Files touched:** `ui/src/fsm/accordionFsm.ts`, `ui/src/fsm/timerFsm.ts`, `ui/src/fsm/historyLookbackFsm.ts`, `ui/tests/fsm_suite.test.ts` (all new).
- **Rules for all three:** `reduce(state, event) → state`; an event that does not apply returns the same object; states are plain JSON (they are saved with the running workout and restored after a reload); no clock inside, events that measure time carry `atEpochMs`.
- **Rule for timing *(added after the reviews, `2027-01-01`)*:** a wrong rest or set time is worse than none, because the later policies learn from it. Only two taps give a value; anything in doubt stays unknown. A timing belongs to its set, so sets may be logged late or in another order.
- **Steps:**
  1. `accordionFsm`: cards with an ID, one or more slots (each with its planned number of sets and the number of done sets), and `pending | active | completed`. A set is done when it was timed or logged. Opening a card makes the previously active one `pending` again, or `completed` if it had been completed before it was re-opened. A done set only moves the slot pointer, never the card. Completing collapses the card and opens nothing by itself; a selector names the next pending card. The pointer goes to the open slot with the fewest done sets (`A` 3 sets, `B` 2 sets: `A1 B1 A2 B2 A3`); the lifter can also pick a slot directly. Cards, slots, and sets can be added, removed, or swapped without breaking an invariant. Counts are sent as they are, not as steps, so they cannot drift away from the timer.
  2. `timerFsm`: a list of taps, logs, and pauses, from which the phase (`off | idle | set_active | resting`, the last two also paused) and the timings are read. Tap: `idle → set_active` (rest before this set unknown), `set_active → resting` (gives the set's duration), `resting → set_active` (gives the rest before the next set). Pausing leaves the paused time out of every duration. A set logged without an end tap gives no duration, and the rest shown after it is not recorded. A tap, a log, and a running set can be taken back; what followed is then right again. Two taps within 1.5 s are one. Turning the timer off keeps what was measured; turning it on starts at `idle`. Results are whole seconds or absent, never `0` for "unknown". A clock that went backwards gives no value.
  3. `avgRepTimeSec(durationSec, reps)`: reps are the completed reps of all clusters of a working set; `undefined` without a duration, with a duration of `0`, or with 0 reps.
  4. `historyLookbackFsm`: offset `0..-N`, `N` = number of downloaded entries; older, newer, go to (for a swipe that lands on a page), back to today; `canEdit` only at `0`; fewer entries clamp the offset; another exercise resets it to `0`. It knows nothing about the timer.
- **Tests:** every transition, plus random event sequences from a seeded generator (no new package) that check each invariant after every event. `scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `2.1.1`.
- **Handoff note:** Write `tmp/handoff/2.2.1.md` with exact FSM state/event types.

### Task `2.2.2`
- **Goal:** Give the phone its data layer: domain types and mapping for workouts, skipped days, and the bundle, a sync API client, and Dexie schema v2.
- **Context:** No behaviour yet: no engine, no store, no page. Runs in parallel with `2.2.1` and `2.2.3`.
- **Inputs:** `2.1.3`, and `HydrationBundle.recent_sessions` of Task `2.2.3` (the schema and the generated code are already in the tree).
- **Outputs / Files touched:** new `ui/src/api/protoMapping.ts`, `ui/src/api/protoRequest.ts`, `ui/src/api/syncClient.ts`, `ui/src/api/workoutTypes.ts`, `ui/src/storage/workoutDb.ts`, `ui/src/storage/ids.ts`, `ui/tests/sync_contract.test.ts`, `ui/tests/workout_db.test.ts`; changed `ui/src/api/client.ts`, `ui/src/storage/db.ts`, `ui/tests/catalog_contract.test.ts` and `ui/tests/pwa_shell.test.ts` (only the asserted schema version).
- **Steps:**
  1. Move the Protobuf mapping of `client.ts` to `protoMapping.ts`, and the request helper with its error decoding to `protoRequest.ts`, without a change in behaviour. `CatalogApiClient` keeps its exports and its tests pass unchanged.
  2. `workoutTypes.ts`: domain types for everything in `WorkoutSession`, `ScheduleAdjustment`, and `HydrationBundle`, in the style of `types.ts` (string unions, `…EpochMs`, optional fields as `| undefined`). A missing optional field stays `undefined` in both directions, and `repsCompleted: 0`, `rir: 0`, and `restBeforeSec: 0` survive the round trip as `0`.
  3. `syncClient.ts`: `hydrate(programId?)` returns the raw response bytes and the decoded bundle; `upload({deviceId, sessions, adjustments, notes, profiles})` returns the four result lists with their status. Results must match the sent items one to one by order and ID; otherwise the answer is a `DECODE_ERROR`. A `413` is decided by the status alone. Timeout `30 s`. Export `decodeHydrationBundle(bytes)` and a check whether one item can be encoded.
  4. `db.ts`: version 2 keeps the version 1 declaration, drops `pendingQueue`, and adds `hydration` (`id`), `workouts` (`id, status, startedAtEpochMs`), `scheduleAdjustments` (`id, status, createdAtEpochMs`), and `metadataDeltas` (`key, status`; one row per note or profile, the newest change wins). Write transactions are flushed to disk (`chromeTransactionDurability: "strict"`). Data of version 1 survives the upgrade. `getStorageSummary().pendingQueueCount` counts `pending` workouts, skipped days, and metadata deltas.
  5. `workoutDb.ts`: typed access with `Result`, as in `db.ts`. Needed: load and replace the bundle (deleting the given `uploaded` records in the same transaction); load, create, and save the draft, where a save names the revision it is based on and fails with its own error code when another tab was faster; creating a second draft fails; finish a draft (`draft → pending`); add a skipped day; put a metadata delta; list `pending` items oldest first; apply upload results in one transaction, where a metadata row that changed since it was read stays `pending`; list and remove `rejected` items. Plus program choice and device ID in `appMeta`.
  6. `ids.ts`: `newUuidV7(nowEpochMs?)` (RFC 9562, increasing within one millisecond) and `localDate(epochMs)` (`YYYY-MM-DD`).
- **Tests:** mapping round trips for every field, with every optional field once set and once absent; upgrade from a filled version 1 database; each transaction all-or-nothing; revision conflict. `scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `2.1.3`.
- **Handoff note:** Write `tmp/handoff/2.2.2.md` with the table names, record types, and function signatures.

### Task `2.2.3`
- **Goal:** Send the workouts of the last days with the hydration bundle, so that the Overview can show them.
- **Context:** The exercise history cannot answer "sets per day" and "recent sessions": it covers only exercises of the chosen program and those that share a primary muscle, so a workout with other exercises would be missing or counted too low, and without a program choice it is empty. Runs in parallel with `2.2.1` and `2.2.2`.
- **Inputs:** `2.1.3`. The schema change (`RecentSession`, `HydrationBundle.recent_sessions`) and the generated code are already in the tree, made by the main agent.
- **Files touched:** `src/systems/session_sync/session_sync_types.hpp`, `src/systems/session_sync/session_sync_system.cpp`, `src/systems/transport/proto_mapping.cpp`, `tests/cpp/session_sync_system_test.cpp`, `tests/cpp/sync_contract_test.cpp`, `tests/cpp/phase2_sync_integration_test.cpp`.
- **Steps:**
  1. Fill `recent_sessions` from the session window that the balance already queries (no new query): sessions started in the last 8 × 24 hours up to the accepted clock tolerance, of all programs, newest first (by start time, then ID), at most 50. With or without a program choice.
  2. `working_set_count` uses `lift_core`'s `counts_as_working_set`; `exercise_count` counts exercises with at least one set.
  3. Day and program name come from the user's programs of any status; they stay empty when the program or the day no longer exists.
- **Tests:** order, limit, 8-day edge, missed lifts and warm-ups not counted, a day that was edited away, a program that is not the chosen one, no program, future date; round trip through the route; the existing size and time budgets still hold. `scripts/build.sh debug && scripts/test.sh debug`, `scripts/lint_cpp.sh`, `asan`.
- **Depends on:** `2.1.3`.
- **Handoff note:** Write `tmp/handoff/2.2.3.md`.

### Task `2.2.4`
- **Goal:** Build the sync engine and the `workoutStore` on the data layer of Task `2.2.2`.
- **Inputs:** `2.2.1`, `2.2.2`.
- **Outputs / Files touched:** new `ui/src/sync/syncEngine.ts`, `ui/src/sync/nextSplitDay.ts`, `ui/src/workout/validateWorkout.ts`, `ui/src/stores/workoutStore.ts`, `ui/src/stores/syncStore.ts`, `ui/tests/sync_engine.test.ts`, `ui/tests/workout_store.test.ts`; changed `ui/src/main.tsx` (start and `onAnswer`); `ui/src/storage/workoutDb.ts` only where a query is missing.
- **Steps:**
  1. `syncEngine.ts`: one sync at a time per browser (`navigator.locks` where it exists, one running promise per tab always; running twice would be harmless, because uploads can be repeated). Upload in batches within the limits of Stage `2.1`, apply the results, then download. A result that is missing or has an unknown status leaves the item `pending` and ends the sync with an error.
  2. Automatic sync from `onAnswer`: when something is `pending`, automatic retries are not stopped, and the pause after the last failure (`5 s`, `15 s`, `1 min`, then `5 min`) is over; or when the bundle is missing or older than 10 minutes. Also right after a finish, a skipped day, or a changed note. "Sync Now" ignores the pause and the stop.
  3. `syncStore.ts`: phase (`idle | uploading | downloading`), last error with the formatted text, whether automatic retries are stopped, last successful sync, counts per state, `rejected` items with reason, time of the bundle, active programs, whether a program must be chosen, whether an old tab blocks the storage (`STORAGE_BLOCKED`), and changes of notes or profiles that lost against a newer one (`kept_newer`). It also refreshes `storageSummary`.
  4. `nextSplitDay.ts`: pure, by the shared contract; the same cases as the Catch2 tests of `next_split_day_id`.
  5. `validateWorkout.ts`: the server's rules of "Session validity" (Stage `2.1`) and of `validate_performed_set`, `validate_cluster_sequence`, and the session checks in `src/core/lift_core/src/validators.cpp`; returns every problem with its path, so that the page can mark the field.
  6. `workoutStore.ts`: start a workout from a split day of the bundle (a copy of the day goes into the draft, so later changes do not touch it), edit sets and clusters, swap an exercise, add and remove sets, session notes, readiness, joint and stimulus flags, the accordion and timer states, finish, discard (only after an explicit call), skip a day, replace a muscle group, change pinned notes and profiles (over the bundle, with the version one higher). Each change is saved at once, in order; a failed save is a visible state, never silent. While entering, weight and reps may be empty. A finish drops sets without reps entered, numbers the rest from 0, takes rest and set times from `readTimer`, refuses an invalid workout with the list of problems, and never turns an empty field into 0. After a start, a reload restores the draft with the accordion and timer.
  7. Ask the browser once to keep the data (`navigator.storage.persist()`) when the first workout starts.
- **Tests:** fake transport and `fake-indexeddb`: every row of the error contract; crash between upload and download; a change during an upload; two tabs; a draft while syncing; reload in the middle of a workout; rejected items; `400` stops, "Sync Now" goes on. `scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `2.2.1`, `2.2.2`.
- **Handoff note:** Write `tmp/handoff/2.2.4.md` with the action signatures of both stores.

### Task `2.2.5`
- **Goal:** Build the `/sync` page and fill the Overview with real data.
- **Context:** Needs the locked design `docs/ui-blueprints/sync/`, made with the lead. Follows `docs/ui-blueprints/lift_lab_ui_guidelines.md`.
- **Inputs:** `2.2.3`, `2.2.4`, the `/sync` design.
- **Outputs / Files touched:** new `ui/src/routes/sync.tsx`, `ui/src/components/sync/*`, `ui/tests/sync_view.test.tsx`, `ui/tests/e2e/phase2_sync.spec.ts`, `tests/stage_2_2_user_test.md`; changed `ui/src/routes/index.tsx`, `ui/src/main.tsx`, `ui/src/components/shell/ShellNav.tsx`, `ui/tests/layouts.test.tsx`, `ui/tests/e2e/ui_layouts.spec.ts`.
- **Steps:**
  1. `/sync`: the four UX states, waiting and refused items with their reason, "Sync Now", last sync, program choice, and removing a refused item after a confirmation.
  2. Overview: next training day of the chosen program, working sets per day of the last 7 local days, and recent sessions, from the bundle plus own records it does not contain yet (`LOGGED_SETS`, `RecentSessionsCard`, and `firstDay` in `ui/src/routes/index.tsx`).
  3. Playwright smoke of Gate 3 and the hand test of this stage.
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit && scripts/test_ui.sh e2e`.
- **Depends on:** `2.2.3`, `2.2.4`.
- **Handoff note:** Write `tmp/handoff/2.2.5.md`.

---

## Stage 2.3 — Live Gym Phone UI (`/workout/today`) & Offline E2E Verification

- **Stage ID:** `2.3`
- **Goal:** Build the thumb-first offline Phone live execution experience and verify full Airplane-Mode gym logging, visuals, storage/network budgets, and reconnect sync end-to-end.
- **Delivers:** Complete `/workout/today` UI, Playwright Airplane-Mode mobile E2E + visual/storage/network budget suite, and `tests/stage_2_3_user_test.md` (**Gym-Ready Milestone**).
- **Depends on:** `2.2`, `2.1.3`.
- **Stage context:**
  - Active D22 display classes (`testing_spec.md` §3.4.1): **Class 4** `Primary`; **Classes 1** (cap `2560px`), **2, 3a, 3b, 5** `Supported`. Design system: `docs/ui-blueprints/lift_lab_ui_guidelines.md`. Visual reference: `docs/ui-blueprints/workout-today/` (and `/sync`) locked via `/ui-design-blueprint` ahead of `2.3.1`.
  - All primary coarse-pointer controls enforce `≥ 44×44 px` touch targets (`≥ 8 px` spacing), `≥ 16 px` inputs, zero hover-only actions/tooltips, `100dvh`, `env(safe-area-inset-*)`, `overscroll-behavior: contain` on drawers/sheets, `scrollbar-gutter: stable`, `scroll-padding`, Class 5 (`<=500px`) secondary-bar unsticking, and WCAG 2.2 AA contrast in both Light and Dark themes (high-contrast dark gym mode primary). `shell/` owns viewport-class macro layout & transitions; workout views adapt via `@container` + design tokens with viewport-safe Tier-2 clamping.
  - Horizontal swipe between Today and `History[-1..-X]` uses **native CSS Scroll-Snap** (`scroll-snap-type: x mandatory`) with single-pointer Prev/Next buttons + keyboard alternatives (`WCAG 2.5.7`); read-only history cards carry distinct tinted visual framing, `Cycle Phase` badge, date-bound `SessionLogNote`, and a sticky one-tap `"Back to Today"` pill.
  - Inline single-row set entry supports standard sets, giant-set pool counter, myorep-match target tracker, and sequential inline intensifier clusters (`dropset`, `myorep`, `long_length_partial`) with failure-rep marker and follow-up drop/rep target.
  - Optional zero-friction biofeedback: 1-tap readiness pill in session header + 1-tap Joint (`OK | Tight | Pain`) and Stimulus chips beside `"Complete Exercise"` (all 0-tap ignorable).
- **Stage gate (Phase 2 Gate — Gym-Ready Milestone):**
  - Gate 1: `scripts/lint_ui.sh && scripts/build_ui.sh` clean (`≤ 500 KB` gzipped).
  - Gate 2: All Vitest L1/L2 tests pass (incl. `< 32 ms` set-entry perf smoke, container-extreme layout checks, and Tier-2 clamping).
  - Gate 3: Playwright L3 Airplane-Mode offline PWA suite passes against live C++23 server (full **D22 Viewport Min/Max & Transition Matrix** across `/workout/today` & `/sync` in Light/Dark themes verifying zero overflow, visual alignment against `docs/ui-blueprints/`, and intact active accordion/timer/draft/sheet state across resize & orientation flips; IndexedDB `≤ 10 MB`, hydration `≤ 512 KB`, zero data loss across offline reload).
  - Gate 4: Token-Check Pause → **Gate 4A** (sub-agent runs `tests/stage_2_3_user_test.md` incl. Phase 2 regression, Core Gym-Floor Smoke, D22 min/max visual-reference spot-checks, and continuous resize/orientation-flip sweep) → **Gate 4B** (lead verifies real gym flow on phone/mobile browser in Airplane Mode + multi-display min/max & dynamic transition feel + Phase 2 library lifecycle review; approves Stage `2.3` & `phase/2` + `v0.1.0` tag).

### Task `2.3.1`
- **Goal:** Build the Phone `/workout/today` live execution UI (focus-locked cards, unified superset card, inline set/cluster rows, single-button timer, read-only swipe history, skipped-day/muscle-group swap controls, two-tier notes).
- **Context:** Wires `accordionFsm`, `timerFsm`, `historyLookbackFsm`, and `workoutStore` from Stage 2.2. Must never auto-collapse on final keystroke.
- **Rules from Stage `2.2` *(added `2027-01-01`; details in `tmp/handoff/2.2.4.md`, "What 2.3.1 must do")*:** ask before a finish drops a set or a follow-up that was touched but has no reps; confirm before a day is skipped (the server never changes a skip) and before a workout is discarded; show a failed save, a workout changed in another tab, and a lost note; typing the reps before tapping "end" must not turn that tap into the start of the next set; only an explicit action marks a set as not done; an empty field is never 0.
- **Inputs:** `2.2.1`, `2.2.4`, `2.1.3`.
- **Outputs:** `ui/src/routes/workout.today.tsx`, `ui/src/components/workout/*`, `ui/tests/workout_today_view.test.tsx`.
- **Files touched:** `ui/src/routes/workout.today.tsx`, `ui/src/components/workout/SessionHeader.tsx`, `ui/src/components/workout/SkipOrSwapMuscleDrawer.tsx`, `ui/src/components/workout/ExerciseAccordionCard.tsx`, `ui/src/components/workout/SupersetAccordionCard.tsx`, `ui/src/components/workout/InlineSetRow.tsx`, `ui/src/components/workout/RestRepTimerBar.tsx`, `ui/src/components/workout/HistoryLookbackCarousel.tsx`, `ui/src/components/workout/ExerciseOverflowSheet.tsx`, `ui/tests/workout_today_view.test.tsx`.
- **Steps:**
  1. Build `SessionHeader` (offline-ready badge, 1-tap readiness pill, non-blocking Muscle-Group Frequency/Recovery warnings, `"Skip Day / Change Muscle Focus"` trigger) and `SkipOrSwapMuscleDrawer`.
  2. Build `ExerciseAccordionCard` and `SupersetAccordionCard` (prominent Pinned Notes, collapsed Setup Profile badge, explicit `"Complete Exercise"` bar with optional Joint/Stimulus chips, overflow sheet for Exercise Swap / Add-Remove Set / Session Note / Pinned Note edit).
  3. Build `InlineSetRow` (applies the server's set rules before a set or workout can be finished, so a finished workout is not rejected; an empty reps field is not 0, a missed lift must be entered as 0 on purpose; weight, reps, RIR, failure marker, inline intensifier cluster chips), `RestRepTimerBar` (single-button + opt-out toggle), and `HistoryLookbackCarousel` (CSS scroll-snap, strictly read-only, phase badge, one-tap `"Back to Today"`).
  4. Write Vitest L2 tests covering every FSM invariant, four UX states, tight/wide `@container` extremes, narrow-viewport error/banner wrapping, and set-entry interaction latency (`< 32 ms`).
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `2.2.5`.
- **Handoff note:** Write `tmp/handoff/2.3.1.md` with mobile test selectors and offline smoke flow.

### Task `2.3.2`
- **Goal:** Author Playwright L3 Airplane-Mode offline PWA E2E suite (functionality, Light/Dark visuals, IndexedDB & network transfer budgets) and `tests/stage_2_3_user_test.md`.
- **Context:** Runs against the live C++23 server. Verifies full offline gym workflow including browser reload while offline and reconnect sync back to Desktop views.
- **Inputs:** `2.3.1`.
- **Outputs:** `ui/tests/e2e/phase2_offline_gym.spec.ts`, `tests/stage_2_3_user_test.md`.
- **Files touched:** `ui/tests/e2e/phase2_offline_gym.spec.ts`, `tests/stage_2_3_user_test.md`.
- **Steps:**
  1. Write Playwright E2E spec: seed/author program on Desktop → hydrate on `390×844` mobile context → switch context offline → execute standard + superset + dropset + timer + swipe read-only history + swap + skipped-day/note → reload offline (verify durability) → go online → sync → verify session & muscle balance on server.
  2. Add Light/Dark **D22 Viewport Min/Max & Transition Matrix** assertions (`testing_spec.md` §3.4.1: min/max bounds of Classes `1, 2, 3a, 3b, 4, 5` + programmatic cross-class resize & portrait↔landscape transitions verifying zero overflow, `≥ 44×44 px` touch targets, `≥ 16 px` inputs, reachable `360px` bottom sheets, and preserved active card/timer/unsaved set inputs), IndexedDB (`≤ 10 MB`), and transfer-byte assertions.
  3. Author `tests/stage_2_3_user_test.md` (establishing the Core Gym-Floor Smoke section carried forward into later phases, including D22 min/max spot-checks against `docs/ui-blueprints/workout-today/` and live continuous resize/orientation-flip transitions).
- **Tests:** `scripts/test_ui.sh e2e`.
- **Depends on:** `2.3.1`.
- **Handoff note:** Write `tmp/handoff/2.3.2.md` recording measured bundle, IndexedDB, hydration, and sync byte totals.

---

# Phase 3 — Deterministic Progression, WASM Micro-Policy & Analytics

**Phase Goal:** Add the Day-1 deterministic Macro & Micro progression engine compiled to both native C++23 and Emscripten WASM (`< 5 ms` offline inference), Desktop `uPlot` analytics & Benchmark comparisons, and the human-in-the-loop Recommendation workflow.

## Stage 3.1 — Deterministic Engine (`lift_core` + WASM + `adaptive_engine`)

- **Stage ID:** `3.1`
- **Goal:** Implement deterministic Macro/Micro progression, hard physiological safety clipping, Native↔WASM bit-parity verification, and the `adaptive_engine` C++23 system.
- **Delivers:** Deterministic progression & safety bounds in `lift_core` (native + Emscripten WASM), `scripts/test_wasm_parity.sh`, `≥ 10,000`-case safety property suite, `adaptive_engine` system + `< 50 KB` `MicroPolicyArtifact` compiler.
- **Depends on:** `2.3` (Phase 2 closed).
- **Stage context:**
  - Deterministic policy covers `Initial → Intense → Deload → Benchmark`, equipment increment quantization, intensifier failure-rep & drop-weight planning, swap mini-calibration, and `joint_flag == pain` immediate suppression.
  - Hard safety bounds (`Clip_B(s)`): weekly load delta `≤ +5%` upper / `≤ +7.5%` lower (quantized), weekly muscle volume delta `≤ +2` sets, never `RIR < 0` outside planned intensifiers.
  - WASM budgets: gzipped WASM `≤ 150 KB`, inference `< 5 ms` target (`< 15 ms` CI), compiled `MicroPolicyArtifact ≤ 50 KB` hard cap.
- **Stage gate:**
  - Gate 1: `scripts/gen_proto.sh`, `scripts/build.sh debug`, `scripts/build.sh wasm`, `scripts/lint_cpp.sh` clean.
  - Gate 2: Catch2 unit tests + `≥ 10,000`-case safety property tests pass.
  - Gate 3: `scripts/test_wasm_parity.sh` bit-parity + `< 15 ms` CI latency + `asan`/`tsan` + Clang cross-check pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_3_1_user_test.md`) → **Gate 4B** (lead verifies deterministic progression, WASM parity/latency, and safety property suite before Stage `3.2`).

### Task `3.1.1`
- **Goal:** Implement deterministic Macro/Micro progression + hard safety bounds in `lift_core`, Emscripten WASM bindings, `≥ 10,000`-case safety property suite, and `scripts/test_wasm_parity.sh`.
- **Context:** Export Protobuf-in / Protobuf-out WASM entry point (`evaluate_micro_policy_pb`) so TS↔WASM crossing uses identical wire contracts with zero manual struct mirroring.
- **Inputs:** `1.1.2`, `2.1.1`.
- **Outputs:** `schemas/proto/adaptive_api.proto`, `src/core/lift_core/include/lift_core/policy_det.hpp`, `src/core/lift_core/src/policy_det.cpp`, `src/core/lift_core/src/wasm_bindings.cpp`, `tests/cpp/safety_bounds_property_test.cpp`, `tests/wasm/parity.test.ts`, `scripts/test_wasm_parity.sh`.
- **Files touched:** `schemas/proto/adaptive_api.proto`, `docs/api_projection.md`, `src/core/lift_core/CMakeLists.txt`, `src/core/lift_core/include/lift_core/policy_det.hpp`, `src/core/lift_core/src/policy_det.cpp`, `src/core/lift_core/src/wasm_bindings.cpp`, `tests/cpp/safety_bounds_property_test.cpp`, `tests/wasm/parity.test.ts`, `scripts/test_wasm_parity.sh`.
- **Steps:**
  1. Author `schemas/proto/adaptive_api.proto` (`MicroPolicyArtifact`, `MicroPolicyInput`, `MicroPolicyAdjustment`, `Prescription`, `Recommendation`, `AnalyticsWindow`) and run `scripts/gen_proto.sh`.
  2. Implement deterministic Macro/Micro engine & `Clip_B(s)` hard bounds in `lift_core`, plus Emscripten WASM Protobuf bridge (`≤ 150 KB` gzipped).
  3. Write `≥ 10,000`-case randomized safety property tests and cross-target `scripts/test_wasm_parity.sh` verifying native ↔ WASM bit-parity and `< 15 ms` CI latency.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/build.sh wasm && scripts/test_wasm_parity.sh`.
- **Depends on:** `2.3.2`.
- **Handoff note:** Write `tmp/handoff/3.1.1.md` with WASM output artifact path, gzipped byte size, and JS loader signature.

### Task `3.1.2`
- **Goal:** Implement the `adaptive_engine` C++23 system (deterministic Macro Policy, HITL Recommendation generator, `MicroPolicyArtifact` compiler) and wire it into `session_sync`, `transport`, and `app_api.cpp`.
- **Context:** Triggered via bus events (`SessionSynced`, `ScheduleAdjustmentPersisted`); emits `PrescriptionsGenerated`, `MicroPolicyCompiled` (`≤ 50 KB`), `MuscleGroupBalanceUpdated`, `MuscleGroupGuardrailTriggered`, and advisory `RecommendationProposed` (never auto-mutating `Program`).
- **Inputs:** `3.1.1`, `2.1.3`.
- **Outputs:** `src/systems/adaptive_engine/*`, `src/systems/transport/routes_adaptive.cpp`, updated `src/app/app_api.cpp` & `src/systems/session_sync/session_sync_system.cpp`, `tests/cpp/adaptive_engine_system_test.cpp`.
- **Files touched:** `CMakeLists.txt`, `src/app/app_api.cpp`, `src/systems/adaptive_engine/adaptive_engine_system.hpp`, `src/systems/adaptive_engine/adaptive_engine_system.cpp`, `src/systems/session_sync/session_sync_system.cpp`, `src/systems/transport/transport_system.cpp`, `src/systems/transport/routes_adaptive.cpp`, `tests/cpp/adaptive_engine_system_test.cpp`.
- **Steps:**
  1. Implement `adaptive_engine` standalone against in-process bus (Macro prescriptions, deterministic stagnation/joint-pain/under-trained HITL recommendations, `ResolveRecommendation`, `< 50 KB` `MicroPolicyArtifact` compiler).
  2. Wire into `app_api.cpp`, include compiled artifact in `session_sync` hydration, and expose `/api/v1/analytics/*` and `/api/v1/recommendations/*` routes.
  3. Write standalone Catch2 + integration tests verifying artifact size cap (`≤ 50 KB`), HITL Accept/Reject/Defer flow, and Benchmark cycle progression.
- **Tests:** `scripts/test.sh debug && scripts/test.sh integration && scripts/test.sh asan && scripts/test.sh tsan`.
- **Depends on:** `3.1.1`.
- **Handoff note:** Write `tmp/handoff/3.1.2.md` with analytics/recommendation HTTP routes and artifact version format.

---

## Stage 3.2 — Offline WASM Micro-Policy UI & Desktop Analytics / HITL

- **Stage ID:** `3.2`
- **Design:** the Analytics page follows `docs/ui-blueprints/lift_lab_ui_guidelines.md` on all three layouts *(lead, `2026-12-30`)*; its navigation entries exist since Stage `2.U`.
- **Goal:** Run the compiled WASM Micro-Policy live in `/workout/today` and deliver Desktop `/analytics` (`uPlot` + Tailwind widgets) and `/recommendations` (HITL approval queue).
- **Delivers:** Live offline Set $N \to N+1$ adjustments with off-policy trace logging, Desktop analytics & Benchmark views, HITL approval UI, and `tests/stage_3_2_user_test.md`.
- **Depends on:** `3.1`.
- **Stage context:**
  - Active D22 display classes (`testing_spec.md` §3.4.1): **Class 2** `Primary`; **Classes 1** (cap `2560px`), **3a, 3b, 5** `Supported` for `/analytics` & `/recommendations` (Class `4` parity joins in Stage `5.2`); all six classes for `/workout/today`. Visual reference: `docs/ui-blueprints/{analytics,recommendations}/` locked via `/ui-design-blueprint` ahead of `3.2.2`. Components adapt via `@container` + design tokens with zero layout thrash during continuous window resizes.
  - Hybrid charts rule: **`uPlot`** for multi-series time-series analytics (e1RM, weekly effective sets, `avg_rep_time` drift, shaded mesocycle phase bands, synced crosshairs) reading Tailwind CSS tokens cleanly; **Custom HTML/SVG + Tailwind** for muscle-group frequency/volume balance meters, phase strips, and inline sparklines.
  - Every offline Micro-Policy prediction stores `{ policy_version, state_features, prescribed_target }` onto `PerformedSet` for Phase 4 off-policy evaluation.
- **Stage gate (Phase 3 Gate):**
  - Gate 1: `scripts/lint_ui.sh && scripts/build_ui.sh` clean (bundle + WASM within caps).
  - Gate 2: Vitest L1/L2 tests for WASM bridge, analytics wrapper, HITL queue, and container-extreme layout checks pass.
  - Gate 3: Playwright L3 offline WASM set-to-set adjustment + Desktop analytics/HITL tests + Light/Dark **D22 Viewport Min/Max & Transition Matrix** checks across `/analytics`, `/recommendations`, and `/workout/today` pass.
  - Gate 4: Token-Check Pause → **Gate 4A** (sub-agent runs `tests/stage_3_2_user_test.md` incl. Phase 3 regression, Core Gym-Floor Smoke, D22 min/max visual-reference spot-checks, and continuous resize sweep) → **Gate 4B** (lead sign-off incl. multi-display fidelity & Phase 3 library lifecycle review; approves Stage `3.2` & `phase/3` tag).

### Task `3.2.1`
- **Goal:** Integrate Emscripten WASM `lift_core` into Phone PWA `/workout/today` for live `< 5 ms` Set $N \to N+1$ & intra-set target adjustments with off-policy trace persistence.
- **Context:** Runs in parallel with `3.2.2`. Must execute 100% offline using the hydrated `MicroPolicyArtifact` in Dexie.
- **Inputs:** `3.1.2`, `2.3.1`.
- **Outputs:** `ui/src/wasm/microPolicy.ts`, updated `ui/src/stores/workoutStore.ts` & `ui/src/components/workout/InlineSetRow.tsx`, `ui/tests/wasm_micro_policy.test.ts`.
- **Files touched:** `ui/src/wasm/microPolicy.ts`, `ui/src/stores/workoutStore.ts`, `ui/src/components/workout/InlineSetRow.tsx`, `ui/tests/wasm_micro_policy.test.ts`.
- **Steps:**
  1. Load WASM module in `microPolicy.ts` (cached by custom Service Worker for Airplane Mode) and expose typed `evaluateNextSetTarget()`.
  2. Trigger live recalculation after each logged set/cluster (updating Set $N+1$ target weight/reps/rest or drop-weight target) and record `prescribed_target_snapshot` on `PerformedSet`.
  3. Write Vitest tests asserting offline execution, `< 15 ms` CI latency, and graceful fallback if artifact is missing.
- **Tests:** `scripts/lint_ui.sh && scripts/test_ui.sh unit`.
- **Depends on:** `3.1.2`.
- **Handoff note:** Write `tmp/handoff/3.2.1.md` documenting Service Worker WASM asset caching entry.

### Task `3.2.2`
- **Goal:** Build Desktop `/analytics` (`uPlot` multi-series charts + Tailwind balance widgets) and `/recommendations` (HITL approval queue), Playwright L3 tests, and `tests/stage_3_2_user_test.md`.
- **Context:** Runs in parallel with `3.2.1`. HITL approvals use pessimistic updates (`ResolveRecommendation` → `ApplyApprovedRecommendation`).
- **Inputs:** `3.1.2`, `1.3.1`.
- **Outputs:** `ui/src/routes/analytics.tsx`, `ui/src/routes/recommendations.tsx`, `ui/src/components/charts/UPlotTimeSeries.tsx`, `ui/src/components/analytics/*`, `ui/tests/e2e/phase3_progression_analytics.spec.ts`, `tests/stage_3_2_user_test.md`.
- **Files touched:** `ui/src/routes/analytics.tsx`, `ui/src/routes/recommendations.tsx`, `ui/src/components/charts/UPlotTimeSeries.tsx`, `ui/src/components/analytics/BenchmarkDeltaCard.tsx`, `ui/src/components/analytics/RecommendationQueue.tsx`, `ui/tests/analytics_hitl.test.tsx`, `ui/tests/e2e/phase3_progression_analytics.spec.ts`, `tests/stage_3_2_user_test.md`.
- **Steps:**
  1. Build themed `UPlotTimeSeries.tsx` (syncing Tailwind Light/Dark CSS tokens, shaded mesocycle phase bands, synchronized crosshairs across e1RM, volume, and `avg_rep_time`).
  2. Build `BenchmarkDeltaCard` and `RecommendationQueue` (`Accept | Reject | Defer` with evidence summary and inline error/retry).
  3. Write Vitest L2 tests (incl. tight/wide `@container` extremes), Playwright L3 tests (covering Core Gym-Floor Smoke + live WASM adjustment + HITL Accept/Reject + Light/Dark **D22 Viewport Min/Max & Transition Matrix** across `/analytics` & `/recommendations` with zero overflow or lost state), and `tests/stage_3_2_user_test.md` (incl. D22 min/max spot-checks against `docs/ui-blueprints/` & continuous resize checks).
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit` (and `scripts/test_ui.sh e2e` at Gate 3).
- **Depends on:** `3.1.2`.
- **Handoff note:** Write `tmp/handoff/3.2.2.md` listing analytics fixture scripts and Phase 3 Gate-4 steps.

---

# Phase 4 — Adaptive Bounded Residual RL, Benchmark Anchoring & Load-Weighted Balance

**Phase Goal:** Layer sample-efficient Hierarchical Bayesian / Contextual Bandit residual learning over the deterministic baseline, enforce post-deload Benchmark reward anchoring (`75%` anchor / `25%` bounded shaping), add intensity/fatigue-weighted muscle-group load tracking, and validate via synthetic lifter simulation & shadow-mode gating before live activation.

## Stage 4.1 — Residual Trainers, Benchmark Attribution & Load-Weighted Muscle Balance

- **Stage ID:** `4.1`
- **Goal:** Implement bounded residual learning ($\pi_{\text{det}} + \alpha(n, \sigma^2)\Delta\pi_{\text{learned}}$), swap-continuity uncertainty widening, load-weighted `MuscleGroupBalanceState`, and the Synthetic Lifter Simulation Harness.
- **Delivers:** Residual Macro/Micro inference & training in `lift_core` / `adaptive_engine`, Benchmark reward attribution, load-weighted muscle balance, `≥ 100`-cycle simulator + Doubly Robust shadow-mode gate.
- **Depends on:** `3.2` (Phase 3 closed).
- **Stage context:**
  - Pin header-only `Eigen` in `deps.json` for Bayesian linear / bandit updates; keep `lift_core` WASM binary `≤ 150 KB` gzipped and `MicroPolicyArtifact ≤ 50 KB`.
  - Reward anchor: `0.75 * R_benchmark` (matched-setup post-deload e1RM delta minus rep-time inflation penalty) + `0.25 * mean(R_step)` clipped to `[-1, +1]`.
  - Swapping Exercise A → B preserves 100% of `MuscleGroupBalanceState` & systemic fatigue while widening exercise-specific $\sigma^2$; swapping a `Benchmark` tags the mesocycle `benchmark_discontinuous`.
  - Shadow-mode gate blocks promotion of any learned weights that underperform deterministic baseline on Doubly Robust off-policy evaluation or violate any safety bound.
- **Stage gate:**
  - Gate 1: `scripts/build.sh debug`, `scripts/build.sh wasm`, `scripts/lint_cpp.sh` clean.
  - Gate 2: Residual unit tests + `≥ 10,000`-case safety property tests pass.
  - Gate 3: `scripts/test_wasm_parity.sh` (with non-zero residual weights), `≥ 100`-cycle Synthetic Lifter Simulation Harness (explicit `≤ 30 s` debug / `≤ 90 s` sanitizer timeout), `asan`, `tsan`, Clang cross-check pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_4_1_user_test.md`) → **Gate 4B** (lead verifies residual policy metrics, Benchmark anchoring, and shadow-mode gate before Stage `4.2`).

### Task `4.1.1`
- **Goal:** Implement Hierarchical Bayesian / Contextual Bandit residual inference, $\alpha(n, \sigma^2)$ uncertainty gate, and load-weighted muscle-group balance in `lift_core` + `adaptive_engine` (native & WASM).
- **Context:** Pin `Eigen` in `deps.json` (dedicated manifest commit if split, or explicit pin update). Preserve strict `≤ 50 KB` `MicroPolicyArtifact` and `≤ 150 KB` WASM caps.
- **Inputs:** `3.1.1`, `3.1.2`.
- **Outputs:** `deps.json`, `src/core/lift_core/include/lift_core/policy_residual.hpp`, `src/core/lift_core/src/policy_residual.cpp`, updated `src/core/lift_core/src/balance.cpp` & `src/core/lift_core/src/wasm_bindings.cpp`, `tests/cpp/residual_policy_test.cpp`.
- **Files touched:** `deps.json`, `src/core/lift_core/CMakeLists.txt`, `src/core/lift_core/include/lift_core/policy_residual.hpp`, `src/core/lift_core/src/policy_residual.cpp`, `src/core/lift_core/src/balance.cpp`, `src/core/lift_core/src/wasm_bindings.cpp`, `tests/cpp/residual_policy_test.cpp`.
- **Steps:**
  1. Implement hierarchical prior pooling (`Global → Movement/Muscle → Exercise`), $\alpha(n, \sigma^2)$ gating (`0` at $n=0$), and `Clip_B(s)` clamping over combined deterministic + residual outputs.
  2. Add intensity/RIR/fatigue-weighted `rolling_7d_effective_load` computation to `balance.cpp`.
  3. Update WASM bindings, `scripts/test_wasm_parity.sh` fixtures with active residual weights, and `≥ 10,000`-case safety property tests.
- **Tests:** `scripts/build.sh debug && scripts/test.sh debug && scripts/build.sh wasm && scripts/test_wasm_parity.sh`.
- **Depends on:** `3.2.2`.
- **Handoff note:** Write `tmp/handoff/4.1.1.md` with serialized residual weight size and updated WASM gzipped size.

### Task `4.1.2`
- **Goal:** Implement Benchmark-anchored reward attribution, swap-continuity state transfer, Doubly Robust shadow-mode promotion gate, and the Synthetic Lifter Simulation Harness.
- **Context:** Simulator tests novice/intermediate lifters, skipped days, mid-cycle swaps, fatigue spikes, and reward-hacking perturbations across `≥ 100` mesocycles.
- **Inputs:** `4.1.1`, `3.1.2`.
- **Outputs:** `src/systems/adaptive_engine/reward_trainer.hpp`, `src/systems/adaptive_engine/reward_trainer.cpp`, `tests/cpp/synthetic_lifter_sim_test.cpp`.
- **Files touched:** `src/systems/adaptive_engine/adaptive_engine_system.cpp`, `src/systems/adaptive_engine/reward_trainer.hpp`, `src/systems/adaptive_engine/reward_trainer.cpp`, `tests/cpp/synthetic_lifter_sim_test.cpp`.
- **Steps:**
  1. Implement `75%` post-deload Benchmark + `25%` bounded step shaping reward calculator, eligibility-trace attribution, swap-continuity uncertainty widening, and `benchmark_discontinuous` guard.
  2. Implement Doubly Robust off-policy evaluator & shadow-mode promotion gate.
  3. Build deterministic `≥ 100`-cycle Synthetic Lifter Simulation Harness proving reward-hacking policies lose to true Benchmark progress and zero safety bounds ever fail.
- **Tests:** `scripts/test.sh debug && scripts/test.sh asan && scripts/test.sh tsan` (explicit documented timeout `≤ 30 s` debug / `≤ 90 s` sanitizer).
- **Depends on:** `4.1.1`.
- **Handoff note:** Write `tmp/handoff/4.1.2.md` with simulation pass metrics and shadow-mode API fields.

---

## Stage 4.2 — Shadow-Mode Inspection & Adaptive Controls UI

- **Stage ID:** `4.2`
- **Goal:** Surface residual confidence ($\alpha$), shadow-mode vs. deterministic comparisons, load-weighted muscle-group balance, and the `residual_blending_enabled` control in Desktop Analytics.
- **Delivers:** Updated `/analytics` adaptive transparency widgets and `tests/stage_4_2_user_test.md`.
- **Depends on:** `4.1`.
- **Stage context:** Active D22 display classes (`testing_spec.md` §3.4.1): **Class 2** `Primary`; **Classes 1** (cap `2560px`), **3a, 3b, 5** `Supported` (Class `4` joins in Stage `5.2`); visual reference under `docs/ui-blueprints/analytics/`. Users can always inspect deterministic vs. residual deltas and disable residual blending (`residual_blending_enabled = false`) via whitelisted Tier-3 user config without losing deterministic progression; `AdaptiveStatusPanel` adapts via `@container` + design tokens.
- **Stage gate (Phase 4 Gate):**
  - Gate 1–3: Full Fast + Deep gates incl. simulation harness, WASM parity, container-extreme L2 checks, D22 Viewport Min/Max & Transition Matrix on `/analytics`, and perf budgets.
  - Gate 4: Token-Check Pause → **Gate 4A** (sub-agent runs `tests/stage_4_2_user_test.md` incl. Phase 4 regression, Core Gym-Floor Smoke, D22 min/max spot-checks, and continuous resize sweep) → **Gate 4B** (lead sign-off incl. Phase 4 library lifecycle review; approves Stage `4.2` & `phase/4` tag).

### Task `4.2.1`
- **Goal:** Add residual confidence/shadow-mode transparency panels, load-weighted muscle-group balance cards, and `residual_blending_enabled` config toggle to Desktop UI + `tests/stage_4_2_user_test.md`.
- **Context:** Reuse `UPlotTimeSeries` and custom Tailwind meters; verify all 4 UX states and Light/Dark visuals.
- **Inputs:** `4.1.2`, `3.2.2`.
- **Outputs:** `ui/src/components/analytics/AdaptiveStatusPanel.tsx`, updated `ui/src/routes/analytics.tsx` & `ui/src/components/programs/MuscleBalanceStrip.tsx`, `ui/tests/e2e/phase4_adaptive.spec.ts`, `tests/stage_4_2_user_test.md`.
- **Files touched:** `ui/src/components/analytics/AdaptiveStatusPanel.tsx`, `ui/src/routes/analytics.tsx`, `ui/src/components/programs/MuscleBalanceStrip.tsx`, `ui/tests/adaptive_panel.test.tsx`, `ui/tests/e2e/phase4_adaptive.spec.ts`, `tests/stage_4_2_user_test.md`.
- **Steps:**
  1. Build `AdaptiveStatusPanel` displaying per-exercise $\alpha(n, \sigma^2)$, shadow-mode evaluation status, Benchmark cycle score, and `residual_blending_enabled` toggle.
  2. Extend `MuscleBalanceStrip` to display optional load-weighted fatigue bars alongside frequency and effective sets.
  3. Add Vitest L2 (incl. tight/wide `@container` extremes), Playwright L3 (incl. D22 min/max & cross-class resize transitions on `/analytics`), and `tests/stage_4_2_user_test.md` (carrying forward Core Gym-Floor Smoke & D22 visual-reference spot-checks).
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit && scripts/test_ui.sh e2e`.
- **Depends on:** `4.1.2`.
- **Handoff note:** Write `tmp/handoff/4.2.1.md` with Phase 4 Gate-4 results template.

---

# Phase 5 — Live Low-Bandwidth Gym Sync, Mobile Authoring Parity & Hardening

**Phase Goal:** Evolve the offline-first queue into live low-bandwidth gym sync (`< 10 KB` per full session over Tailscale/WireGuard WebSockets), bring Desktop authoring and analytics to mobile-friendly phone views for phone-only users, and harden auth, backups, and multi-user readiness.

## Stage 5.1 — Live Low-Bandwidth WebSocket Sync & Server Hardening

- **Stage ID:** `5.1`
- **Goal:** Enable per-set live Protobuf WebSocket delta sync (`≤ 1 KB`/set, `< 10 KB`/20-set session), Tailscale/WAN reverse-proxy configs, token/session auth mode, automated backups/export, and fuzzing/hardening checks.
- **Delivers:** Live WS sync in `transport`/`session_sync`/UI, `deploy/Caddyfile.tailscale`, `token_session` auth mode, backup/export CLI/endpoint, multi-user migration verification test.
- **Depends on:** `4.2` (Phase 4 closed).
- **Stage context:**
  - Live sync is strictly an **extension** of the offline append-only queue: every set still commits locally to Dexie first (`< 16 ms`) and flushes over WebSocket when online, falling back seamlessly to offline mode if gym signal drops mid-set.
  - Network transfer ceiling for a 20-set live session: `< 10 KB` target (`≤ 25 KB` CI ceiling).
  - Auth tokens in `token_session` mode use HTTP-only session cookies + short-lived in-memory tokens (never `localStorage`).
- **Stage gate:**
  - Gate 1–2: Unit & contract tests for WS reconnect/re-snapshot, live delta size (`≤ 1 KB`), auth middleware, and backup/export pass.
  - Gate 3: Playwright live-sync transfer budget (`≤ 25 KB`/20-set session) + disconnect/reconnect mid-workout test + `asan`/`tsan` + Protobuf parser fuzzing smoke pass.
  - Gate 4: Token-Check Pause (report Gates 1–3) → **Gate 4A** (sub-agent runs `tests/stage_5_1_user_test.md`) → **Gate 4B** (lead verifies live WebSocket delta sync, Tailscale config, auth mode, and backups before Stage `5.2`).

### Task `5.1.1`
- **Goal:** Implement live WebSocket Protobuf set-delta sync, `token_session` auth middleware, automated SQLite backup/export, Tailscale Caddy config, and multi-user isolation/hardening tests.
- **Context:** Verify live Desktop analytics update on incoming phone set deltas and seamless offline fallback on socket drop.
- **Inputs:** `4.2.1`, `2.1.3`.
- **Outputs:** `src/systems/transport/ws_sync_handler.cpp`, `src/systems/transport/auth_middleware.cpp`, `ui/src/sync/liveWsClient.ts`, `deploy/Caddyfile.tailscale`, `tests/cpp/hardening_and_backup_test.cpp`, `ui/tests/e2e/phase5_live_sync.spec.ts`.
- **Files touched:** `src/systems/transport/ws_sync_handler.cpp`, `src/systems/transport/auth_middleware.cpp`, `src/systems/transport/transport_system.cpp`, `src/systems/session_sync/session_sync_system.cpp`, `src/systems/persistence/persistence_system.cpp`, `ui/src/sync/liveWsClient.ts`, `ui/src/sync/syncEngine.ts`, `deploy/Caddyfile.tailscale`, `tests/cpp/hardening_and_backup_test.cpp`, `ui/tests/e2e/phase5_live_sync.spec.ts`.
- **Steps:**
  1. Implement `IngestLiveSetDelta` & WebSocket event broadcast (`LiveSetDeltaAccepted`) plus `liveWsClient.ts` with automatic disconnect→stale-indicator→reconnect→re-snapshot lifecycle.
  2. Implement `token_session` auth middleware (HTTP-only cookie + in-memory token), automated SQLite online backup + JSON/CSV export, and `deploy/Caddyfile.tailscale`.
  3. Add Catch2 multi-user isolation, backup/restore, and Protobuf malformed-input hardening tests + Playwright 20-set live transfer-byte budget test (`≤ 25 KB`).
- **Tests:** `scripts/test.sh debug && scripts/test.sh integration && scripts/test.sh asan && scripts/test.sh tsan && scripts/test_ui.sh e2e`.
- **Depends on:** `4.2.1`.
- **Handoff note:** Write `tmp/handoff/5.1.1.md` recording measured 20-set live transfer bytes and Tailscale setup steps.

---

## Stage 5.2 — Mobile Authoring & Analytics Parity

- **Stage ID:** `5.2`
- **Goal:** Deliver phone-friendly authoring and analytics views (`/programs`, `/registry`, `/analytics`, `/recommendations`) for phone-only users while preserving Desktop as the power authoring surface.
- **Delivers:** Mobile-responsive wizards, bottom sheets, and summary cards sharing 100% of existing TS stores/actions; full D22 Viewport Min/Max & Transition Matrix Playwright suite across all routes in Light/Dark; `tests/stage_5_2_user_test.md`.
- **Depends on:** `5.1`.
- **Stage context:** Active D22 display classes (`testing_spec.md` §3.4.1): **ALL six classes (`1, 2, 3a, 3b, 4, 5`)** enforced across **every route** (`/programs`, `/registry`, `/analytics`, `/recommendations`, `/workout/today`, `/sync`); visual references locked under `docs/ui-blueprints/<screen-slug>/` via `/ui-design-blueprint` ahead of `5.2.1`. Zero duplicated domain logic or duplicate API calls—`shell/` owns orientation-aware cross-class transitions (desktop sidebars/panels ↔ overlay drawers ↔ `85dvh` bottom sheets/step wizards) while `views/` & `ui-kit/` adapt via `@container` + design tokens with viewport-safe Tier-2 preference clamping, `100dvh`, `env(safe-area-inset-*)`, `overscroll-behavior: contain`, `≥ 44×44 px` tap targets, `≥ 16 px` inputs, zero hover-only actions, and zero horizontal overflow across `360px`–`2560px` (reflow to `320px`).
- **Stage gate (Phase 5 Final Gate):**
  - Gate 1–3: Full Fast + Deep CI green across the complete **D22 Viewport Min/Max & Transition Matrix** (`Classes 1, 2, 3a, 3b, 4, 5` + dynamic cross-class resize & orientation-flip sweeps preserving unsaved wizard/form drafts, open sheets, and focus) on every route, Light + Dark, offline + live sync, latency/storage/data budgets.
  - Gate 4: Token-Check Pause → **Gate 4A** (sub-agent runs `tests/stage_5_2_user_test.md` incl. Phase 5 regression, Core Gym-Floor Smoke, per-screen D22 min/max spot-checks against `docs/ui-blueprints/`, and live continuous resize/orientation sweeps) → **Gate 4B** (lead final sign-off incl. multi-display visual fidelity, dynamic transition feel, and Phase 5 library lifecycle review; approves Stage `5.2`, `phase/5` + `v1.0.0` release tag).

### Task `5.2.1`
- **Goal:** Build mobile-friendly authoring wizards, bottom sheets, and analytics/HITL cards for phone-only users + full Playwright D22 multi-display parity suite and `tests/stage_5_2_user_test.md`.
- **Context:** `shell/` owns orientation-aware D22 macro transitions (`1, 2, 3a, 3b, 4, 5`) while `views/` & `ui-kit/` adapt via `@container` (no raw `< 768 px` width-only checks inside components); desktop layouts remain unchanged at Classes `1–2` while Class `4` renders guided step wizards and `85dvh` bottom sheets wired to the same stores with state preservation across class crossings.
- **Inputs:** `5.1.1`, `1.3.2`, `1.3.3`, `3.2.2`, `4.2.1`.
- **Outputs:** `ui/src/components/mobile/*`, responsive updates to `ui/src/routes/{programs,registry,analytics,recommendations}.tsx`, `ui/tests/e2e/phase5_mobile_parity.spec.ts`, `tests/stage_5_2_user_test.md`.
- **Files touched:** `ui/src/components/mobile/MobileProgramWizard.tsx`, `ui/src/components/mobile/MobileRegistrySheet.tsx`, `ui/src/components/mobile/MobileAnalyticsDeck.tsx`, `ui/src/routes/programs.tsx`, `ui/src/routes/programs.$programId.tsx`, `ui/src/routes/registry.tsx`, `ui/src/routes/analytics.tsx`, `ui/src/routes/recommendations.tsx`, `ui/tests/e2e/phase5_mobile_parity.spec.ts`, `tests/stage_5_2_user_test.md`.
- **Steps:**
  1. Implement `MobileProgramWizard` (step-by-step Goal → Split → Muscle-filtered exercises → Setup Profile drawer → Benchmark), `MobileRegistrySheet`, and `MobileAnalyticsDeck` (touch-scrubbable `uPlot` cards with single-pointer/keyboard fallback + HITL tap actions, `≥ 44×44 px` targets, `≥ 16 px` inputs, `overscroll-behavior: contain`).
  2. Wire orientation-aware D22 shell/container adaptation cleanly across route components without duplicating store logic and with viewport-safe Tier-2 pref clamping.
  3. Write Playwright Light/Dark full-journey test + complete **D22 Viewport Min/Max & Transition Matrix** (`testing_spec.md` §3.4.1) across every route (author program on phone → execute offline → live sync → review analytics & approve HITL recommendation on phone + cross-class resize/orientation transitions preserving open wizard/sheet drafts & focus) and `tests/stage_5_2_user_test.md` (incl. per-screen min/max visual-reference spot-checks against `docs/ui-blueprints/` & continuous resize/orientation sweeps).
- **Tests:** `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit && scripts/test_ui.sh e2e`.
- **Depends on:** `5.1.1`.
- **Handoff note:** Write `tmp/handoff/5.2.1.md` confirming full mobile parity and Phase 5 release readiness.
