# Stage `0.3` User-Test Checklist (Gate 4 — Phase 0 Gate)

- **Stage:** `0.3` — C++23 Four-Artifact App Shell (`config` + `transport`) & Installable Offline PWA Shell (**Phase 0 Gate**)
- **Precondition:** Stage `0.3` Gates 1–3 passed on `dev` (`lift-lab-server` serving `GET /health`, `GET /config/ui`, `ui/dist/`, and `/ws` ping/pong; custom PWA Service Worker `lift-lab-shell-v1`, Web App Manifest, Dexie v1 local store, strict `/config/ui` fail-loud validator, and slim `deploy/Dockerfile.runtime` packaging the real compiled `lift-lab-server` binary + `ui/dist/`).
- **Execution Order:** **Gate 4A** (Testing Sub-Agent first, after lead token-check go-ahead) → **Gate 4B** (Lead verification & sign-off before Phase 1).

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
3. **Sync pinned `ws-base-libs` into `$WS_ROOT/ws-libs/` and verify port reservations:**
   ```bash
   "$WS_ROOT/ws-tools/sync.sh" deps.json
   ./scripts/portmap.sh list
   ```
   *Expected:* All four `ws-base-libs` repositories report `CLONED`, `UPDATED`, or `SKIPPED ... (already current)` with exit code `0`, and `portmap` shows no conflicts for `lift-lab-api` (`20600`), `lift-lab-dev-ui` (`20610`), and `lift-lab-https` (`20643`).

---

## Pillar 1 — Functionality

1. [ ] **Phase 0 full regression (Protobuf codegen, C++23 multi-toolchain builds/tests/lint, UI lint/build/unit tests):**
   ```bash
   ./scripts/gen_proto.sh
   ./scripts/build.sh debug && ./scripts/test.sh debug
   ./scripts/build.sh asan && ./scripts/test.sh asan
   ./scripts/build.sh tsan && ./scripts/test.sh tsan
   ./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug && ./scripts/lint_cpp.sh
   ./scripts/build.sh wasm
   ./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit
   ```
   - **Expected:**
     - `gen_proto.sh` completes offline with zero diff drift.
     - All native presets (`debug`, `asan`, `tsan`, `clang-debug`) and `wasm` build cleanly with zero compiler warnings (`-Wall -Wextra -Werror`) and zero sanitizer findings.
     - All C++23 Catch2 suites pass (including `config`, `transport`, `app`, and base-lib smoke tests).
     - `lint_cpp.sh` (`clang-format` + `clang-tidy --warnings-as-errors='*'`) and `lint_ui.sh` (`biome check` + strict `tsc --noEmit`) pass with zero warnings/errors.
     - `test_ui.sh unit` passes all Vitest unit suites (including `smoke.test.ts` and `pwa_shell.test.ts`).

2. [ ] **Live `lift-lab-server` serving `GET /health`, `GET /config/ui`, static `ui/dist/`, and `/ws` ping/pong:**
   Start the live server in one terminal (claims `lift-lab-api` on `127.0.0.1:20600` via `portmap`):
   ```bash
   ./scripts/dev_server.sh
   ```
   *(For automated Gate-4A runs that must not mutate `~/.portmap/registry.json`, isolate the portmap registry: `PORTMAP_HOME="$(mktemp -d)" LIFT_LAB_PORT=20600 ./scripts/dev_server.sh`.)*

   In a second terminal (from the `lift-lab` root), verify all HTTP endpoints and WebSocket `/ws` ping/pong:
   ```bash
   curl -fsS http://127.0.0.1:20600/health | jq .
   curl -fsS http://127.0.0.1:20600/config/ui | jq .
   curl -fsSI http://127.0.0.1:20600/ | head -n 5
   curl -fsS http://127.0.0.1:20600/manifest.webmanifest | jq '{name, short_name, display, start_url}'
   curl -fsS http://127.0.0.1:20600/sw.js | grep -F 'lift-lab-shell-v1'
   WS_DOCKER_ARGS="--network=host" "$WS_ROOT/ws-workspaces/cpp23-web/run.sh" 'node -e "
     const ws = new WebSocket(\"ws://127.0.0.1:20600/ws\");
     ws.addEventListener(\"open\", () => ws.send(\"ping\"));
     ws.addEventListener(\"message\", (ev) => { console.log(\"WS reply:\", ev.data); ws.close(); });
     ws.addEventListener(\"error\", (err) => { console.error(err); process.exit(1); });
   "'
   ```
   - **Expected:**
     - `GET /health` returns HTTP `200` JSON with healthy status.
     - `GET /config/ui` returns HTTP `200` JSON matching the exact schema (`schema_version: 1`, `offline_cache_version: "lift-lab-shell-v1"`, `features: { offline_pwa, live_ws_sync, adaptive_micro_policy }`).
     - `GET /`, `GET /manifest.webmanifest`, and `GET /sw.js` return HTTP `200` serving the compiled `ui/dist/` PWA shell.
     - WebSocket `ws://127.0.0.1:20600/ws` responds cleanly to `"ping"` (e.g. `"pong"`).

