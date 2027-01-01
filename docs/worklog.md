# Execution Worklog — `lift-lab`

- **Document:** Doc 7 (`docs/worklog.md`)
- **Format:** Append-only execution audit trail. Every completed Task ID, Stage Gate, or Phase Gate appends a new `---`-separated section at the bottom. Earlier entries are never rewritten or deleted.

---

## Bootstrap — Planning Document Set (`2026-12-01`)

- **Scope:** Doc 1 spec-set assembly (`docs/spec_selection.md` + 5 staged specs) through Doc 5 acceptance and Doc 7 initialization.
- **Document Status Snapshot:**
  - Doc 1 (`docs/base_tech_spec.md`, `docs/cpp23_tech_spec.md`, `docs/typescript_tech_spec.md`, `docs/system_architecture_spec.md`, `docs/web_ui_tech_spec.md`): **Staged & Accepted**
  - Doc 2 (`docs/project_understanding.md`): **Accepted** (`2026-11-30`; D4 updated for reusable `ws-workspaces/cpp23-web` + runtime container `2026-12-01`)
  - Doc 3 (`docs/testing_spec.md`): **Accepted** (`2026-12-01`; three-pillar Functionality/Visuals/Performance budgets, Timeout Realism Rule, Two-Stage Gate-4A/4B handshake)
  - Doc 4 (`docs/git_workflow.md`): **Accepted** (`2026-12-01`; `main` + `dev` model, version-control sub-agent, lead-only repo creation)
  - Doc 5 (`docs/project_plan.md`): **Accepted** (`2026-12-01`; 6 phases, 14 stages, 29 tasks starting with `0.1.0` reusable Docker workspace container)
  - Doc 6 (`docs/agent_workflow.md`): **Draft** *(awaiting lead confirm-mode acceptance)*
  - Doc 7 (`docs/worklog.md`): **Initialized** (`2026-12-01`)
- **Next Action:** Lead acceptance of Doc 6 (`docs/agent_workflow.md`), lead creation of GitHub repos (`ws-workspaces/cpp23-web` and `<account>/lift-lab`), then begin **Phase 0 / Stage `0.1` / Task `0.1.0`**.

---

## Planning Closure & Services Register (`2026-12-01`)

- **Doc 6 (`docs/agent_workflow.md`):** **Accepted** (`2026-12-01`). All numbered planning documents (Docs 1–7) are now complete and accepted.
- **Services & Resources Register (`docs/services.md`):** Seeded and statically reserved in `portmap` (`20643` `lift-lab-https`, `20600` `lift-lab-api`, `20610` `lift-lab-dev-ui` claimed with `--persistent --no-prompt`, `persistent=true, state=reserved`; Docker internal `8080` unpublished behind Caddy; `scripts/portmap.sh` claim/release/revert-to-reserved + `$PORTMAP_HOME` test isolation wired into `docs/project_understanding.md`, `docs/testing_spec.md`, and `docs/project_plan.md`).
- **Ready for Phase 0 Execution:** Awaiting lead creation of GitHub repositories (`ws-workspaces/cpp23-web` and `<account>/lift-lab`) and go-ahead to dispatch **Task `0.1.0`** (reusable `ws-workspaces/cpp23-web` Docker workspace container).


---

## Task `0.1.0` — Containerized Dev/Build Workspace (`ws-workspaces/cpp23-web`) (`2026-12-01`)

- **Scope:** Author, build, and smoke-verify `$WS_ROOT/ws-workspaces/cpp23-web/` (`Dockerfile`, `run.sh`, `.gitignore`, `README.md`) and local image `ws-workspaces-cpp23-web:latest`.
- **Key Decisions & Pinned Versions:**
  - Base `ubuntu:26.04` (Ubuntu 26.04.1 LTS) with `g++` `15.2.0`, `clang++`/`clang-format`/`clang-tidy` `21.1.8` (`libclang-rt-21-dev`), `ninja` `1.13.2`, `libboost-dev` `1.90.0`, `libsqlite3-dev`/`sqlite3` `3.46.1`, `protoc`/`libprotobuf-dev` `3.21.12`, `nlohmann-json3-dev` `3.11.3`, `catch2` `3.7.1`, `libeigen3-dev` `3.4.0`.
  - Pinned upstream `cmake` `4.5.1` (eliminates CMake 4.2.3 Emscripten warning), `node` `v24.23.0` (LTS), `pnpm` `12.25.1`, `buf` `1.75.0`, `emsdk` `7.0.1` (pre-warmed world-writable `EM_CACHE`, toolchain file `/opt/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake`), and Playwright `1.65.1` deps + Chromium (`159.0.8154.6`) and Firefox (`159.0`) under `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`.
  - `run.sh` mirrors `stm32/run.sh` with host UID:GID, `/work` + `/ws` mounts, writable `/tmp` caches, `WS_DOCKER_ARGS` passthrough, `--init --shm-size=1g`, and `--security-opt seccomp=unconfined` (required for TSan ASLR disable, gdb/LSan, and Chromium).
- **Verification:** `docker build` + non-root (`1000:1000`) `run.sh` smoke checks passed with zero warnings across GCC 15.2 / Clang 21.1 (plain, ASan+UBSan, TSan), Emscripten C++23 WASM + CMake/Ninja (default pre-warmed cache & `EM_CACHE=/tmp/emcache`), Protobuf/`buf`, Node/pnpm, and Playwright Chromium/Firefox.
- **Handoff:** `tmp/handoff/0.1.0.md`


---

## Task `0.1.1` — Root C++23/CMake Scaffold, `deps.json` & Canonical C++ Scripts (`2026-12-01`)

- **Scope:** Created `.gitignore`, root C++23/CMake scaffold (`CMakeLists.txt`, `CMakePresets.json`, `cmake/warnings.cmake`), dependency manifest/schema (`deps.json`, `schemas/deps.schema.json`), C++23/Catch2 smoke test (`tests/cpp/smoke_test.cpp`), host `portmap.sh` wrapper, container trampoline (`scripts/_in_workspace.sh`), and canonical C++ wrappers (`scripts/build.sh`, `scripts/test.sh`, `scripts/lint_cpp.sh`).
- **Key Decisions:**
  - Exposed 6 Ninja presets (`debug`, `release`, `asan`, `tsan`, `clang-debug`, `wasm` using `/opt/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake`) outputting to `build/<preset>`, with C++23 plain headers (`CMAKE_CXX_SCAN_FOR_MODULES OFF`), `-Wall -Wextra -Werror` isolated via `lift_lab::warnings` / `lift_lab_enable_warnings()`, and `5 s` default CTest timeout.
  - `CMakeLists.txt` parses `deps.json` natively via `string(JSON ...)` for `$WS_ROOT/ws-libs` search paths and Catch2 v3 (`3.7.1` / min `3.7.0`) version pin; builds `lift_lab_smoke` static library across all presets (including `wasm`) and `lift_lab_smoke_test` (`Catch2::Catch2WithMain`) on host presets only.
  - `scripts/_in_workspace.sh` delegates host invocations into `${WS_ROOT:-$HOME/ws}/ws-workspaces/cpp23-web/run.sh` with lossless argument quoting and CWD normalization; `scripts/portmap.sh` installed via `~/.ops-toolkit/portmap/install.sh --into-project`; `scripts/lint_cpp.sh` enforces inline Google `clang-format` and `clang-tidy --warnings-as-errors='*'` against `build/clang-debug/compile_commands.json`.
- **Verification:** Clean builds and `1/1` CTest passes across `debug`, `release`, `asan`, `tsan`, and `clang-debug`; clean Emscripten `wasm` build; `scripts/lint_cpp.sh` pass; `scripts/portmap.sh --version` and isolated `PORTMAP_HOME` `list` pass; zero host absolute paths audited.
- **Handoff:** `tmp/handoff/0.1.1.md`


---

## Task `0.1.3` — UI TypeScript/React/Vite/Tailwind/Biome/Vitest/Playwright Scaffold & UI Scripts (`2026-12-01`)

- **Scope:** Scaffolded `ui/` (`package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `vite.config.ts`, `biome.json`, `vitest.config.ts`, `playwright.config.ts`, `index.html`, `src/main.tsx`, `src/styles/tokens.css`, `tests/smoke.test.ts`) and canonical UI/WASM scripts (`scripts/build_ui.sh`, `scripts/test_ui.sh`, `scripts/lint_ui.sh`, `scripts/dev_ui.sh`, `scripts/test_wasm_parity.sh`).
- **Key Decisions & Pinned Versions:**
  - Exact-pinned `react`/`react-dom` `19.3.1`, `typescript` `5.9.3`, `vite` `8.4.0`, `@vitejs/plugin-react` `6.3.0`, `tailwindcss`/`@tailwindcss/vite` `4.3.5`, `@tanstack/react-router` `1.170.46`, `zustand` `5.1.0`, `dexie` `4.4.7`, `uplot` `1.6.32`, `@biomejs/biome` `2.6.9`, `vitest` `5.1.2`, `@playwright/test` `1.65.1` (reusing `/opt/pw-browsers` with zero download), and `@bufbuild/protobuf` + `@bufbuild/protoc-gen-es` `2.17.0` (`ui/node_modules/.bin/protoc-gen-es`).
  - Configured strict ESM TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature`), Vite content-hashed `ui/dist/` with `build.sourcemap: "hidden"` and `/api`, `/ws`, `/config/ui` proxy to `127.0.0.1:20600`, Biome `2.6.9` (`tailwindDirectives: true`, import boundary blocking direct `generated/proto/**` imports from `src/components/**` and `src/routes/**`), Vitest `5000 ms` timeout, and Playwright `60000 ms` timeout (`desktop-chromium` `1440x900` + `mobile-chromium` `390x844`).
  - All UI scripts source `scripts/_in_workspace.sh` and set `pnpm_config_store_dir=/tmp/.pnpm-store`; `scripts/build_ui.sh` enforces `<= 500 KiB` gzipped bundle budget; `scripts/dev_ui.sh` manages host `portmap.sh` claim/release (reverting persistent reservation to `reserved` on exit/SIGTERM) and Docker `-p 127.0.0.1:20610:20610`.
- **Verification:** `./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit && ./scripts/test_wasm_parity.sh` passed cleanly (`ui/dist/` gzipped initial bundle `70,854` B / `69.19 KiB` <= `500 KiB`, `2/2` Vitest smoke tests, hidden sourcemap & Biome boundary rules verified, `protoc-gen-es v2.17.0` verified, `dev_ui.sh` portmap claim/HTTP 200/release verified under isolated `PORTMAP_HOME`).
- **Handoff:** `tmp/handoff/0.1.3.md`


---

## Task `0.1.2` — Offline Protobuf Schema Pipeline & `scripts/gen_proto.sh` (`2026-12-01`)

- **Scope:** Added `ui/src/generated/` to `.gitignore`, configured `buf` v2 (`buf.yaml`, `buf.gen.yaml`), authored `schemas/proto/common.proto` (`package liftlab.v1;`), implemented executable `scripts/gen_proto.sh`, and generated deterministic `docs/api_projection.md`.
- **Key Decisions:**
  - Configured `buf.yaml` (`v2`, module `schemas/proto`, `STANDARD` lint rules excluding `PACKAGE_DIRECTORY_MATCH` for flat `schemas/proto/*.proto`, `FILE` breaking rules) and `buf.gen.yaml` (`v2`, `clean: true`) using 100% offline local plugins: `protoc_builtin: cpp` (`out: generated/cpp`, invoking container `/usr/bin/protoc` `3.21.12`) and `local: ui/node_modules/.bin/protoc-gen-es` (`v2.17.0`, `out: ui/src/generated/proto`, `opt: target=ts`).
  - Defined shared `liftlab.v1` wire primitives (`Uuid`, `TimestampMs`, `WeightUnit`, `ErrorCode`, `ErrorPayload`, `HealthStatus`, `ServiceHealth`) in `schemas/proto/common.proto`.
  - Implemented `scripts/gen_proto.sh` (sourcing `scripts/_in_workspace.sh` with `/tmp/.pnpm-store`) to run `buf lint`, wipe and regenerate C++/TS bindings, deterministically generate `docs/api_projection.md` from `buf build --as-file-descriptor-set --exclude-imports` via Python 3 (zero timestamps/host paths), smoke-compile/link/run generated C++ under `g++ -std=c++23` against `libprotobuf`, and typecheck generated TS via `tsc --noEmit`.
