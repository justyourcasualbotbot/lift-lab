# Stage `0.1` User-Test Checklist (Gate 4)

- **Stage:** `0.1` — Workspace Container, Repo Bootstrap, Build Tooling & Protobuf Pipeline
- **Precondition:** Stage `0.1` Gates 1–3 passed (`b44002e` on `dev`).
- **Execution Order:** **Gate 4A** (Testing Sub-Agent first, after lead token-check go-ahead) → **Gate 4B** (Lead verification & sign-off before Stage `0.2`).

---

## Pillar 1 — Functionality

1. [ ] **Workspace container isolation & non-root execution:**
   - Run `$WS_ROOT/ws-workspaces/cpp23-web/run.sh "id && g++ --version | head -1 && clang++ --version | head -1 && cmake --version | head -1 && emcc --version | head -1 && buf --version && node --version && pnpm --version"`
   - **Expected:** Runs as host UID:GID (non-root), prints GCC 15+, Clang 21+, CMake 4+, Emscripten 7+, `buf`, Node 24 LTS, `pnpm` 12+; zero host package writes.
2. [ ] **Canonical C++23 build, test & lint wrappers (host trampoline):**
   - Run `./scripts/build.sh debug && ./scripts/test.sh debug && ./scripts/build.sh wasm && ./scripts/lint_cpp.sh`
   - **Expected:** Auto-delegates into `ws-workspaces-cpp23-web`, builds with zero warnings under `-Wall -Wextra -Werror`, passes `1/1` Catch2 smoke test, builds `liblift_lab_smoke.a` under Emscripten, and passes `clang-format` + `clang-tidy`.
3. [ ] **Offline deterministic Protobuf generation:**
   - Run `WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh && git status --porcelain`
   - **Expected:** `buf lint` clean, C++ & TS bindings regenerate completely offline, `docs/api_projection.md` is byte-identical (`git status --porcelain` empty).
4. [ ] **Frontend scaffold, Biome import boundary, unit tests & dev server `portmap` lifecycle:**
   - Run `./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit && ./scripts/test_wasm_parity.sh`
   - Start `./scripts/dev_ui.sh` under isolated `PORTMAP_HOME=$(mktemp -d)` and verify HTTP `200` on `http://127.0.0.1:20610`, then stop with `SIGTERM` and verify `portmap list` shows no leaked live claim.
   - **Expected:** Biome + strict `tsc --noEmit` clean, `2/2` Vitest pass, dev server responds `200` on `20610` and releases cleanly on exit.
5. [ ] **Runtime container & Caddy LAN config hygiene:**
   - Run `docker compose -f deploy/compose.yaml config >/dev/null` and `docker build -f deploy/Dockerfile.runtime -t lift-lab-runtime:gate4 .`
   - Verify `docker run --rm --entrypoint /bin/sh lift-lab-runtime:gate4 -c 'id; for b in g++ clang++ cmake node pnpm emcc; do command -v $b && exit 1 || true; done; test -f /app/ui/dist/index.html'`
   - **Expected:** Compose config valid; runtime container runs as non-root `liftlab`, carries `/app/ui/dist/index.html`, and contains zero build compilers/toolchains.

---

## Pillar 2 — Visuals & Layout *(Initial UI Scaffold Smoke)*

6. [ ] **Desktop (`1440×900`) & Mobile (`390×844`) scaffold render (Light & Dark):**
   - Open `http://127.0.0.1:20610` (while `dev_ui.sh` runs) in headless Playwright or browser at `1440×900` and `390×844` in both Light and Dark color schemes.
   - **Expected:** App shell renders cleanly with zero console errors, zero uncaught page errors, and zero horizontal overflow (`scrollWidth <= clientWidth`).

---

## Pillar 3 — Performance & Footprint Budgets

7. [ ] **Frontend static bundle budget:**
   - Check output of `./scripts/build_ui.sh`.
   - **Expected:** Gzipped `ui/dist/` total `≤ 500 KiB` (current baseline `~69.2 KiB`), content-hashed assets, hidden `.js.map` with no `sourceMappingURL` in shipped `.js`.
8. [ ] **Runtime container footprint & test timing:**
   - Check `docker images lift-lab-runtime:gate4 --format '{{.Size}}'` and verify fast-gate unit tests finish well within timeout ceilings (`≤ 5 s`/test).
   - **Expected:** Slim runtime image (`< 250 MB`), zero timeout warnings.