3. [ ] **Fail-loud unknown-key check on `config/ui.json` (C++ server & UI contract):**
   Confirm the C++ `config` loader refuses to start when an unknown key is present in a temporary config copy (never mutating tracked `config/app.json` or `config/ui.json`):
   ```bash
   (
     tmp_cfg="$(mktemp -d)"
     trap 'rm -rf "$tmp_cfg"' EXIT
     jq '. + {"rogue_key": true}' config/ui.json > "$tmp_cfg/ui.json"
     jq '.ui_config_path = "/tmp/cfg/ui.json"' config/app.json > "$tmp_cfg/app.json"
     if WS_DOCKER_ARGS="-v ${tmp_cfg}:/tmp/cfg:ro" "$WS_ROOT/ws-workspaces/cpp23-web/run.sh" \
       "LIFT_LAB_PORT=0 ./build/debug/lift-lab-server --config /tmp/cfg/app.json" 2>&1; then
       echo "FAIL: server accepted unknown key" && exit 1
     else
       echo "OK: server rejected unknown key loudly"
     fi
   )
   ```
   - **Expected:** Server exits non-zero immediately with a clear error naming `rogue_key` (`OK: server rejected unknown key loudly`). UI-side fail-loud banner (`[data-testid="config-error-banner"]`) is additionally asserted by Playwright in step 4.

4. [ ] **PWA Service Worker registration, Dexie v1 persistence & Airplane-Mode offline boot (Playwright E2E):**
   With `./scripts/dev_server.sh` still running on `127.0.0.1:20600`, run the full Playwright E2E suite (both `desktop-chromium` `1440×900` and `mobile-chromium` `390×844`):
   ```bash
   WS_DOCKER_ARGS="--network=host -e PLAYWRIGHT_BASE_URL=http://127.0.0.1:20600" ./scripts/test_ui.sh e2e
   ```
   - **Expected:**
     - All Playwright tests pass on both `desktop-chromium` (`1440×900`) and `mobile-chromium` (`390×844`):
       1. Online boot loads `/config/ui`, registers & activates `/sw.js` (`lift-lab-shell-v1`), toggles Dark → Light and `kg` → `lb` persisted into Dexie v1 (`lift-lab-db`), switches context to **Airplane Mode** (`setOffline(true)`), reloads cleanly in `< 1500 ms` with `Offline` badge, persisted `light` / `lb` intact, working offline route navigation, zero console errors, and zero uncaught page errors.
       2. Zero horizontal overflow (`scrollWidth <= clientWidth`) in Light & Dark themes on both Desktop and Phone, plus `≥ 44×44 px` touch targets on all mobile nav links and header toggles.
       3. Intercepting `/config/ui` with `"rogue_key": true` renders the fail-loud `[data-testid="config-error-banner"]` (`role="alert"`) naming `UnknownConfigKey` and `rogue_key`.
   - Stop `./scripts/dev_server.sh` with `Ctrl-C` before binding port `20600` in step 5 (and restart it for Pillar 2 interactive checks).