- **Verification:** Passed `WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh` twice with byte-identical SHA-256 hashes across `docs/api_projection.md` (`0873a6eb...`) and all generated C++/TS outputs; verified stale-file cleanup and CWD-independent invocation from `/tmp`; confirmed `./scripts/build.sh debug && ./scripts/test.sh debug && ./scripts/lint_cpp.sh && ./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit` all remain green with zero host absolute paths.
- **Handoff:** `tmp/handoff/0.1.2.md`

---

## Task `0.1.4` — CI Workflows, Runtime Container, Caddy LAN TLS & `README.md`

- **Date:** 2026-12-01
- **Files touched:** `.github/workflows/ci-fast.yml`, `.github/workflows/ci-deep.yml`, `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, `deploy/Caddyfile.local`, `README.md`
- **Summary:** Added Fast and Deep GitHub Actions CI workflows executing strictly inside `ws-workspaces-cpp23-web:latest` (`WS_WORKSPACE=cpp23-web`) via canonical `scripts/` wrappers, created the multi-stage minimal `ubuntu:26.04` runtime container (`173MB`, non-root `liftlab`, `libsqlite3-0` + `libprotobuf32t64`, zero compilers), configured Docker Compose (`lift-lab-net` `172.29.0.0/24`, `lift-lab-server` `172.29.0.11:8080`, `caddy-proxy` `172.29.0.10` -> `0.0.0.0:20643:8443`) and Caddy v2 local-CA LAN HTTPS reverse proxy, and authored `README.md` with Docker workspace prerequisites, `portmap` claim/release workflow, and the verbatim canonical command set.
- **Verification:** Validated all YAML files, `docker compose -f deploy/compose.yaml config`, `caddy validate`/`caddy fmt --diff` on `deploy/Caddyfile.local`, built and verified `lift-lab-runtime:dev` (`173MB`, zero compilers, non-root `liftlab`, clean pre-Stage-0.3 entrypoint exit `78`), verified zero host absolute paths, and passed the full local fast-gate script sequence end-to-end.
- **Handoff:** `tmp/handoff/0.1.4.md`

---

## Stage `0.1` Gate Closure (`2026-12-01`)

- **Tasks Closed:** `0.1.0` (`50adc4b` in `ws-workspaces/cpp23-web`), `0.1.1` (`e8cdd69`), `0.1.3` (`3fff07a`), `0.1.2` (`250d65f`), `0.1.4` (`29ac78c`) on `dev`.
- **Gate 1 — Build & Static Checks:** **PASS**
  - `ws-workspaces-cpp23-web:latest` (`ubuntu:26.04`) built and verified as non-root host UID:GID (`1000:1000`).
  - `./scripts/gen_proto.sh` clean & idempotent (`git status --porcelain` empty on re-run).
  - `./scripts/build.sh debug` & `./scripts/build.sh wasm` passed with `-Wall -Wextra -Werror` and zero warnings.
  - `./scripts/lint_cpp.sh` (`clang-format` + `clang-tidy`) and `./scripts/lint_ui.sh` (`biome check` 10 files + strict `tsc --noEmit`) passed.
  - `./scripts/build_ui.sh` passed (`70,854` B / `69.19 KiB` gzipped `<= 500 KiB` budget; hidden sourcemaps).
- **Gate 2 — Unit & Contract Tests:** **PASS**
  - `./scripts/test.sh debug`: `1/1` Catch2 CTest pass.
  - `./scripts/test_ui.sh unit`: `2/2` Vitest tests pass.
- **Gate 3 — Integration, Parity, Sanitizers & Runtime Container:** **PASS**
  - `./scripts/build.sh asan && ./scripts/test.sh asan`: `1/1` pass.
  - `./scripts/build.sh tsan && ./scripts/test.sh tsan`: `1/1` pass.
  - `./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug` (Clang 21.1.8): `1/1` pass.
  - `./scripts/test_wasm_parity.sh`: placeholder harness pass (`build/wasm` + Node `v24.23.0` + Vitest `5.1.2`).
  - `docker build -f deploy/Dockerfile.runtime -t lift-lab-runtime:gate3 .`: passed (`173 MB`, non-root `liftlab`, zero compilers/Node/Emscripten in runtime).
- **Stage `0.1` Status:** **CLOSED (Gates 1–3 PASS)**. Ready for **Stage `0.2`** (`ws-base-libs` workshop & promotion).

---

## Policy Update — Per-Stage Gate 4 Testing (`2026-12-03`)

- Updated `docs/testing_spec.md`, `docs/agent_workflow.md`, and `docs/project_plan.md` so **every stage** closes all four gates (Gates 1–3 → Token-Check Pause → Gate 4A Testing Sub-Agent → Gate 4B Lead sign-off) using per-stage checklists (`tests/stage_<phase>_<stage>_user_test.md`), preventing issues from compounding across stages within a phase.
- Authored `tests/stage_0_1_user_test.md`. Stage `0.1` has passed Gates 1–3 and is now paused at the **Stage `0.1` Gate 4 Token-Check Pause**, ready for Gate 4A agent testing on lead go-ahead.

---

## Stage `0.1` Gate 4 Closure (`2026-12-03`)

- **Gate 4A (Testing Sub-Agent):** **8/8 PASS, 0 FAIL** on `tests/stage_0_1_user_test.md` (functionality, Desktop `1440×900` & Mobile `390×844` Light/Dark Playwright renders, `69.19 KiB` gzipped `ui/dist/`, `173 MB` runtime container, `0.00 s` C++ & `1 ms` Vitest timings, untouched `~/.portmap/registry.json`).
- **Gate 4B (Lead Verification):** **PASSED** (`2026-12-03`). Checklist self-containment and `docs/user/ssh-port-forwarding.md` (`~/.ssh/config` + `portmap --persistent`) verified and landed (`d3d1bac`, `7e8f3d3`, `eb034ef`, `d234f93`).
- **Stage `0.1` Status:** **FULLY CLOSED (Gates 1–4 PASS)**. Proceeding to **Stage `0.2` — Base Libraries Workshop & Promotion (`ws-base-libs`)**.

---

## Task `0.2.1` — `ws-error-cpp23` Base Library Workshop (`2026-12-03`)

- **Handoff:** `tmp/handoff/0.2.1.md`
- **Deliverables:** Standalone, domain-free C++23 INTERFACE library in `libs/base/ws-error-cpp23/` exporting `<ws/error/error.h>` (`ws::core::error::Error<Code>`, `ws::Error<Code>`, `ws::Result<T, Code>`) and CMake targets `ws-error-cpp23` / `ws::error`.
- **Self-Verify (Gates 1–2):** **PASS** — `10/10` Catch2 tests passed across GCC 15.2 (`debug`, `release`, `asan`, `tsan`) and Clang 21.1 (`clang-debug`) under `-Wall -Wextra -Werror`; Emscripten 7.0.1 (`wasm`) compile-check passed; `clang-format` + `clang-tidy` passed; external `add_subdirectory` consumer check passed.

---

## Task `0.2.2` — `ws-error-typescript` Base Library Workshop (`2026-12-03`)

- **Handoff:** `tmp/handoff/0.2.2.md`
- **Deliverables:** Standalone, zero-dependency strict-ESM TypeScript package in `libs/base/ws-error-typescript/` exporting `WsError<Code>`, `Result<T, E>`, `ok`, `err`, `isOk`, `isErr`, `makeError`, `mapResult`, `andThen`, and `createErrorDisplayMap` (mandatory fallback arm).
- **Self-Verify (Gates 1–2):** **PASS** — `pnpm install --frozen-lockfile`, `biome check` (7 files), strict `tsc --noEmit` (`exactOptionalPropertyTypes`), `tsc` declaration emit + Node 24 ESM import smoke, and `15/15` Vitest tests passed.

---

## Task `0.2.3` — `ws-bus-cpp23` & `ws-config-cpp23` Base Libraries Workshop (`2026-12-03`)

- **Handoffs:** `tmp/handoff/0.2.3_bus.md`, `tmp/handoff/0.2.3_config.md`
- **Deliverables:**
  - `libs/base/ws-bus-cpp23/`: domain-free C++23 typed event bus, single-handler directed commands with correlation IDs, bounded `RingBuffer<T>` (`DropOldest | DropNewest | Reject`), serial per-endpoint inbox drain, handler exception firewall; targets `ws-bus-cpp23` / `ws::bus`.
  - `libs/base/ws-config-cpp23/`: domain-free C++23 three-tier JSON config loader, strict whitelist validator (`UnknownKey`, `NotWhitelisted`, `TypeMismatch`, `ValidationFailed`), field-level hot-reload `ConfigDiff` (`hot_updates` vs `restart_required`); targets `ws-config-cpp23` / `ws::config`.
- **Self-Verify (Gates 1–2):** **PASS** — `ws-bus-cpp23` (`16/16` Catch2) and `ws-config-cpp23` (`16/16` Catch2) passed with 0 warnings/leaks/races across GCC 15.2 (`debug`, `release`, `asan`, `tsan`) and Clang 21.1 (`clang-debug`), `clang-format`, `clang-tidy`, and external `add_subdirectory` consumer checks.
- **Next Action:** Task `0.2.4` — promote all 4 workshop libs to `ws-base-libs` (`v0.1.0`), pin in `deps.json`, sync into `$WS_ROOT/ws-libs/`, remove workshop copies, and close Stage `0.2` Gates 1–4.


---

## Task `0.2.4` — Pin & Consume Promoted `ws-base-libs` (`v0.1.0`), Retire `libs/base/` & Gate-4 Checklist (`2026-12-03`)

- **Handoff:** `tmp/handoff/0.2.4.md`
- **Deliverables:**
  - Updated `schemas/deps.schema.json` (`schema_version: 2`) and `deps.json` (`third_party` layout compatible with `$WS_ROOT/ws-tools/sync.sh`) pinning all four `v0.1.0` `ws-base-libs` repos (`ws-error-cpp23` `9ea5e042...`, `ws-error-typescript` `6125847d...`, `ws-bus-cpp23` `73e7a6f4...`, `ws-config-cpp23` `4f1aa85f...`) plus `Catch2` (`min_version: 3.7.0`) and `nlohmann_json` (`min_version: 3.11.0`); synced `$WS_ROOT/ws-libs/` via `$WS_ROOT/ws-tools/sync.sh deps.json`.
  - Added `cmake/Dependencies.cmake` (prefers `$ENV{WS_ROOT}/ws-libs/<name>` via `add_subdirectory(... EXCLUDE_FROM_ALL)`, falls back to HTTPS `FetchContent` at the exact 40-char commit SHA when absent; resolves `ws::error` on all presets including `wasm` and `ws::bus` + `ws::config` on native presets) and updated `CMakeLists.txt`, `tests/cpp/smoke_test.cpp`, and `tests/cpp/base_libs_smoke_test.cpp`.
  - Exact-pinned `ws-error-typescript` in `ui/package.json` (`git+https://...#6125847d...`), added pnpm 12 `allowBuilds` entry in `ui/pnpm-workspace.yaml`, updated `ui/pnpm-lock.yaml`, and added consumer tests in `ui/tests/smoke.test.ts`.
  - Retired all four workshop directories under `libs/base/*` and authored the Stage `0.2` Gate-4 user-test checklist `tests/stage_0_2_user_test.md`.
- **Self-Verify (Gates 1–2):** **PASS** — `debug` (`6/6`, `0.01s`), `wasm`, `clang-debug` (`6/6`, `0.02s`), `asan` (`6/6`, `0.08s`), `tsan` (`6/6`), `lint_cpp.sh`, FetchContent fallback (`WS_ROOT=/nonexistent`, `6/6`), clean-room `pnpm --dir ui install --frozen-lockfile`, `lint_ui.sh`, `build_ui.sh` (`69.19 KiB` gzipped `<= 500 KiB`), `test_ui.sh unit` (`3/3`, `3ms`), and `deploy/Dockerfile.runtime` all passed with zero warnings and zero `libs/base` or host-path references.

---

## Stage `0.2` Gates 1–3 Closure (`2026-12-03`)

- **Promoted Repositories (`v0.1.0`):**
  - `ws-workspaces/cpp23-web` (`main` @ `50adc4b`)
  - `justyourcasualbotbot/lift-lab` (`main` @ `cd4001c`, `dev` @ `1217600`)
  - `ws-base-libs/ws-error-cpp23` (`v0.1.0` @ `9ea5e042af7f5c73e7a5a2248b6d01c0c69dac23`)
  - `ws-base-libs/ws-error-typescript` (`v0.1.0` @ `6125847da2e3b09c8d0ee5c4a945d7641cc53d9d`)
  - `ws-base-libs/ws-bus-cpp23` (`v0.1.0` @ `73e7a6f429ae3bf0270f628c012ab87e28bf04ad`)
  - `ws-base-libs/ws-config-cpp23` (`v0.1.0` @ `4f1aa85f091e2e862339d210271bbcd65d778b1f`)
