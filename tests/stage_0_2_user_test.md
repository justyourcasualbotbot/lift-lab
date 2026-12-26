# Stage `0.2` User-Test Checklist (Gate 4)

- **Stage:** `0.2` — Reusable Base Libraries Workshop, Promotion (`ws-base-libs`) & `deps.json` Consumption
- **Precondition:** Stage `0.2` Gates 1–3 passed on `dev` (all four base libraries promoted to `ws-base-libs`, pinned in `deps.json` at `v0.2.0` for `ws-{error,bus,config}-cpp23` and `v0.1.0` for `ws-error-typescript` as well as in `ui/package.json`, and `libs/base/` workshop copies retired).
- **Execution Order:** **Gate 4A** (Testing Sub-Agent first, after lead token-check go-ahead) → **Gate 4B** (Lead verification & sign-off before Stage `0.3`).

---

## Prerequisites & Setup *(Run First from the `lift-lab` Project Root)*

Run all commands below from your `lift-lab` repository root (the directory containing `CMakeLists.txt`, `deps.json`, and `scripts/`).

1. **Set and verify `WS_ROOT`** *(the shared workspace root outside this repo — defaults to `$HOME/ws`)*:
   ```bash
   export WS_ROOT="${WS_ROOT:-$HOME/ws}"
   ls -l "$WS_ROOT/ws-workspaces/cpp23-web/run.sh" "$WS_ROOT/ws-tools/sync.sh"
   ```
   *If those paths are not found on your machine, locate where `ws-workspaces/cpp23-web` lives and export its parent `ws` directory:*
   ```bash
   find "$HOME" /srv -maxdepth 5 -path '*/ws-workspaces/cpp23-web/run.sh' 2>/dev/null
   # Then set: export WS_ROOT="<path-before-/ws-workspaces>"
   ```
2. **Verify Docker daemon and workspace image are available:**
   ```bash
   docker info >/dev/null && docker image inspect ws-workspaces-cpp23-web:latest >/dev/null && echo "Workspace image OK"
   ```
   *If the image has not been built on this host yet, build it once:*
   ```bash
   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g -t ws-workspaces-cpp23-web:latest "$WS_ROOT/ws-workspaces/cpp23-web"
   ```
3. **Sync pinned `ws-base-libs` into `$WS_ROOT/ws-libs/`:**
   ```bash
   "$WS_ROOT/ws-tools/sync.sh" deps.json
   ```
   *Expected:* `ws-error-cpp23`, `ws-bus-cpp23`, and `ws-config-cpp23` (at `v0.2.0`) and `ws-error-typescript` (at `v0.1.0`) report `CLONED`, `UPDATED`, or `SKIPPED ... (already current)` with exit code `0`.

---

## Pillar 1 — Functionality

1. [ ] **Promoted pins in `deps.json`, schema validity & `$WS_ROOT/ws-libs/` SHA verification:**
   ```bash
   jq empty deps.json && jq empty schemas/deps.schema.json
   jq -r '.third_party.external_libs | to_entries[] | "\(.key) \(.value.ref) \(.value.commit) \(.value.url)"' deps.json
   for lib in ws-error-cpp23 ws-error-typescript ws-bus-cpp23 ws-config-cpp23; do
     want="$(jq -r --arg k "$lib" '.third_party.external_libs[$k].commit' deps.json)"
     got="$(git -C "$WS_ROOT/ws-libs/$lib" rev-parse HEAD)"
     test "$want" = "$got" && echo "OK $lib @ $got" || { echo "MISMATCH $lib: want=$want got=$got"; exit 1; }
   done
   ```
   - **Expected:** Valid JSON; all 4 `ws-base-libs/*` repos are pinned with exact 40-char SHAs:
     - `ws-error-cpp23` (`v0.2.0`): `80710bca9c879d38c4c7cc814a3fe13ab8c89ddb`
     - `ws-error-typescript` (`v0.1.0`): `6125847da2e3b09c8d0ee5c4a945d7641cc53d9d`
     - `ws-bus-cpp23` (`v0.2.0`): `d20078dd29899cb536ff529fc3ab8d40f4cc2485`
     - `ws-config-cpp23` (`v0.2.0`): `81d9295b96f2eb032d399888bf62cbf2e0b2c2a3`
   - Every `$WS_ROOT/ws-libs/<lib>` checkout matches its `deps.json` commit SHA (`OK ...`).

2. [ ] **Empty `libs/base/` workshop hygiene & zero workshop references:**
   ```bash
   test ! -d libs/base || test -z "$(find libs/base -mindepth 1 -maxdepth 1)"
   ! grep -rn "libs/base" CMakeLists.txt cmake/ deps.json ui/package.json tests/cpp/ ui/src/ ui/tests/
   echo "Workshop hygiene OK"
   ```
   - **Expected:** `libs/base/` contains zero workshop directories and `grep` finds zero references (`Workshop hygiene OK`).