5. [ ] **Slim `deploy/Dockerfile.runtime` packaging real `lift-lab-server` + `config/` + `ui/dist/`:**
   ```bash
   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:gate4-s03 .
   docker run --rm --memory 512m --entrypoint /bin/sh lift-lab-runtime:gate4-s03 -c \
     'id; for b in g++ clang++ cmake node pnpm emcc; do command -v "$b" && exit 1 || true; done; test -x /app/bin/lift-lab-server && test -f /app/config/app.json && test -f /app/config/ui.json && test -f /app/ui/dist/index.html && test -f /app/ui/dist/sw.js && echo "Runtime binary, config & assets OK"'
   docker run -d --rm --memory 512m --name lift-lab-gate4-s03 -p 127.0.0.1:20600:8080 lift-lab-runtime:gate4-s03
   sleep 1
   curl -fsS http://127.0.0.1:20600/health | jq .
   curl -fsS http://127.0.0.1:20600/config/ui | jq '{schema_version, offline_cache_version, app_name}'
   curl -fsSI http://127.0.0.1:20600/ | head -n 5
   docker stop lift-lab-gate4-s03
   ```
   - **Expected:** Runtime image builds cleanly with FetchContent + pnpm lockfile, runs as non-root `liftlab`, carries the real compiled `/app/bin/lift-lab-server` binary + `/app/config/` + `/app/ui/dist/` PWA assets, contains zero build toolchains, and serves live `/health`, `/config/ui`, and `/` over HTTP `200`.

---

## Pillar 2 — Visuals & Layout

6. [ ] **Desktop (`1440×900`) & Phone (`390×844`) Light & Dark interactive review:**
   Start `./scripts/dev_server.sh` (serving `http://127.0.0.1:20600`).
   - **Local workstation:** open `http://127.0.0.1:20600` directly in Chrome/Chromium.
   - **Remote SSH dev host:** establish the port-forward tunnel from your laptop per `docs/user/ssh-port-forwarding.md` (e.g., `ssh -N lift-lab-dev`), then open `http://127.0.0.1:20600`.
   - Verify in Browser DevTools:
     - **Desktop (`1440×900`)** in both **Dark** and **Light** themes: sticky top navigation renders cleanly, all three telemetry cards (PWA Service Worker, Dexie v1 Local Store, Runtime `/config/ui`) align without wrapping distortion, keyboard `Tab` focus rings are clearly visible, and contrast meets WCAG 2.2 AA.
     - **Phone (`390×844`)** in both **Dark** and **Light** themes: compact header + bottom tab bar render with zero horizontal overflow, all 6 bottom-nav links and header `kg`/`lb` + theme buttons meet `≥ 44×44 px` touch targets, and the bottom nav never obscures scrollable content.
     - **Manual Airplane Mode check:** in DevTools → Application → Service Workers verify `/sw.js` is `activated and is running` with cache `lift-lab-shell-v1`, check **Offline** in DevTools → Network, toggle theme/unit, reload the page, and confirm instant offline boot with `Offline • Cached Config` badge and zero console errors.

---

## Pillar 3 — Performance & Footprint Budgets

7. [ ] **Frontend static bundle budget (`≤ 500 KiB`), hidden sourcemaps & cold offline boot (`< 1500 ms`):**
   ```bash
   ./scripts/build_ui.sh
   ls -lh ui/dist/assets/*.js.map && ! grep -q "sourceMappingURL" ui/dist/assets/*.js && echo "Hidden sourcemap OK"
   ```
   - **Expected:**
     - Gzipped `ui/dist/` total (HTML + CSS + JS including `sw.js`) stays `≤ 500 KiB` (`512,000` bytes).
     - Content-hashed assets live under `ui/dist/assets/`, hidden `.js.map` exists, and zero `sourceMappingURL` markers leak into shipped `.js` (`Hidden sourcemap OK`).
     - Cold offline PWA reload measured in Playwright step 4 finishes in `< 1500 ms` CI ceiling (local target `< 500 ms`).

8. [ ] **Slim runtime container footprint (`< 250 MB`) & unit/E2E test timing realism:**
   ```bash
   docker images lift-lab-runtime:gate4-s03 --format '{{.Repository}}:{{.Tag}}  {{.Size}}'
   ./scripts/test.sh debug && ./scripts/test_ui.sh unit
   ```
   - **Expected:**
     - `lift-lab-runtime:gate4-s03` size is `< 250 MB` with zero compilers installed.
     - C++ Catch2 tests finish well under `5 s` per test (`≤ 5 s` timeout ceiling), Vitest unit tests finish in `< 1 s` (`≤ 5 s` timeout ceiling), and Playwright E2E completes cleanly within the `60 s` spec timeout ceiling.
   - *(Cleanup optional after verification: `docker rmi lift-lab-runtime:gate4-s03`.)*