- **Gate 1 — Build & Lint:** **PASS** — GCC `debug`, Clang `clang-debug`, Emscripten `wasm`, `scripts/lint_cpp.sh` (`clang-format` + `clang-tidy --warnings-as-errors='*'`), `scripts/lint_ui.sh` (Biome + strict `tsc --noEmit`), and `scripts/build_ui.sh` (`69.19 KiB` gzipped `<= 500 KiB`) all green with zero warnings.
- **Gate 2 — Unit & Consumer Smoke Tests:** **PASS** — `6/6` C++ Catch2 tests (`smoke_test` + promoted `ws::error`, `ws::bus`, `ws::config`) and `3/3` UI Vitest unit tests (incl. promoted `ws-error-typescript`) passed.
- **Gate 3 — Multi-Toolchain, Sanitizers, Offline Proto, Workshop Hygiene & Clean Runtime Container:** **PASS**
  - `$WS_ROOT/ws-tools/sync.sh deps.json` + 4/4 exact SHA verification in `$WS_ROOT/ws-libs/`; `libs/base/` empty with zero `libs/base` references.
  - `WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh`: deterministic offline pass (zero git diff).
  - `./scripts/build.sh asan && ./scripts/test.sh asan` (`6/6`, `0.08s`, 0 leaks/UB), `./scripts/build.sh tsan && ./scripts/test.sh tsan` (`6/6`, 0 races), `./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug` (`6/6`), `./scripts/build.sh wasm && ./scripts/test_wasm_parity.sh` (pass).
  - `docker build -f deploy/Dockerfile.runtime` (clean build without `$WS_ROOT/ws-libs/`, exercising CMake `FetchContent` HTTPS + pnpm git-dep fallback): passed in `13.6s` (`173 MB`, non-root `uid=999(liftlab)`, zero compilers/toolchains in runtime).
- **Stage `0.2` Status:** **Gates 1–3 PASS** — paused at **Stage `0.2` Gate-4 Token-Check Pause**, ready for Gate-4A agent execution of `tests/stage_0_2_user_test.md` on lead go-ahead.

---

## Stage `0.2` Gate 4 Closure & `v0.2.0` Base-Lib Amalgamation (`2026-12-03`)

- **Gate 4A (Testing Sub-Agent):** **8/8 PASS, 0 FAIL** on `tests/stage_0_2_user_test.md` (`tmp/handoff/gate4_stage_0_2.md`: `69.19 KiB` gzipped `ui/dist/`, `173 MB` clean runtime fallback image, `0.01 s` C++ Catch2, `92 ms` Vitest).
- **Gate 4A Cold-Consumer Sandbox (`tmp/sandbox/stage_0_2/`):** **8/8 PASS, 0 blockers** (`tmp/handoff/gate4_stage_0_2_sandbox.md`): built blind C++23 CLI simulator (`--demo`, `--json-trace`, interactive REPL) + minimal Vite/TS Mock Web UI (`ws-error-typescript` playground + live C++ trace viewer across Desktop `1440×900` & Mobile `390×844` Light/Dark). Codified the Cold-Consumer Sandbox Gate-4 rule in `docs/testing_spec.md` and `docs/agent_workflow.md` (`a6318ea`).
- **Base-Lib Amalgamation (`v0.2.0`):** Backported missing features from legacy pre-suffix repos (`ws-error`, `ws-eventbus`, `ws-config`) into `ws-error-cpp23` (`v0.2.0`, `80710bca...`, 12/12 Catch2 + WASM), `ws-bus-cpp23` (`v0.2.0`, `d20078dd...`, 26/26 Catch2), and `ws-config-cpp23` (`v0.2.0`, `81d9295b...`, 21/21 Catch2); pushed superseded/archiving README notices to the 3 legacy repos; bumped `deps.json` & `tests/stage_0_2_user_test.md` to `v0.2.0` (`4afd768`), re-synced `$WS_ROOT/ws-libs/`, and verified `6/6` Catch2 across `debug`/`asan`/`tsan`/`clang-debug` + `wasm` + `lint_cpp.sh`.
- **Gate 4B (Lead Verification):** **SIGNED OFF / PASSED** (`2026-12-03`).
- **Stage `0.2` Status:** **FULLY CLOSED (Gates 1–4 PASS)**. Proceeding to **Stage `0.3` — App Shell, `config` & `transport` Skeleton + Custom Offline PWA** (Tasks `0.3.1` ∥ `0.3.2`).

---

## Task `0.3.1` — C++23 `config` & `transport` Systems + 4-Artifact App Layer (`2026-12-03`)

- **Handoff:** `tmp/handoff/0.3.1.md`
- **Deliverables:**
  - Added `Boost` (`1.90.0`, `min_version: 1.83.0`, `host_only: true`) to `deps.json` and `lift_lab::boost_headers` (`SYSTEM INTERFACE`) to `cmake/Dependencies.cmake`.
  - Implemented CMake-enforced 4-artifact App layer: `include/user/user_api.h`, build-generated `generated/include/user/user_types.h` (`cmake/gen_user_types.cmake`), hidden Pimpl `src/app/app_api.cpp`, and thin entry point `app/main.cpp` producing `build/<preset>/lift-lab-server` (links ONLY `lift_lab::user_api`, verified compile-time & configure-time that `src/` internals are unreachable).
  - Implemented bus-mediated `ConfigSystem` (`src/systems/config/*`, 3-tier `config/app.json` + strict schema `config/ui.json` via `ws-config-cpp23` `v0.2.0`) and Boost.Beast `TransportSystem` (`src/systems/transport/*`, serving `GET /health`, bus-backed `GET /config/ui`, content-hashed `ui/dist/` + SPA fallback + traversal guard, `local_single_user` auth seam, and `/ws` ping/pong).
  - Added `app` to `scripts/lint_cpp.sh` and standalone Catch2 test suites `config_system_test.cpp`, `transport_system_test.cpp`, and `app_boundary_test.cpp`.
- **Self-Verify (Gates 1–2):** **PASS** — `20/20` Catch2 tests passed across GCC `debug` (`0.10s`), `asan` (`0.62s`, 0 leaks/UB), `tsan` (`0.37s`, 0 races), Clang `clang-debug` (`0.09s`); `wasm` clean; `scripts/lint_cpp.sh` (`clang-format` 15 files + `clang-tidy` 9 TUs) clean; live `lift-lab-server` `/health` & `/config/ui` + `SIGTERM` verified.

---

## Task `0.3.2` — Custom Offline PWA Shell, Dexie v1, Strict `/config/ui` Validator & Stage `0.3` Checklist (`2026-12-03`)

- **Handoff:** `tmp/handoff/0.3.2.md`
- **Deliverables:**
  - Authored Web App Manifest (`ui/public/manifest.webmanifest`), vector icon (`ui/public/icon.svg`), custom versioned Service Worker (`ui/public/sw.js`, cache key `lift-lab-shell-v1`), and registration wrapper (`ui/src/pwa/registerSw.ts`).
  - Authored Dexie v1 local store (`ui/src/storage/db.ts`, `lift-lab-db` v1: `appMeta`, `cachedConfigs`, `pendingQueue`), strict fail-loud `/config/ui` validator (`ui/src/config/uiConfig.ts`, using promoted `ws-error-typescript` + `createErrorDisplayMap`), Zustand shell store (`ui/src/stores/shellStore.ts`), responsive Desktop/Phone Light & Dark TanStack Router shell (`ui/src/routes/__root.tsx`, `ui/src/routes/index.tsx`, `ui/src/main.tsx`).
  - Authored Vitest suite (`ui/tests/pwa_shell.test.ts`), Playwright offline Airplane-Mode & Light/Dark visual E2E suite (`ui/tests/e2e/phase0_offline_boot.spec.ts`), and Stage `0.3` Gate-4 checklist (`tests/stage_0_3_user_test.md`).
- **Self-Verify (Gates 1–2):** **PASS** — `scripts/lint_ui.sh` (Biome 22 files + strict `tsc --noEmit`) clean; `scripts/build_ui.sh` (`136.69 KiB` gzipped `≤ 500 KiB`, hidden sourcemaps) clean; `scripts/test_ui.sh unit` (`13/13` Vitest in `111ms`); Playwright E2E dry-run (`6/6` across Desktop `1440×900` & Mobile `390×844`, Airplane-Mode reload `< 1500 ms`, `≥ 44×44 px` touch targets, fail-loud `UnknownConfigKey` alert).

---

## Stage `0.3` / Phase 0 Gates 1–3 Closure (`2026-12-03`)

- **Integration Wiring (`77d39d1` on `dev`):** Added `scripts/dev_server.sh` (with `portmap` claim/release lifecycle for `lift-lab-api` on `127.0.0.1:20600`), copied `/work/config` → `/app/config` in `deploy/Dockerfile.runtime`, and aligned `tests/stage_0_3_user_test.md` copy-pasteable commands.
- **Gate 1 — Build & Lint:** **PASS** — GCC `debug`, Clang `clang-debug`, Emscripten `wasm`, `scripts/lint_cpp.sh` (`clang-format` 15 files + `clang-tidy` 9 TUs `--warnings-as-errors='*'`), `scripts/lint_ui.sh` (Biome 22 files + strict `tsc --noEmit`), and `scripts/build_ui.sh` (`136.69 KiB` / `139,969 B` gzipped `≤ 500 KiB`, hidden `.js.map` verified) all green.
- **Gate 2 — Unit & Boundary Tests:** **PASS** — `20/20` C++ Catch2 tests (`smoke`, `base_libs_smoke`, `config_system`, `transport_system`, `app_boundary`) and `13/13` UI Vitest unit tests passed.
- **Gate 3 — Multi-Toolchain, Sanitizers, Offline Proto, Live `lift-lab-server` + Playwright Airplane-Mode E2E & Real Runtime Container:** **PASS**
  - `WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh`: deterministic offline pass (zero diff).
  - `debug` (`20/20`, `0.10 s`), `asan` (`20/20`, `0.61 s`, 0 leaks/UB), `tsan` (`20/20`, `0.44 s`, 0 races), `clang-debug` (`20/20`, `0.12 s`), `wasm` + `scripts/test_wasm_parity.sh` (pass).
  - Live `scripts/dev_server.sh` (isolated `PORTMAP_HOME`) + `WS_DOCKER_ARGS="--network=host -e PLAYWRIGHT_BASE_URL=http://127.0.0.1:20600" ./scripts/test_ui.sh e2e`: **`6/6` passed (`888 ms`)** across `desktop-chromium` (`1440×900`) and `mobile-chromium` (`390×844`), verifying `/health`, `/config/ui`, SW `lift-lab-shell-v1`, Dexie v1 persistence, Airplane-Mode offline boot (`< 1500 ms`, 0 console/page errors), Light/Dark zero horizontal overflow, `≥ 44×44 px` mobile touch targets, fail-loud `UnknownConfigKey` banner, and clean `portmap` release (`no claims`).
  - `docker build -f deploy/Dockerfile.runtime`: built cleanly in `34.3 s` (`189 MB` `< 250 MB`), non-root `uid=999(liftlab)`, zero compilers, real compiled `/app/bin/lift-lab-server` + `/app/ui/dist/` + `/app/config/` verified live serving HTTP `200` on `/health`, `/config/ui`, and `/`.
- **Stage `0.3` / Phase 0 Status:** **Gates 1–3 PASS** — paused at **Stage `0.3` / Phase 0 Gate-4 Token-Check Pause**, ready for Gate-4A agent execution of `tests/stage_0_3_user_test.md` on lead go-ahead.

---

## Stage `0.3` & Phase 0 Gate 4 Closure (`2026-12-09`)

