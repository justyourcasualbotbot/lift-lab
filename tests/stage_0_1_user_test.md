# Stage `0.1` User-Test Checklist (Gate 4)

- **Stage:** `0.1` — Workspace Container, Repo Bootstrap, Build Tooling & Protobuf Pipeline
- **Precondition:** Stage `0.1` Gates 1–3 passed (`b44002e` on `dev`).
- **Execution Order:** **Gate 4A** (Testing Sub-Agent first, after lead token-check go-ahead) → **Gate 4B** (Lead verification & sign-off before Stage `0.2`).

---

## Prerequisites & Setup *(Run First from the `lift-lab` Project Root)*

Run all commands below from your `lift-lab` repository root (the directory containing `CMakeLists.txt` and `scripts/`).

1. **Set and verify `WS_ROOT`** *(the shared workspace root outside this repo — defaults to `$HOME/ws`)*:
   ```bash
   export WS_ROOT="${WS_ROOT:-$HOME/ws}"
   ls -l "$WS_ROOT/ws-workspaces/cpp23-web/run.sh"
   ```
   *If that path is not found on your machine, locate where `ws-workspaces/cpp23-web` lives and export its parent `ws` directory:*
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
   docker build -t ws-workspaces-cpp23-web:latest "$WS_ROOT/ws-workspaces/cpp23-web"
   ```
3. **Verify `portmap` reservations** *(optional read-only check; live test below uses an isolated temp `PORTMAP_HOME` so your real registry is untouched)*:
   ```bash
   ./scripts/portmap.sh list
   ```
   *Expected:* `lift-lab-https` (`20643`), `lift-lab-api` (`20600`), and `lift-lab-dev-ui` (`20610`) appear as `reserved` / `static`.

---

## Pillar 1 — Functionality

1. [ ] **Workspace container isolation & non-root execution:**
   ```bash
   "${WS_ROOT:-$HOME/ws}/ws-workspaces/cpp23-web/run.sh" \
     "id && g++ --version | head -1 && clang++ --version | head -1 && cmake --version | head -1 && emcc --version | head -1 && buf --version && node --version && pnpm --version"
   ```
   - **Expected:** Runs as your host UID:GID (non-root), prints GCC 15+, Clang 21+, CMake 4+, Emscripten 7+, `buf`, Node 24 LTS, and `pnpm` 12+; zero host package writes.

2. [ ] **Canonical C++23 build, test & lint wrappers (host trampoline):**
   ```bash
   ./scripts/build.sh debug && ./scripts/test.sh debug && ./scripts/build.sh wasm && ./scripts/lint_cpp.sh
   ```
   - **Expected:** Auto-delegates into `ws-workspaces-cpp23-web`, builds with zero warnings under `-Wall -Wextra -Werror`, passes `1/1` Catch2 smoke test, builds `build/wasm/liblift_lab_smoke.a` under Emscripten, and passes `clang-format` + `clang-tidy`.

3. [ ] **Offline deterministic Protobuf generation:**
   ```bash
   WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh && git status --porcelain
   ```
   - **Expected:** `buf lint` clean, C++ & TS bindings regenerate completely offline, `docs/api_projection.md` is byte-identical (`git status --porcelain` outputs nothing).

4. [ ] **Frontend scaffold, Biome import boundary, unit tests & dev server `portmap` lifecycle:**
   ```bash
   ./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit && ./scripts/test_wasm_parity.sh
   ```
   Then verify `dev_ui.sh` binds `127.0.0.1:20610` under an isolated temporary `PORTMAP_HOME` (never touching `~/.portmap/registry.json`) and releases cleanly on `SIGTERM`:
   ```bash
   TMP_PM="$(mktemp -d)"
   PORTMAP_HOME="$TMP_PM" ./scripts/dev_ui.sh >/tmp/lift-lab-dev-ui.log 2>&1 &
   DEV_PID=$!
   for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:20610 >/dev/null 2>&1 && break; sleep 0.5; done
   curl -fsSI http://127.0.0.1:20610 | head -1
   kill -TERM "$DEV_PID"; wait "$DEV_PID" 2>/dev/null || true
   PORTMAP_HOME="$TMP_PM" ./scripts/portmap.sh list
   rm -rf "$TMP_PM" /tmp/lift-lab-dev-ui.log
   ```
   - **Expected:** Biome + strict `tsc --noEmit` clean, `2/2` Vitest pass, `curl` returns `HTTP/1.1 200 OK`, and the isolated `portmap list` prints `no claims` after `SIGTERM`.

5. [ ] **Runtime container & Caddy LAN config hygiene:**
   ```bash
   docker compose -f deploy/compose.yaml config >/dev/null && echo "Compose OK"
   docker build -f deploy/Dockerfile.runtime -t lift-lab-runtime:gate4 .
   docker run --rm --entrypoint /bin/sh lift-lab-runtime:gate4 -c \
     'id; for b in g++ clang++ cmake node pnpm emcc; do command -v "$b" && exit 1 || true; done; test -f /app/ui/dist/index.html && echo "Runtime hygiene OK"'
   ```
   - **Expected:** `Compose OK`; runtime container runs as non-root `liftlab`, carries `/app/ui/dist/index.html`, and contains zero build compilers/toolchains (`Runtime hygiene OK`).

---

## Pillar 2 — Visuals & Layout *(Initial UI Scaffold Smoke)*

6. [ ] **Desktop (`1440×900`) & Mobile (`390×844`) scaffold render (Light & Dark):**
   - *Option A — Local machine browser (on the same machine running `lift-lab`):*
     Start `./scripts/dev_ui.sh` in a separate terminal, open `http://127.0.0.1:20610` in your browser, inspect Desktop (`1440×900`) and Mobile (`390×844`) in both Light and Dark color schemes, then stop `dev_ui.sh` with `Ctrl-C`.
   - *Option B — Over SSH with port forwarding (when `lift-lab` is on a remote host; full guide in `docs/user/ssh-port-forwarding.md`):*
     1. On the **remote host** (from the `lift-lab` project root), start the dev server:
        ```bash
        ./scripts/dev_ui.sh
        ```
        *(Listens on remote `127.0.0.1:20610`, claim `lift-lab-dev-ui`.)*
     2. On your **local workstation**, use `portmap` to pick and claim a free local port and open the SSH tunnel:
        ```bash
        REMOTE_HOST="<user>@<remote-host>"
        LOCAL_PORT="$(portmap check --port auto --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["port"])')"
        TUNNEL_CMD="ssh -N -L ${LOCAL_PORT}:127.0.0.1:20610 ${REMOTE_HOST}"
        portmap tunnel --app lift-lab-dev-ui-tunnel --local-port "$LOCAL_PORT" --pid $$ \
          --purpose "SSH tunnel to lift-lab dev UI" --command "$TUNNEL_CMD"
        echo "Open in local browser: http://127.0.0.1:${LOCAL_PORT}"
        trap 'portmap release --app lift-lab-dev-ui-tunnel >/dev/null 2>&1 || true' EXIT INT TERM
        $TUNNEL_CMD
        ```
     3. Open `http://127.0.0.1:<LOCAL_PORT>` in your local browser, toggle DevTools Device Toolbar (`1440×900` Desktop and `390×844` Mobile) and Light/Dark `prefers-color-scheme`, then press `Ctrl-C` on both the SSH tunnel and remote `dev_ui.sh`.
   - *Option C — Automated headless option (Playwright inside `ws-workspaces-cpp23-web`):*
     Start `dev_ui.sh` under isolated `PORTMAP_HOME` as in Item 4, open `http://127.0.0.1:20610` with `WS_DOCKER_ARGS="--network=host"` via Playwright Chromium across `1440×900` and `390×844` in both `light` and `dark`, then stop `dev_ui.sh`.
   - **Expected:** App shell renders cleanly with zero console errors, zero uncaught page errors, and zero horizontal overflow (`scrollWidth <= clientWidth`).

---

## Pillar 3 — Performance & Footprint Budgets

7. [ ] **Frontend static bundle budget & hidden sourcemaps:**
   ```bash
   ./scripts/build_ui.sh
   ls -lh ui/dist/assets/*.js.map && ! grep -q "sourceMappingURL" ui/dist/assets/*.js && echo "Hidden sourcemap OK"
   ```
   - **Expected:** Gzipped `ui/dist/` total `≤ 500 KiB` (baseline `~69.2 KiB`), content-hashed assets, hidden `.js.map` present with no `sourceMappingURL` in shipped `.js` (`Hidden sourcemap OK`).

8. [ ] **Runtime container footprint & test timing:**
   ```bash
   docker images lift-lab-runtime:gate4 --format '{{.Repository}}:{{.Tag}}  {{.Size}}'
   ./scripts/test.sh debug && ./scripts/test_ui.sh unit
   ```
   - **Expected:** Slim runtime image (`< 250 MB`, baseline `~173 MB`), unit tests finish well within timeout ceilings (`≤ 5 s`/test, zero timeout warnings).