3. [ ] **C++23 multi-toolchain builds (`debug`, `asan`, `tsan`, `clang-debug`, `wasm`), promoted base-lib smoke tests & lint:**
   ```bash
   ./scripts/build.sh debug && ./scripts/test.sh debug
   ./scripts/build.sh asan && ./scripts/test.sh asan
   ./scripts/build.sh tsan && ./scripts/test.sh tsan
   ./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug && ./scripts/lint_cpp.sh
   ./scripts/build.sh wasm
   ```
   - **Expected:**
     - Configure logs show `ws-error-cpp23`, `ws-bus-cpp23`, and `ws-config-cpp23` resolving from `/ws/ws-libs/...` on native presets, and only `ws-error-cpp23` on `wasm`.
     - Zero compiler warnings under `-Wall -Wextra -Werror`, zero ASan/UBSan/TSan findings.
     - `6/6` Catch2 tests pass on `debug`, `asan`, `tsan`, and `clang-debug` (covering `smoke_test` + promoted `ws::error`, `ws::bus`, and `ws::config` smoke tests).
     - `scripts/lint_cpp.sh` (`clang-format` + `clang-tidy --warnings-as-errors='*'`) passes cleanly.
     - `build/wasm/liblift_lab_smoke.a` compiles cleanly against promoted `<ws/error/error.h>`.

4. [ ] **Frontend clean `--frozen-lockfile` install, lint, build & `ws-error-typescript` Vitest consumer tests:**
   ```bash
   "$WS_ROOT/ws-workspaces/cpp23-web/run.sh" \
     'rm -rf ui/node_modules && pnpm_config_store_dir=/tmp/.pnpm-store pnpm --dir ui install --frozen-lockfile'
   ./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit
   ```
   - **Expected:**
     - Clean-room `pnpm --dir ui install --frozen-lockfile` succeeds with `ui/pnpm-workspace.yaml` allowing only the exact pinned `ws-error-typescript` commit tarball.
     - Biome (`biome check`) and strict `tsc --noEmit` report 0 errors/warnings.
     - `3/3` Vitest unit tests pass (exact version/SHA pins, `@bufbuild/protobuf` ESM load, and promoted `ws-error-typescript` `Result` helpers + `createErrorDisplayMap` known-code and mandatory fallback dispatch).

5. [ ] **Clean `deploy/Dockerfile.runtime` build (FetchContent + pnpm git-dep fallback without `$WS_ROOT/ws-libs/`):**
   ```bash
   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:gate4-s02 .
   docker run --rm --memory 512m --entrypoint /bin/sh lift-lab-runtime:gate4-s02 -c \
     'id; for b in g++ clang++ cmake node pnpm emcc; do command -v "$b" && exit 1 || true; done; test -f /app/ui/dist/index.html && echo "Runtime fallback & hygiene OK"'
   ```
   - **Expected:** Docker image builds cleanly with no `$WS_ROOT/ws-libs/` mounted (proving CMake `FetchContent` HTTPS fallback to exact `deps.json` commit SHAs and pnpm git-dep install work in clean CI/container builds); runtime container runs as non-root `liftlab`, carries `/app/ui/dist/index.html`, and contains zero build toolchains (`Runtime fallback & hygiene OK`).

---

## Pillar 2 — Visuals & Layout *(Regression Check — No UI Layout Changes in Stage `0.2`)*

6. [ ] **UI shell regression sanity check:**
   Stage `0.2` promotes domain-free base libraries only and introduces no visual or layout changes beyond Stage `0.1`. Verify the production UI bundle still emits valid HTML/CSS/JS assets without console or build regressions:
   ```bash
   test -f ui/dist/index.html && ls -lh ui/dist/assets/*.js ui/dist/assets/*.css
   ```
   *(Optional interactive check: run `./scripts/dev_ui.sh` and open `http://127.0.0.1:20610` locally or via `ssh -N lift-lab-dev` per `docs/user/ssh-port-forwarding.md` to confirm the shell still renders cleanly at `1440×900` and `390×844` in Light/Dark.)*
   - **Expected:** `ui/dist/index.html` and content-hashed `.js`/`.css` assets exist and build cleanly with zero errors.

---

## Pillar 3 — Performance & Footprint Budgets

7. [ ] **Frontend static bundle budget (`≤ 500 KiB`) & hidden sourcemaps:**
   ```bash
   ./scripts/build_ui.sh
   ls -lh ui/dist/assets/*.js.map && ! grep -q "sourceMappingURL" ui/dist/assets/*.js && echo "Hidden sourcemap OK"
   ```
   - **Expected:** Gzipped `ui/dist/` total remains `≤ 500 KiB` (baseline `~69.2 KiB`), content-hashed assets emitted, hidden `.js.map` present with no `sourceMappingURL` in shipped `.js` (`Hidden sourcemap OK`).

8. [ ] **Runtime container footprint & unit test timing realism:**
   ```bash
   docker images lift-lab-runtime:gate4-s02 --format '{{.Repository}}:{{.Tag}}  {{.Size}}'
   ./scripts/test.sh debug && ./scripts/test_ui.sh unit
   ```
   - **Expected:** Runtime image stays slim (`< 250 MB`, baseline `~173 MB`), `6/6` C++ Catch2 tests finish in `< 0.5 s` total (`≤ 5 s`/test timeout ceiling), and `3/3` Vitest unit tests finish in `< 1 s` (`≤ 5 s`/test timeout ceiling).
   - *(Cleanup optional after verification: `docker rmi lift-lab-runtime:gate4-s02`.)*