- **Gate 4A (Testing Sub-Agent):** **11/11 PASS, 0 FAIL** (`P1–P3` + `Items 1–8` on `tests/stage_0_3_user_test.md`; report `tmp/handoff/gate4_stage_0_3.md`):
  - Cold offline PWA reload (Airplane Mode): **`34 ms`** Desktop (`1440×900`) / **`35 ms`** Phone (`390×844`) (`< 500 ms` target / `< 1500 ms` CI ceiling).
  - Frontend static bundle: **`136.69 KiB`** (`139,969 B`) gzipped (`≤ 500 KiB`), hidden sourcemaps (`0` `sourceMappingURL` leaks).
  - Slim runtime container (`deploy/Dockerfile.runtime`): **`189 MB`** (`< 250 MB`), non-root `uid=999(liftlab)`, zero compilers, serving live `/health`, `/config/ui`, `/`, `/manifest.webmanifest`, `/sw.js`.
  - C++23 Catch2 (`20/20` across `debug`/`asan`/`tsan`/`clang-debug`), Vitest (`13/13` in `109–147 ms`), Playwright E2E (`6/6` in `897 ms`), 6 visually verified screenshots (`0` overflow, `65×56 px` mobile nav, `44×44 px` toggles, `0` console/page errors, fail-loud `UnknownConfigKey` banner), untouched host `~/.portmap/registry.json`.
  - Non-blocking UX polish items noted for a later pass: active nav link text accent specificity (`ui/src/routes/__root.tsx`) and brief dark→light paint sweep on cold Light reload.
- **Phase 0 Library Lifecycle Review (`docs/base_tech_spec.md` §8):**
  - Pin hygiene: all 4 `ws-base-libs` pinned to exact tags + 40-char commit SHAs in `deps.json` (`ws-error-cpp23 v0.2.0`, `ws-bus-cpp23 v0.2.0`, `ws-config-cpp23 v0.2.0`, `ws-error-typescript v0.1.0`) and `ui/package.json` + `ui/pnpm-workspace.yaml` + `ui/pnpm-lock.yaml`; zero unmerged extension branches; `libs/base/` workshop empty; legacy pre-suffix repos (`ws-error`, `ws-eventbus`, `ws-config`) marked superseded for archival.
- **Gate 4B (Lead Verification):** **SIGNED OFF / PASSED** (`2026-12-09`).
- **Stage `0.3` / Phase 0 Status:** **STAGE 0.3 CLOSED (Gates 1–4 PASS)** — opening Phase 0 PR (`dev → main`) for lead merge & `phase/0` annotated tag prior to starting **Phase 1 / Stage `1.1`**.

---

### Task `1.1.1` — Canonical Protobuf Domain & Catalog API Schemas
- **Outcome:** Complete (Gates 1–2 passed).
- **Changes:**
  - Created `schemas/proto/domain.proto` (`liftlab.v1`) defining 19 domain enums and 25 messages covering the two-tier exercise registry, equipment setup profiles, two-tier notes, program/mesocycle/schedule models, muscle-group balance state, unified `PerformedSet` clusters, workout sessions, and HITL recommendations, with explicit proto3 `optional` presence on all nullable scalars.
  - Created `schemas/proto/catalog_api.proto` (`liftlab.v1`) defining 26 request/response and validation error envelopes for registry and program/mesocycle CRUD.
  - Deterministically regenerated C++/TS bindings and `docs/api_projection.md` offline via `WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh`.
- **Verification:**
  - `WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh` (x2 determinism check): PASS (3 C++ units, 3 TS modules, byte-identical outputs).
  - `./scripts/build.sh debug && ./scripts/test.sh debug`: PASS (20/20 tests).
  - `./scripts/lint_ui.sh && ./scripts/test_ui.sh unit`: PASS (Biome 22 files, `tsc --noEmit`, 13/13 Vitest unit tests).
- **Handoff:** `tmp/handoff/1.1.1.md`

---

### Task `1.1.2` — Pure Zero-I/O `lift_core` Domain Library & Stage `1.1` User Test Checklist (2026-12-09)
- **Implemented:** Created `src/core/lift_core/` (`lift_core` / `lift_lab::core`, C++23 static library linking `PUBLIC ws::error` only) with `core_types.hpp`, `validators.hpp`/`.cpp`, `metrics.hpp`/`.cpp`, and `balance.hpp`/`.cpp`, wired into `CMakeLists.txt` for both native and Emscripten WASM presets.
- **Coverage:** Added `tests/cpp/lift_core_domain_test.cpp` (12 new Catch2 test cases covering append-only `MasterExercise`, all structural types, benchmark eligibility & optional starting weight, unified `PerformedSet` / `SetClusterEntry` intensifier rules, `ScheduleAdjustment` kinds/modes/calendar dates, e1RM, untimed `nullopt` vs timed `avg_rep_time_sec`, `kg`/`lb` load quantization, and rolling 7-day + planned program muscle-group balance guardrails) and `tests/stage_1_1_user_test.md`.
- **Verification:** `debug` (32/32), `wasm` (`liblift_core.a` clean), `asan` (32/32), `tsan` (32/32), `clang-debug` (32/32), and `lint_cpp.sh` (`clang-format` + `clang-tidy --warnings-as-errors='*'`) all passed with 0 warnings, 0 leaks, and 0 races. Handoff: `tmp/handoff/1.1.2.md`.

---

## Stage `1.1` Gates 1–3 Closure (`2026-12-09`)

- **Deliverables on `dev`:** `2c6cb48` (`1.1.1`: `domain.proto`, `catalog_api.proto`, deterministic `docs/api_projection.md`) and `1ef540d` (`1.1.2`: zero-I/O C++23/WASM `lift_core`, `lift_core_domain_test.cpp`, `tests/stage_1_1_user_test.md`).
- **Gate 1 — Build & Lint:** **PASS** — Offline `gen_proto.sh` (`buf lint` + 3 C++ units + 3 TS modules + clean diff), GCC `debug`, Clang `clang-debug`, Emscripten `wasm` (`build/wasm/src/core/lift_core/liblift_core.a`, `373K`, 0 warnings), `scripts/lint_cpp.sh` (`clang-format` 23 files + `clang-tidy` 13 TUs `--warnings-as-errors='*'`), `scripts/lint_ui.sh` (Biome 22 files + strict `tsc --noEmit`), and `scripts/build_ui.sh` (`136.69 KiB` gzipped `≤ 500 KiB`) all green.
- **Gate 2 — Domain Unit Tests:** **PASS** — `32/32` Catch2 tests (`12` new `lift_core` suites + `20` Phase 0 suites) and `13/13` Vitest unit tests passed.
- **Gate 3 — Multi-Toolchain, Sanitizers & WASM Parity:** **PASS** — `debug` (`32/32`), `asan` (`32/32`, 0 leaks/UB), `tsan` (`32/32`, 0 races), `clang-debug` (`32/32`, `0.12 s`), `wasm` (`liblift_core.a`) + `scripts/test_wasm_parity.sh` all green.
- **Stage `1.1` Status:** **Gates 1–3 PASS** — paused at **Stage `1.1` Gate-4 Token-Check Pause**, ready for Gate-4A cold-consumer sandbox & checklist execution (`tests/stage_1_1_user_test.md`) on lead go-ahead.

---

## Stage `1.1` Gate 4 Closure (`2026-12-09`)

- **Gate 4A (Testing & Blind Cold-Consumer Sandbox Sub-Agent):** **PASS** across all checklist pillars (`P1`, `P2`, `P3`), native & Emscripten WASM standalone consumer builds, native-vs-WASM parity diff, and interactive REPL (`tmp/handoff/gate4_stage_1_1.md`):
  - Offline double-run `./scripts/gen_proto.sh` (`--network=none`): `10/10` files + `docs/api_projection.md` byte-identical (`sha256sum -c` OK).
  - Native `debug` (`0.12 s`), `asan` (`0.78 s`), `tsan` (`0.54 s`), `clang-debug` (`0.12 s`): `32/32` Catch2 tests passed (`0` warnings/leaks/UB/races); `wasm` `liblift_core.a` (`373K`, `0` warnings); `./scripts/lint_cpp.sh` clean.
  - Blind Cold-Consumer Sandbox (`tmp/sandbox/stage_1_1/`): standalone C++23 CMake consumer linking ONLY `lift_lab::core` (`0` SQLite/Boost/Protobuf symbols via `ldd`/`nm -u`) compiled cleanly on native GCC 15.2 and Emscripten WASM (`lift_core_sandbox.wasm` `266K`), with **byte-for-byte identical** `--demo` output between native and Node WASM and passing interactive REPL across all 6 invariant/math/balance categories.
  - Non-blocking polish items noted for future maintenance: `if(COMMAND lift_lab_enable_warnings)` guard in `src/core/lift_core/CMakeLists.txt`, two header doc notes (`validators.hpp`, `balance.hpp`), and future benchmark-slot `default_intensifier` confirmation.
- **Gate 4B (Lead Verification):** **SIGNED OFF / PASSED** (`2026-12-09`).
- **Stage `1.1` Status:** **FULLY CLOSED (Gates 1–4 PASS)**. Proceeding to **Stage `1.2` — `persistence` & `catalog_program` C++23 Systems** (`1.2.1` → `1.2.2` → `1.2.3`).

---

### Task `1.2.1` — `persistence` C++23 System (SQLite WAL, Migrations, Repositories, Tenant Isolation) (`2026-12-09`)
- **Handoff:** `tmp/handoff/1.2.1.md`
- **Deliverables:**
  - Pinned `SQLite3` (`3.46.1`, `min_version: 3.45.0`) in `deps.json` (validated against `schemas/deps.schema.json`) and resolved `SQLite::SQLite3` in `cmake/Dependencies.cmake` (host-only, skipped under Emscripten).
  - Authored `migrations/0001_initial.sql` (16 tables: `schema_migrations`, global `muscle_groups` & `master_exercises` with DB-level `BEFORE UPDATE`/`BEFORE DELETE` `RAISE(ABORT)` append-only triggers, plus 13 `user_id`-scoped tables with covering `(user_id, ...)` indexes including normalized `performed_set_clusters`).
  - Implemented `lift_lab::persistence` (`src/systems/persistence/{persistence_types.hpp, sqlite_store.{hpp,cpp}, persistence_system.{hpp,cpp}}`, target `lift_lab::persistence_system`) enforcing SQLite WAL + foreign keys + busy timeout, thread-safe mutex serialization, 21 `ws::Bus` request/reply handlers, WAL checkpointing, strict `user_id`-scoped JSON export, and bus events (`MigrationApplied`, `PersistenceStarted`, `WalCheckpointed`).
  - Authored standalone Catch2 suite `tests/cpp/persistence_system_test.cpp` covering migration idempotency, append-only triggers & API enforcement, lossless round-trips, multi-user `user_id` isolation, concurrent TSan safety, and the 1-year volume/latency budget.
- **Self-Verify (Gates 1–2):** **PASS** — `debug` (`38/38`, `0.26s`), `clang-debug` (`38/38`, `0.26s`), `asan` (`38/38`, `1.12s`, 0 leaks/UB), `tsan` (`38/38`, `1.15s`, 0 races), `wasm` (0 warnings), and `lint_cpp.sh` (`clang-format` 29 files + `clang-tidy` 16 TUs) all clean.
- **1-Year Budget Measurements (200 sessions / 4,000 sets / 5,000 clusters):** SQLite footprint **1.45 MB** (`<= 30 MB` CI / `< 15 MB` target); analytics window query **2.92 ms** (90d) / **11.46 ms** (365d) in `debug` (`9.67 ms` / `36.36 ms` in `asan`; `20.42 ms` / `82.04 ms` in `tsan` — all `< 150 ms`).

---

### Task `1.2.2` — `catalog_program` C++23 System & Baseline Exercise Seed (`2026-12-09`)
- **Handoff:** `tmp/handoff/1.2.2.md`
- **Deliverables:**
  - Authored deterministic baseline seed `config/master_exercises_seed.json` (`14` canonical muscle groups, `32` append-only master exercises: `15` benchmark-eligible, `17` non-benchmarkable; all validated via `lift_core::validate_master_exercise`).
  - Implemented `lift_lab::catalog_program` (`src/systems/catalog_program/{catalog_program_types.hpp, catalog_program_system.{hpp,cpp}}`, target `lift_lab::catalog_program_system` — zero link to `persistence_system` or `SQLite3`, bus-only via `persistence_types.hpp`) with all 12 `ws::Bus` request/reply handlers, startup idempotent seeding, default `EquipmentSetupProfile` auto-population on program slots, benchmark eligibility & `default_intensifier == kNone` enforcement, mesocycle progression loop (`Initial → Intense → Deload → Benchmark → Initial`), `planned_balance` computation via `lift_core`, and 8 typed bus events.
  - Authored standalone Catch2 suite `tests/cpp/catalog_program_system_test.cpp` (8 test suites against an in-process `ws::Bus` with simulated in-memory persistence handlers).
- **Self-Verify (Gates 1–2):** **PASS** — `debug` (`46/46`, `0.29s`), `clang-debug` (`46/46`, `0.29s`), `asan` (`46/46`, `1.40s`, 0 leaks/UB), `tsan` (`46/46`, `1.44s`, 0 races), `wasm` (0 warnings), and `lint_cpp.sh` (`clang-format` 33 files + `clang-tidy` 18 TUs) all clean.

---

### Task `1.2.3` — App & Transport HTTP/Protobuf Wiring, Full-App Integration Tests & Stage `1.2` Checklist (`2026-12-09`)
- **Handoff:** `tmp/handoff/1.2.3.md`
- **Deliverables:**
  - Pinned `Protobuf` (`3.21.12`, `min_version: 3.21.0`) in `deps.json` & `cmake/Dependencies.cmake`; added host-only `lift_lab::proto` library (`SYSTEM PUBLIC` `generated/cpp`) and updated `cmake/gen_user_types.cmake` so generated `user_types.h` re-exports `core_types`, `config_types`, `transport_types`, `persistence_types`, and `catalog_program_types` with zero `src/` include leakage.
  - Wired `PersistenceSystem` & `CatalogProgramSystem` into `src/app/app_api.cpp` (start order: `config → persistence → catalog_program → transport`; strict reverse shutdown after `bus->stop_and_drain()`; `data_dir_override → LIFT_LAB_DATA_DIR → "data"`; 4-system `summarize_health`).
  - Implemented all 12 `/api/v1/*` HTTP/Protobuf routes (`src/systems/transport/routes_catalog.{hpp,cpp}` + `transport_system.cpp`) with canonical `application/x-protobuf` + `application/json` ProtoJSON negotiation, `X-Correlation-Id` echo/bus propagation, cross-tenant `403` enforcement, `413` payload limits, `504` bus timeout mapping, and structured `CatalogApiErrorResponse` + `FieldValidationError[]`.
  - Copied `/work/migrations` → `/app/migrations` in `deploy/Dockerfile.runtime`; added `./scripts/test.sh integration` shortcut; updated `tests/cpp/app_boundary_test.cpp`; authored `tests/cpp/phase1_integration_test.cpp` (2 full-app integration suites labeled `integration`) and `tests/stage_1_2_user_test.md`.
- **Self-Verify (Gates 1–2):** **PASS** — `debug` (`48/48`, `0.34s`), `integration` (`2/2`, `0.05s`), `clang-debug` (`48/48`, `0.34s`), `asan` (`48/48`, `1.76s`, 0 leaks/UB), `tsan` (`48/48`, `1.54s`, 0 races), `wasm` (0 warnings), `lint_cpp.sh` (`clang-format` 36 files + `clang-tidy` 20 TUs), and live `deploy/Dockerfile.runtime` (`193 MB`, `/app/migrations`, `healthy_systems: 4`, 14 muscle groups / 32 master exercises) all clean.

---

## Stage `1.2` Gates 1–3 Closure (`2026-12-09`)

- **Deliverables on `dev`:** `f69a580` (`1.2.1`: SQLite WAL `persistence` + 1-year volume/latency budget test), `8b7bb5c` (`1.2.2`: `catalog_program` + `14`/`32` baseline exercise seed), and `1.2.3` (`app_api.cpp`, 12 `/api/v1/*` HTTP/Protobuf+ProtoJSON routes, `Dockerfile.runtime` `/app/migrations`, `phase1_integration_test.cpp`, `tests/stage_1_2_user_test.md`).
- **Gate 1 — Build & Lint:** **PASS** — Offline `gen_proto.sh` (`--network=none`, zero diff), `debug`, `clang-debug`, `wasm` (0 warnings), `scripts/lint_cpp.sh` (`clang-format` 36 files + `clang-tidy` 20 TUs `--warnings-as-errors='*'`), `scripts/lint_ui.sh` (Biome 22 files + strict `tsc --noEmit`), and `scripts/build_ui.sh` (`136.69 KiB` gzipped `≤ 500 KiB`) all green.
- **Gate 2 — Unit & Budget Tests:** **PASS** — `48/48` Catch2 tests (`persistence` incl. 1-year **1.45 MB** SQLite footprint `≤ 30 MB` and **2.92 ms** 90d / **11.46 ms** 365d window queries `< 150 ms`; `catalog_program` standalone against simulated persistence; `lift_core`; `config`; `transport`; `app_boundary`) and `13/13` UI Vitest unit tests passed.
- **Gate 3 — Full-App Integration, Multi-Toolchain, Sanitizers & Runtime Image:** **PASS** — `./scripts/test.sh integration` (`2/2`, `0.04s`), `asan` (`48/48`, `1.76s`, 0 leaks/UB), `tsan` (`48/48`, `1.54s`, 0 races), `clang-debug` (`48/48`, `0.34s`), `wasm` + `scripts/test_wasm_parity.sh` (`3/3`), and live `deploy/Dockerfile.runtime` (`193 MB` `< 250 MB`, non-root `liftlab`, serving `/health` + `/api/v1/registry/*`) all green.
- **Stage `1.2` Status:** **Gates 1–3 PASS** — paused at **Stage `1.2` Gate-4 Token-Check Pause**, ready for Gate-4A execution of `tests/stage_1_2_user_test.md` + Blind Cold-Consumer HTTP/Protobuf CLI Sandbox on lead go-ahead.

---

## Stage `1.2` Gate 4 Closure (`2026-12-10`)

- **Gate 4A (Testing & Blind Cold-Consumer HTTP/Protobuf Sandbox Sub-Agent):** **PASS** across all checklist pillars (`Prereqs`, `P1.1`, `P1.2`, `P2.1`, `P2.2`, `P3.1`) and blind cold-consumer cross-language sandbox tests (`tmp/handoff/gate4_stage_1_2.md`):
  - `deps.json` valid (`Catch2`, `nlohmann_json`, `Boost`, `SQLite3`, `Protobuf`); offline `gen_proto.sh` clean (`6.11 s`, zero diff).
  - Native `debug` (`0.34 s`), `clang-debug` (`0.34 s`), `asan` (`1.85 s`, 0 leaks/UB), `tsan` (`1.55 s`, 0 races): `48/48` Catch2 passed each; `wasm` `liblift_core.a` clean; `lint_cpp.sh` clean (`36` fmt + `20` tidy TUs); `./scripts/test.sh integration` `2/2` (`0.04 s`); 1-year persistence budget Test `#37` passed in `0.08 s` (`debug`) / `0.21 s` (`asan`) / `0.45 s` (`tsan`).
  - Slim runtime container (`deploy/Dockerfile.runtime`): `193 MB` unpacked / `48.21 MiB` compressed (`< 250 MB`), `uid=999(liftlab)`, zero build toolchains, `/app/migrations/0001_initial.sql` present, all 4 live HTTP probes passed (`/health` `healthy_systems: 4`, `/api/v1/registry/muscle-groups` `14` items, `/api/v1/registry/exercises` `4371 B` binary Protobuf, `/api/v1/programs?user_id=other_user` `403`).
  - Blind Cold-Consumer Sandbox (`tmp/sandbox/stage_1_2/`): Node 24 ESM + `@bufbuild/protobuf` v2 CLI passed `13/13` `--demo` checks (all 12 `/api/v1/*` routes over binary `application/x-protobuf` + ProtoJSON parity + `CatalogApiErrorResponse` on `403`/`404`/`409`/`422` + `SIGTERM` restart SQLite WAL persistence) and scripted interactive REPL; `~/.portmap/registry.json` untouched and working tree clean.
  - Non-blocking polish items logged for future cleanup: `.dockerignore` build-context exclusions, `ListExercisesResponse.pinned_notes` active-only doc note, `kNone` / `,slot_index=` error-string wording, and case-insensitive `-R` filter in `tests/stage_1_2_user_test.md`.
- **Gate 4B (Lead Verification):** **SIGNED OFF / PASSED** (`2026-12-10`).
- **Stage `1.2` Status:** **FULLY CLOSED (Gates 1–4 PASS)**. Proceeding to **Stage `1.3` — Desktop Authoring UI (`/registry`, `/programs`)** (Phase 1 Final Stage).

---

### Task `1.3.1` — Shared TS Protobuf HTTP Client, Error Display Map, Dexie v1 Cache & `catalogStore` (`2026-12-10`)
- **Handoff:** `tmp/handoff/1.3.1.md`
- **Deliverables:**
  - Created clean domain projection types (`ui/src/api/types.ts`, zero `generated/proto` imports), typed `ws-error-typescript` display map with mandatory fallback arm (`ui/src/api/errorMap.ts`), and canonical binary Protobuf HTTP client (`ui/src/api/client.ts` — sole module importing `@/generated/proto/*_pb`, covering all 12 `/api/v1/*` routes with `X-Correlation-Id`, `AbortController` timeout, and Protobuf + JSON/text error decoding).
  - Extended Dexie v1 (`ui/src/storage/db.ts`, schema version `1` preserved) with defensive `appMeta` read-through snapshot cache helpers (`loadCachedCatalogSnapshot`/`saveCachedCatalogSnapshot`, `loadCachedProgramsSnapshot`/`saveCachedProgramsSnapshot`).
  - Implemented pessimistic Zustand store (`ui/src/stores/catalogStore.ts`) with 4-state UX modeling, live/cache fallback on network/timeout errors, and pure selectors (`selectResolvedExercises`, `selectDefaultEquipmentProfile`, `selectMuscleGroupById`).
  - Authored Vitest L1 contract suite (`ui/tests/catalog_contract.test.ts`, `9/9` suites testing real `@bufbuild/protobuf` binary wire payloads across all 12 routes, error decoding/fallback arm, pessimistic store mutations, and selectors).
- **Self-Verify (Gates 1–2):** **PASS** — `gen_proto.sh` (`--network=none`) clean; `lint_ui.sh` (`biome` 27 files + strict `tsc --noEmit`) clean; `build_ui.sh` **`136.70 KiB`** gzipped (`≤ 500 KiB`); `test_ui.sh unit` `22/22` passed in `203 ms`.

---

### Task `1.3.2` — Desktop `/registry` View, Collapsed Equipment Setup Profiles & Vitest L2 Tests (`2026-12-10`)
- **Handoff:** `tmp/handoff/1.3.2.md`
- **Deliverables:**
  - Implemented Desktop `/registry` route (`ui/src/routes/registry.tsx`), `ExerciseList` (`ui/src/components/registry/ExerciseList.tsx`), `EquipmentProfileAccordion` (`ui/src/components/registry/EquipmentProfileAccordion.tsx`), `CustomExerciseForm` (`ui/src/components/registry/CustomExerciseForm.tsx`), and `formatters.tsx`, wired `/registry` into `ui/src/main.tsx`.
  - Enforced append-only master exercise invariant (Archive/Restore overlay toggle only, zero Delete controls), collapsed-by-default equipment setup profiles (`aria-expanded="false"` with default profile summary chip + inline setup profile & pinned note management), pessimistic mutations with inline `formatCatalogError()` alerts, all 4 UX states (`loading`/`empty`/`populated`/`error` + unknown error fallback), and semantic Light/Dark WCAG 2.2 AA tokens (`min-h-11`).
  - Authored Vitest L2 accessibility & view suite (`ui/tests/registry_view.test.tsx`, `10/10` new tests).
- **Self-Verify (Gates 1–2):** **PASS** — `lint_ui.sh` (`biome` 33 files + strict `tsc --noEmit`, zero proto boundary violations) clean; `build_ui.sh` **`179.73 KiB`** gzipped (`≤ 500 KiB`); `test_ui.sh unit` `32/32` passed in `201 ms`.

---

### Task `1.3.3` — Desktop `/programs` & `/programs/$programId` Builder, Live Muscle-Group Balance Preview, Playwright L3 E2E & Stage `1.3` Checklist (`2026-12-10`)
- **Handoff:** `tmp/handoff/1.3.3.md`
- **Deliverables:**
  - Implemented `MuscleBalanceStrip` (`ui/src/components/programs/MuscleBalanceStrip.tsx`, custom Tailwind/SVG HTML bars with `computeLocalPlannedBalance` local fallback + authoritative server `previewProgramBalance`), `SplitDayEditor` (`ui/src/components/programs/SplitDayEditor.tsx`, muscle-group-first active exercise picker, auto-populated collapsed `EquipmentSetupProfile`, warm-ups, structural types/superset badges, rep range/pool, optional `startingWeightKg`, benchmark guardrail enforcing `standard + none + isBenchmarkEligible`), and `ProgramBuilder` (`ui/src/components/programs/ProgramBuilder.tsx`, pessimistic `createOrUpdateProgram` + `advanceMesocyclePhase` with inline `formatCatalogError()` alerts).
  - Implemented `/programs` (`ui/src/routes/programs.tsx`) and `/programs/$programId` (`ui/src/routes/programs.$programId.tsx`) with all 4 UX states (`loading`/`empty`/`populated`/`error` + unknown error fallback), wired into `ui/src/main.tsx`.
  - Authored Vitest L2 suite (`ui/tests/program_builder.test.tsx`, `11/11` new tests), live Playwright L3 Desktop/Mobile authoring & Light/Dark visual E2E suite (`ui/tests/e2e/phase1_desktop_authoring.spec.ts`, parallel-safe unique per-run tags), and `tests/stage_1_3_user_test.md`.
- **Self-Verify (Gates 1–2 + Live L3 E2E):** **PASS** — `lint_ui.sh` (`biome` 40 files + strict `tsc --noEmit`, zero proto boundary violations) clean; `build_ui.sh` **`191.91 KiB`** gzipped (`≤ 500 KiB`); `test_ui.sh unit` **`43/43`** passed in `200 ms`; live Playwright L3 E2E **`12/12`** passed in `2.9 s` (`phase0_offline_boot` `6/6` + `phase1_desktop_authoring` `6/6`).

---

## Stage `1.3` / Phase 1 Gates 1–3 Closure (`2026-12-10`)

- **Deliverables on `dev`:** `078a396` (`1.3.1`: TS binary Protobuf client, `errorMap`, Dexie v1 cache, `catalogStore`), `0d04776` (`1.3.2`: Desktop `/registry` view + collapsed setup profiles), and `1.3.3` (`/programs` & `/programs/$programId` builder, `MuscleBalanceStrip`, Playwright L3 E2E, `tests/stage_1_3_user_test.md`).
- **Gate 1 — Build & Lint:** **PASS** — Offline `gen_proto.sh` (`--network=none`, zero diff), `scripts/lint_ui.sh` (`biome` 40 files + strict `tsc --noEmit`, zero `generated/proto` leakage), and `scripts/build_ui.sh` (**`191.91 KiB`** gzipped `≤ 500 KiB` budget; hidden sourcemaps) all green.
- **Gate 2 — Unit & Contract Tests:** **PASS** — `43/43` Vitest L1/L2 tests (`5/5` files in `192 ms`) and `48/48` C++23 Catch2 tests (`0.37 s`) passed.
- **Gate 3 — Full-Stack Integration & Live Playwright L3 E2E:** **PASS** — `./scripts/test.sh integration` (`2/2`, `0.04 s`), `scripts/test_wasm_parity.sh` (`3/3`), and live Playwright L3 E2E against real `lift-lab-server` (`12/12` passed in `2.9 s` across Desktop `1440×900` & Mobile `390×844` Light/Dark, zero console/page errors, zero horizontal overflow).
- **Stage `1.3` / Phase 1 Status:** **Gates 1–3 PASS** — paused at **Stage `1.3` / Phase 1 Gate-4 Token-Check Pause**, ready for Gate-4A live browser + visual screenshot + Phase 1 regression verification (`tests/stage_1_3_user_test.md`) on lead go-ahead.

---

## Stage `1.3` / Phase 1 Gate 4A Pass & Spec Sync Reconciliation (`2026-12-10` / `2026-12-25`)

- **Post-Stage-`1.1` Audit Polish Retroactive Log (`2026-12-09`, `ca3b8cc` on `dev`):** Landed the three Stage `1.1` cold-consumer audit items prior to Stage `1.2`: guarded `lift_lab_enable_warnings` in `src/core/lift_core/CMakeLists.txt` with a standalone `-Wall -Wextra -Werror` fallback, documented `validate_master_exercise_append_only` mismatched-ID and `compute_planned_program_balance` `kNeverHitDays` contracts, and restricted `is_benchmark == true` slots to `default_intensifier == kNone` (`docs/project_understanding.md`, `validators.cpp`, Catch2 & sandbox verified).
- **Stage `1.3` / Phase 1 Gate 4A — PASS (`2026-12-10`, `dev @ 95030dc`, report `tmp/handoff/gate4_stage_1_3.md`):**
  - Executed `tests/stage_1_3_user_test.md` across Pillars 1–3 with **zero blockers** and full host/repo/Docker hygiene (`~/.portmap/registry.json` SHA-256 unchanged, zero lingering containers/images, zero stray `*.db*`):
    - C++23 / Protobuf full regression: offline `gen_proto.sh` (`0` diff), `debug` (`0.36 s`), `clang-debug` (`0.35 s`), `asan` (`1.88 s`, `0` leaks/UB), `tsan` (`1.58 s`, `0` races) all `48/48` Catch2; `wasm` clean; `lint_cpp.sh` (`36` fmt + `20` tidy TUs) clean; `test.sh integration` `2/2` (`0.05 s`).
    - 1-year persistence budget (Test `#37`): `1.45 MB` footprint (`≤ 30 MB` CI / `< 15 MB` target), `4.34 ms` (90d) / `16.44 ms` (365d) queries (`< 150 ms` CI / `< 50 ms` target).
    - Frontend & E2E: `lint_ui.sh` (`40` files, `@/generated/proto/*` confined to `ui/src/api/client.ts`); gzipped bundle **`191.91 KiB`** (`≤ 500 KiB`, hidden `.js.map` verified); Vitest **`43/43`** (`193 ms`); live Playwright L3 E2E **`12/12`** (`2.7 s`).
    - Slim runtime container (`deploy/Dockerfile.runtime`): `194 MB` unpacked / `48.44 MiB` compressed (`< 250 MB`), non-root `uid=999(liftlab)`, zero build toolchains, live probes `/health` (`4/0`), `/api/v1/registry/*`, `/registry`, `/programs` all HTTP `200`.
    - Visual walkthrough: all 6 Light/Dark screenshots (`1440×900` Desktop & `390×844` Mobile across `/registry` & `/programs/$programId`) visually inspected (`0` console/page errors, `0 px` overflow, `minControlHeightPx = 44 px`); 4 minor non-blocking UX polish items recorded in `tmp/handoff/gate4_stage_1_3.md`.
    - Phase 1 Library Lifecycle & Pin Hygiene: all 4 `deps.json` `external_libs` exact-pinned by tag + 40-char SHA, all 20 `ui/package.json` deps exact-pinned, `libs/base/` empty.
- **Canonical Spec Sync & Workflow/Memory-Guard Alignment (`2026-12-19` / `2026-12-25`):**
  - Synced all 5 project tech specs in `docs/` (`base_tech_spec.md`, `cpp23_tech_spec.md`, `system_architecture_spec.md`, `typescript_tech_spec.md`, `web_ui_tech_spec.md`) and aligned `docs/testing_spec.md`, `docs/project_plan.md`, `docs/agent_workflow.md`, `README.md`, `tests/stage_*_user_test.md`, `.dockerignore`, `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, and `.github/workflows/ci-deep.yml` for: (1) `~/skills/global/AGENTS.md` model routing & cross-model review rules; (2) `memory-guard` (`memguard`) + explicit Docker `--resource memory=...` / `--memory` / `mem_limit` / `CMAKE_BUILD_PARALLEL_LEVEL` caps + `.dockerignore`; (3) optional Gate 3.5 External Review (`external-code-review`) & Gate 4A/4B cold-reader deliverable-doc checks (without re-running automated Gate 1–3 suites); (4) `web_ui_tech_spec.md` §10.6 6-band D22 Multi-Display Contract & `/ui-design-blueprint` ahead of Phases 2–5 UI stages; and (5) `docs/git_workflow.md` §7 Lead-only `main` merge authority.
- **Current Gate Status:** **Stage `1.3` / Phase 1 Gate 4A PASSED (`2026-12-10` pre-sync baseline) — awaiting Gate 4B lead sign-off** (and lead decision on whether to run the post-sync Gate-4A delta — optional Gate 3.5 `run`/`skip`, D22 Classes `1, 2, 3a, 3b, 5` resize spot-checks, and cold-reader doc check — or proceed directly to Gate 4B sign-off, Phase 1 PR `dev → main`, and `phase/1` tag).

---

## Stage `1.4` Opened — Pre-Phase-2 Audit Remediation (`2026-12-26`)

- **Trigger:** Full read-only audit of `dev @ 95030dc` (main agent + two Neon `xhigh` auditors), with the main defects reproduced on scratch data. The lead instructed that every finding is fixed before Phase 2.
- **Scope & briefs:** `docs/project_plan.md` Stage `1.4`, tasks `1.4.1`–`1.4.6`.
- **Lead decisions:** new `Mesocycle` per cycle, linked by program and `cycle_number`; stale `Program` saves rejected, newest wins for notes, profiles, and overlays; a superset is 2+ consecutive exercises.
- **Correction:** CI Deep Gate has never been green (4 of 4 runs failed): in the last three every listed job passed but the reusable Fast Gate never started.

---

### Task `1.4.1` — Deployment, CI & Dev Scripts (`2026-12-26`)
- **Handoff:** `tmp/handoff/1.4.1.md`
- **Deliverables:** LAN HTTPS works (certificate issued for the required `LIFT_LAB_LAN_HOST`, `default_sni` for clients that connect by IP); CSP, no HSTS; read-only containers without capabilities, root-owned `/app`, no source maps, pinned images; separate CI concurrency groups so the Fast Gate runs inside the Deep Gate; runtime image booted in CI; dev scripts joined by the `lift-lab-dev` network; `README.md` and `docs/services.md` corrected.
- **Self-Verify:** **PASS** — TLS verified against the exported root by IP and hostname; zero CSP errors in Chromium; `actionlint` clean. The CI fix still needs a GitHub run.

---

### Task `1.4.2` — Data Integrity: Persistence, Catalog & Core (`2026-12-26`)
- **Handoff:** `tmp/handoff/1.4.2.md` (error codes, field paths, contract)
- **Deliverables:** `Program.version` compare-and-set (`409 version_conflict`, migration `0002`); new `Mesocycle` row per cycle with full history in the API and export; newest-wins writes with `kept_newer`; edited seed entries no longer stop startup (append-only row kept, conflict reported); archived and effective-name filtering; reference checks; superset rule and bounds in `lift_core`; WAL and migration-directory checks; sanitizer timeouts.
- **Self-Verify:** **PASS** — `debug` `68/68`, `wasm` build, `lint_cpp`. Sanitizers run at Gate 3.
- **Carried into `1.4.4`:** a save that omits or replaces the active mesocycle must be rejected.

---

### Task `1.4.3` — Service Worker & UI Test Foundation (`2026-12-26`)
- **Handoff:** `tmp/handoff/1.4.3.md`
- **Deliverables:** content-hashed cache per build with all-or-nothing install; live data never intercepted; "Update ready" banner with unsaved-changes guard (`ui/src/pwa/unsavedChanges.ts`); sticky header, `dvh`, contrast and preference fixes; Testing Library, `jsdom`, and `fake-indexeddb` pinned.
- **Self-Verify:** **PASS** — unit `66/66`; E2E `20/20` including a two-build deploy test; bundle `193.38 KiB`.

---

### Task `1.4.4` — Transport, App & Config Hardening (`2026-12-26`)
- **Handoff:** `tmp/handoff/1.4.4.md`
- **Deliverables:** Host allow-list, Origin and `Sec-Fetch-Site` checks, and required `Content-Type` on writes; requests handled on a bounded worker pool with `/health` always answered; own deadline for response writes; bounded WebSocket queue; per-segment path decoding; generic `5xx` bodies with details on stderr; no `*.map`; transport stops before the bus; paths resolved from the app root; an active mesocycle can no longer be dropped or replaced by a save.
- **Self-Verify:** **PASS** — `debug`, `clang-debug`, `asan`, `tsan` `91/91` each; `lint_cpp` clean.

---

### Task `1.4.5` — Store, Client & Offline Cache Correctness (`2026-12-26`)
- **Handoff:** `tmp/handoff/1.4.5.md`
- **Deliverables:** program versions, `VERSION_CONFLICT`, and `keptNewer` in the client; complete lists only in Dexie, single programs merged; stale responses dropped and committed writes kept; encoding errors release the form; cached data labelled as cache for catalog, list, and detail; `api_base_path` honoured; proto imports limited to `src/api/**`.
- **Self-Verify:** **PASS** — unit `97/97`; bundle `195.34 KiB`; live store check against the real server.

---

### Task `1.4.6` — Program Builder & Registry UX (`2026-12-26`)
- **Handoff:** `tmp/handoff/1.4.6.md`; hand test `tests/stage_1_4_user_test.md`
- **Deliverables:** leave guard with in-page dialog and browser warning; Advance blocked while there are unsaved changes; version-conflict and newer-version messages that keep the draft; number fields that hold raw text and validate on blur; superset checks; "No setup profile" kept; cycle number and past cycles; kg/lb entry without drift; field-linked errors; cached and view-only states; unused placeholders removed.
- **Self-Verify:** **PASS** — unit `132/132`; E2E `36/36` twice on one database; bundle `204.04 KiB`. The main agent replayed the audit reproductions in Chromium: all fixed.

---

## Stage `1.4` — Cross-Model Review Fixes & Gate 3 (`2026-12-26`)

- **Reviews (Neon `xhigh`, read-only):** server half `418c364..d9e924e`: 2 minor findings. UI half `418c364..c50704b`: 3 major, 7 minor. No blockers. All fixed by the main agent, each UI finding with a regression test (11 of 12 new checks confirmed failing on the old code).
- **Fixed:** benchmark flag restored onto an ineligible slot; a second tab's Advance now offers "Load latest"; muscle and exercise pickers after "Discard changes"; empty error summary and padded names; cached list preferred over a detail with an unknown version; a program load no longer undone by a slower list load; cached exercise list refreshed on "Try again"; dialog backdrop focus; pinned-note error linked to its input; unreadable week text without a mesocycle; stopped server behind Caddy now shows the offline state instead of "Config Error"; IPv4-only host documented; `mesocycle_closed` covered by a test.
- **Gate 3 so far:** `debug`, `clang-debug`, `asan`, `tsan` `91/91` each (integration included); `lint_cpp`; WASM build and parity `3/3`; UI unit `143/143`; Playwright E2E `36/36`; bundle `204.25 KiB`.
- **Runtime image behind Caddy:** **PASS** — image built from the finished checkout; TLS verified against the exported root by IPv4 and hostname; unknown host `421`, cross-site write `403`; both containers read-only without capabilities; program saved over HTTPS with zero console errors; with the server stopped the saved list is shown as cached.
- **Gate 3.5:** covered by the two cross-model reviews above.
- **CI Deep Gate on PR #2 (`dbe536b`):** 10 of 11 jobs passed, including all five Fast Gate jobs, which had never started inside it before. `tsan` failed only on the 1-year query ceiling (`185 ms` vs `150 ms` on the GitHub runner; `87 ms` locally), with no data race. Sanitizer builds now get `3×` (`docs/testing_spec.md` §4.2), other builds keep `150 ms`, and the test prints its reason. Local rerun: `debug`, `asan`, `tsan` `91/91` each; lint clean on the changed file.
- **CI on `1109437`:** Fast Gate and Deep Gate green (11 of 11 jobs).
- **Lead hand test (`tests/stage_1_4_user_test.md`):** went well, with nine notes, all addressed:
  1. Enter leaves a field and never saves (builder, setup profile, custom exercise, pinned note).
  2. A wrong field being edited has one blue border; the message stays; the border is red again after leaving.
  3. Saving an open program returns to the programs page, with "Saved: …" in view and focused.
  4. A setup profile changed in another tab is no longer replaced silently: the UI reads the stored one first and asks. The old message only appeared when the other tab had saved more often.
  5. Splitting a superset asks first, and then marks its group fields red at once.
  6. Giant Set selects Total Rep Pool; leaving Giant Set restores the rep range.
  7. Everything clickable shows the hand cursor.
  8. Save, Try again and similar actions sit on the right on phones.
  9. Disabled buttons are darker, not faded.
- **Setup docs:** `README.md` and the hand test now find the LAN address, and explain copying the certificate to phones (including `ufw`) and to other computers over SSH, and SSH tunnels.
- **Cross-model review (Neon `high`, read-only):** no blockers, 4 major, 6 minor; all fixed. Mainly: a setup profile that cannot be checked is not saved; one save per double click; Back closes an open question instead of leaving it over the next page; a save that ends after the user left does not pull them back.
- **Checks after these changes:** `lint_ui`; UI unit `152/152`; Playwright E2E `40/40`; bundle `205.34 KiB`. No server code changed.
- **CI on `686795d`:** Deep Gate green.
- **Second round of lead notes:**
  1. Programs can be archived, restored, and deleted from the programs page. Archived ones are hidden unless "Show archived" is ticked. Delete is offered for archived programs only, asks first, and is refused for a program with logged workouts (new `POST /api/v1/programs/{id}/delete`, contract in `docs/project_plan.md`).
  2. Supersets move as one, and other exercises jump over them, so a move can no longer split a superset (replaces the question asked on moves). Changing the structure of a middle exercise still asks.
- **Cross-model review (Neon `high`, read-only):** no server or superset findings; 3 major and 5 minor in the UI, all fixed. Mainly: a deleted program cannot come back from a late response or the offline copy; the "has logged workouts" refusal has its own message; one action per double click.
- **Checks:** `debug`, `asan`, `tsan` `97/97` each; `lint_cpp`; `lint_ui`; UI unit `168/168`; Playwright E2E `42/42`; bundle `206.64 KiB`.
- **CI on `c45f198`:** Fast Gate and Deep Gate green.
- **Third round of lead notes:**
  1. The header said "Online" on a phone that could not reach the server (it was on another Wi-Fi band), because it only used `navigator.onLine`. It now follows the server's answers (`ui/src/pwa/serverConnection.ts`): "Offline • Not connected to server" or "Offline • No network" with a red dot. `/health` is checked every 30 s, every 5 s while offline, and never while the page is hidden. After a reconnect, saved copies are replaced by live data without a tap.
  2. Exercises are numbered `1`, `2.1`, `2.2`, `3`. Only the first exercise of a superset has the up arrow and only the last the down arrow. "Order in Superset" changes the order inside it. Messages use the same numbers.
- **Cross-model review (Neon `high`, read-only):** 1 blocker, 4 major, 4 minor. Eight fixed by the main agent: mainly, a reconnect after a failed "Load latest" could have replaced an unsaved draft (regression test confirmed failing without the fix); a check cut off by sleep or a network change no longer counts as offline; only replies marked by the server count as answers; `/health` is proxied in `vite dev`. One not confirmed: the order dropdown keeps keyboard focus in Chromium, now covered by E2E.
- **Checks:** `lint_ui`; UI unit `183/183`; Playwright E2E `44/44`. No server code changed.
- **Carried into Phase 2:** the workout sync route must refuse a session whose mesocycle does not exist, or a late upload could leave history for a deleted program.
- **CI on `6071f68`:** Fast Gate and Deep Gate green (11 of 11 Deep Gate jobs).

---

## Phase 1 Closed (`2026-12-26`)

- **Gate 4B:** **PASS** — the lead repeated the hand test after the third round of notes (numbering, "Order in Superset", offline label, reconnect on the phone) and signed off. This also closes Stage `1.3` Gate 4B and Stage `1.4`.
- **Merge:** the lead merged PR #2 (`dev` → `main`) as `27b552b`.
- **Next:** Phase 2, Stage `2.1`, in a new thread. Read "Carried into Phase 2" in the Stage `1.4` entry above first.

---

## Stage `2.1` Opened (`2026-12-27`)

- **Briefs corrected before dispatch** (`docs/project_plan.md` Stage `2.1`), after checking them against the code:
  - `CMakeLists.txt` lists the generated Protobuf sources by hand; Task `2.1.1` now adds the new file, plus a size test.
  - The old Task `2.1.2` assumed an append-only ledger. `persistence` overwrites a session saved twice, does not check its mesocycle, and cannot store a skipped day. The task is split: `2.1.2` persistence ledger, `2.1.3` `session_sync` and routes. Later tasks now depend on `2.1.3`.
  - Metadata merging follows lead decision D-B (newest whole row wins), not "per field".
  - New shared contract: result per uploaded item, `mesocycle_not_found` for a deleted program (carried over from Stage `1.4`, with a test), unknown exercises refused, history trimmed first when the download is too large.
  - E2E paths in later phases corrected from `ui/e2e/` to `ui/tests/e2e/`.
- **Lead decisions (`2026-12-27`):**
  - D-D: with several active programs, the lifter picks one on the phone.
  - D-E: training days rotate in order; rest days are not tracked; workout and skip dates are kept for trends.
- **Models while Gemini is unavailable (lead, `2026-12-27`):** Git and GitHub writes: Sonnet 5.6 `medium`. Code written by Sonnet: reviewed by a fresh Opus 5.6 `high`. Code written by Opus: reviewed by a fresh Opus 5.6 `high` and an external review on a temporary branch.

---

### Task `2.1.1` — Sync Protocol Schema (`2026-12-27`)
- **Handoff:** `tmp/handoff/2.1.1.md`
- **Deliverables:** `schemas/proto/sync_api.proto` (hydration bundle with history and program choice, upload with one result per item, `LiveSetDelta`); generated sources added to the build; 6 contract tests.
- **Review (fresh Opus 5.6 `high`, read-only):** no blockers, 4 major, 6 minor, all accepted. No field changed. The contract now says what the phone does with rejected items and `4xx`, requires finite numbers and valid adjustments, defines the comparison of repeated uploads, and defines history without a program. Task `2.2.2` deletes uploaded items only after a successful download; Task `2.3.1` applies the server's set rules on the phone.
- **Carried into Task `2.3.2`:** nothing catches a renumbered Protobuf field. Run `buf breaking` against `main` in CI before the Phase 2 gate.
- **Self-Verify:** **PASS** — `debug` `103/103`; `lint_cpp`; `lint_ui`; `LiveSetDelta` with 8 full clusters is within 1 KB.

---

### Task `2.1.2` — Append-Only Workout Ledger (`2026-12-27`)
- **Handoff:** `tmp/handoff/2.1.2.md` (bus requests, error codes, notes for `2.1.3`)
- **Deliverables:** `AppendWorkoutSession` and `AppendScheduleAdjustment` replace the overwriting save (first version stays, identical repeat recognised, missing mesocycle, unknown exercise, and invalid content refused, check and insert in one transaction); queries for exercise history, last working session per exercise, and newest records of a mesocycle; `validate_workout_session` and one shared exercise-attribution rule in `lift_core`. No migration needed.
- **Review (fresh Opus 5.6 `high`, read-only):** 1 blocker, 1 major, 6 minor. Fixed, except the 0-reps rule, which waits for the lead. Blocker: a workout with an own overlay of a master exercise was refused for good. Major: one session with a wrong future date would have held back the next training day and the balance for good; the queries now take a time limit, and the plan has a "Wrong phone clock" rule.
- **Open with the lead:** whether a set may have 0 reps (a missed lift). Today it refuses the whole workout. *(Answered `2026-12-30`: yes, see D-F.)*
- **Self-Verify:** **PASS** — `debug`, `asan`, `tsan` `135/135` each; WASM build; `lint_cpp`. One-year data: history of 60 exercises at most `17.4 ms`, last working sessions `3.6 ms` (limit `150 ms`).

---

### Task `2.1.3` — `session_sync` System & Sync Routes (`2026-12-27`)
- **Handoff:** `tmp/handoff/2.1.3.md` (routes, result codes, "Stage 2.2 must know"); hand test `tests/stage_2_1_user_test.md`
- **Deliverables:** `POST /api/v1/sync/hydrate` and `/api/v1/sync/upload`; download with program choice, next training day, history, and balance; upload with one result per item; history trimmed first above 512 KB; Protobuf mapping and response helpers moved out of `routes_catalog.cpp` without a change in behaviour. `/health` now counts 5 systems.
- **Brief gap:** the health count is asserted in `app_boundary_test.cpp` and `phase1_integration_test.cpp`, which the brief did not list. The main agent changed `4` to `5` there.
- **Review (fresh Opus 5.6 `high`, read-only):** no blockers, no major, 6 minor, all fixed. Mainly: a refusal names the field that was wrong; a note with an unknown status is refused instead of becoming active; every stored field now has a test that fails without its mapping (150 of 154 mapping lines, the other 4 have no visible effect).
- **Measured** (5 days, 7 exercises each, 5 sets): download with the last 6 workouts `179 KB` in `35 ms`; with the last 20 trimmed to `512 KB`; upload of 20 full workouts `19 ms` (`debug`).
- **Self-Verify:** **PASS** — `debug`, `clang-debug`, `asan`, `tsan` `159/159` each; integration `20/20`; WASM build and parity; `lint_cpp`.
- **Known limits:** a workout with a wrong future date still shows in the history; metadata with the same version and time but other content overwrites, as before.

---

## Stage `2.1` Gates 1–3 (`2026-12-27`)

- **Local, on `ccbe214`:** `debug`, `clang-debug`, `asan`, `tsan` `159/159` each; integration `20/20`; WASM build and parity; `lint_cpp`; `lint_ui`; UI unit `183/183`; Playwright E2E `44/44` against the new server; bundle `207.33 KiB`.
- **CI:** Fast Gate green on `56d747e` and `d08672b`. The Deep Gate must be started by the lead: the token may not start workflows (`403`). It also covers the runtime image, which was not rebuilt locally.
- **E2E setup:** the tests need a running server. Start it as in `ci-deep.yml`: server and Playwright in one workspace container, own data directory, `PLAYWRIGHT_BASE_URL=http://127.0.0.1:20600`, 8 workers.
- **Paused before Gate 4A** for the lead.

---

### Missed lifts (0 reps) and lead decisions (`2026-12-30`)
- **Lead decisions:** (1) a set may have 0 reps (plan, D-F). (2) One external review at the end of Phase 2, none for Stage `2.1`. (3) A UI overhaul goes before everything else, also before Gate 4A of Stage `2.1`; it blocks the next task until the lead signs off.
- **Deliverables:** a 0-rep set is stored and returned; `counts_as_working_set` in `lift_core` decides what counts for weekly sets, frequency, and "days since last hit", and the ledger query follows the same rule. `reps_completed` is now `optional` in Protobuf and a set without it is refused, so a client that forgets it cannot store a false missed lift.
- **Review (fresh Opus 5.6 `high`, read-only; code by the main agent, Opus):** no blockers, no major in the code, 5 minor, all accepted. Two are rules for the phone: `avg_rep_time_sec` stays empty with 0 reps, and `failure_rep_marker` counts from 1.
- **Caught by the 1-year budget test:** the first version of the query took `722 ms` instead of `4 ms`; the join order is now fixed.
- **Self-Verify:** **PASS** — `debug` `163/163`, `asan` `162/162` (before one test was split in two); WASM build; `lint_cpp`.
- **CI:** the lead reported that the GitHub Actions credit is used up. The repository is public, and standard runners are free for public repositories, so the gates still run: the Fast Gate for `a3996c4` started normally.

---

### Stage `2.U` — UI Overhaul & Design System (`2026-12-30`)
- **References:** the lead's guidelines and three mockups are stored in `docs/ui-blueprints/`. The mobile mockup arrived as `OLD_RAW_TEXT_DELETE_lift_lab_mobile_mockups.html`; the lead confirmed that it is the current one. Where it and the guidelines differ, the guidelines were followed.
- **Deliverables:** `Mono + Accents` tokens for dark and light; sidebar, split top bar, and phone tab bar with full-fill active tabs; Overview, Programs (preview, day selector, guardrails, list), Registry (list and detail), Create Program on its own route `/programs/new` with a live summary and a save bar that stays in reach. One split day is on screen at a time; the others keep what was typed. Inter and JetBrains Mono are bundled (OFL, two new npm packages), so nothing loads from elsewhere and they work offline.
- **Differences from the mockups, on purpose:** darker status colours for small text in the light theme and a slightly darker muted grey (`#5e6472`), both for 4.5:1 contrast; no target RIR and no automatic deload, because the data model has neither; no "Use in Program" button; Today and Analytics are extra sidebar entries; weekly sets and recent sessions are empty until workouts can be logged.
- **Review (fresh Opus 5.6 `high`, read-only; code by the main agent, Opus):** no blockers, 5 major, 8 minor. All fixed; the missing Analytics link in the split layout after asking the lead. Major: invisible focus ring on the active tab, layout split in two with a larger browser font, faint text on raised surfaces, the registry panel closing on a resize, and sticky bars filling a rotated phone.
- **Tests:** new `ui/tests/layouts.test.tsx` and `ui/tests/e2e/ui_layouts.spec.ts` (five pages at 8 widths from `360` to `2560px` in both themes). The mouse target minimum in the E2E tests went from `44px` to `34px`, as the guidelines allow; touch stays at `44px`.
- **Self-Verify:** **PASS** — `lint_ui`, `build_ui` (`tsc`, bundle `211.8 KiB` of `500`), UI unit `194/194`, Playwright E2E `52` passed and `8` skipped (layout tests run in one project only).
- **Lead feedback (`2026-12-30`):** selectors use the `Underline Tabs` style instead of cards, everywhere; Analytics is the fifth tab of the split layout; the mobile mockup is the right one; Sonnet 5.6 `medium` may run Gate 4A of Stage `2.1` after the sign-off.
- **CI:** Fast Gate green on `9dc4c06`.
- **Self-Verify after the feedback:** **PASS** — `lint_ui`, `build_ui`, UI unit `194/194`, Playwright E2E `53` passed, `9` skipped. This small change had no separate review; the external review at the end of the phase covers it.
- **Second round of feedback (`2026-12-30`):** a mouse can drag the selectors, and their right edge always cuts through a tab (`ui/src/components/ui/peekGap.ts`), so it is visible that they slide; a fade at the left shows the way back. **PASS** — `lint_ui`, `build_ui`, UI unit `196/196`, Playwright E2E `55` passed, `11` skipped. No separate review, as above.
- **CI:** Fast Gate green on `c7b6c2e`.
- **Signed off by the lead (`2026-12-30`).** Stage `2.U` is closed. Next: Gate 4A of Stage `2.1`.

---

## Stage `2.1` Gate 4A (`2026-12-30`)

- **PASS** (Sonnet 5.6 `medium`, cold reader; report `tmp/handoff/gate4_stage_2_1.md`): build, Pillars 1–3, and a workout sent and read back using only the API documents. Upload of 20 workouts `38 ms`; download `179 KB` in `41 ms`, and `524 KB` (the limit is `524,288` bytes) with 20 workouts per exercise.
- **Two remarks on behaviour, no change:** a workout with an unknown split day is stored, because the server cannot tell a wrong ID from a day that was edited away, and a workout must not be lost. A wrong `Content-Type` is answered in Protobuf unless `Accept` asks for JSON; the app always sends the right type.
- **Documents fixed:** the comments in `sync_api.proto` and `domain.proto` (and so `docs/api_projection.md`) now say how to call the routes, the JSON rules, the errors of a whole request, what an upload must contain, where counting starts, and how the next day is chosen. New for Task `2.2.2`: a `413` is always plain JSON. Four unclear places in the checklist are fixed, and it now covers missed lifts.
- **Self-Verify:** **PASS** — `gen_proto`, `debug` `163/163`; only comments changed in the schema.
- **CI:** Fast Gate green on `cd08b7d`.

## Stage `2.1` closed (`2027-01-01`)

- **Gate 4B signed off by the lead (`2027-01-01`).** Stage `2.1` is closed; Stage `2.2` starts.
- **Still open:** the CI Deep Gate has not run on the Phase 2 code; only the lead can start it. The same checks passed locally, except that the runtime image was not rebuilt.

---

### Stage `2.2` brief check (`2027-01-01`)
- **Brief corrected against the code.** The former Task `2.2.2` hid several gaps: no TypeScript types or mapping for workouts and the bundle, routes registered in `main.tsx`, an unused generic queue table, and a `/sync` page that needs a design first. It is now `2.2.2` (data layer), `2.2.4` (engine and `workoutStore`), and `2.2.5` (`/sync` and Overview). `2.2.1`, `2.2.2`, and `2.2.3` run in parallel.
- **New server task `2.2.3`:** `HydrationBundle.recent_sessions`, an added field. The exercise history covers only the chosen program and similar exercises, so weekly sets counted from it would be too low.

---

### Task `2.2.3` — Recent workouts in the hydration bundle (`2027-01-01`)
- **Handoff:** `tmp/handoff/2.2.3.md`
- **Deliverables:** `HydrationBundle.recent_sessions`: workouts started in the last 8 days, of all programs and also without a program choice, newest first, at most 50, with day and program name, exercise count, and working sets by the rule of D-F. No new query; the program query now includes archived programs, for the names only.
- **Review (fresh Opus 5.6 `high`, read-only; code by Sonnet 5.6 `medium`):** no blockers, no major, 2 minor, both in the contract comments and fixed there: a name can also be missing when the day was removed and its cycle has ended, and a workout may be dated up to 24 hours ahead.
- **Measured:** the usual bundle grows by 388 bytes; 50 workouts add about 5 KB.
- **Self-Verify:** **PASS** — `debug`, `asan` `165/165` each; `lint_cpp`; `gen_proto`.

---

### Task `2.2.2` — Phone data layer (`2027-01-01`)
- **Handoff:** `tmp/handoff/2.2.2.md` (tables, functions, "What 2.2.4 must know")
- **Deliverables:** TypeScript types and mapping for workouts, skipped days, and the hydration bundle; sync client; Dexie schema 2 with the downloaded bundle, workouts, skipped days, and metadata changes; UUIDv7 and local dates. The mapping and the request helper moved out of `client.ts` without a change in behaviour.
- **Review (fresh Opus 5.6 `high`, read-only; code by Sonnet 5.6 `medium`):** no blockers, no way found to lose a workout, 1 major, 5 minor, all fixed by the main agent. Major: with two tabs syncing at once, the answer to an old upload could mark a newer change of a note as sent. Changes and downloads now carry an ID that is never used again. Also: a blocked database upgrade no longer stops the app start without a word, and times or versions that are not whole numbers are refused instead of being sent as 0.
- **Second review of the fixes:** 4 minor points and missing tests; fixed, except that a theme change right after a blocked start can reset the saved weight unit (very rare, left).
- **Self-Verify:** **PASS** — `lint_ui`, UI unit `293/293` (with Task `2.2.1`).

---

### Task `2.2.1` — Execution state machines (`2027-01-01`)
- **Handoff:** `tmp/handoff/2.2.1.md` (how callers must use them)
- **Deliverables:** `accordionFsm` (one open card, superset turns), `timerFsm` (one button, rest and set times), `historyLookbackFsm` (read-only look back), with random-sequence tests for every invariant.
- **Reviews (three, each a fresh Opus 5.6 `high`, read-only; first code by Sonnet 5.6 `medium`):** no blocker and no lost set in any of them, but each of the first two found 5 major cases where a wrong rest or set time was stored (late logs, double taps, undo, pauses). The main agent therefore rewrote the timer: it keeps the list of taps, logs, and pauses and reads everything from it, so an undo only takes an entry away. **Rule: only two taps give a value, anything in doubt stays empty.** Done sets are sent to the cards as counts, so both cannot drift apart. The third review found 3 major and 5 minor edge cases; fixed, except the two below.
- **Open for the design of `/workout/today`:** typing the reps first and tapping "end" afterwards starts the next set. The page has to prevent this.
- **Accepted:** after a swap in the middle of a superset the new exercise gets its turns first until it has caught up.
- **Self-Verify:** **PASS** — `lint_ui`, 44 tests of its own.

---

### Task `2.2.4` — Sync engine and `workoutStore` (`2027-01-01`)
- **Handoff:** `tmp/handoff/2.2.4.md` (actions and states of both stores, rules for the pages of `2.2.5` and `2.3.1`)
- **Deliverables:** sync engine (batches, error contract, one sync at a time), automatic sync with pauses, next day on the phone, the server's workout rules on the phone, and the store of the running workout: every change is saved at once, a reload restores it, a finish never turns an empty field into 0.
- **Review (fresh Opus 5.6 `high`, read-only; code by Opus 5.6 `medium`):** no blocker and no way found to lose a finished workout; 2 major, 7 minor, all fixed by the author and checked by the main agent. Major: a follow-up (for example a dropset) with a weight but no reps was dropped without a word at the finish; a double tap stored a skipped day twice. Also: an exercise with a pain flag, a rating, or a note stays in the workout when it is swapped before its first set.
- **Phone against server:** about 18,000 random workouts sent to a debug server, and 12,000 again after the fixes: both agree on what is valid. All finished workouts from random actions were stored (137 and 162).
- **Decisions of the main agent:** a `413` for one workout within 1 MiB stays waiting instead of being refused for good; "Sync Now" waits 10 seconds for another tab, then runs; a swapped-in exercise takes the old one's turn; the same day cannot be skipped twice on one date, so the page confirms a skip.
- **Self-Verify:** **PASS** — `lint_ui`, `build_ui` (`232.69 KiB` of `500`), UI unit `502/502`.
- **Not tested yet:** an upload from the app to a real server in a browser (Gate 3, Task `2.2.5`), real iOS storage.

