# Stage `1.3` User-Test Checklist (Gate 4 — Phase 1 Gate)

- **Stage:** `1.3` — Desktop Authoring UI (`/registry`, `/programs`, `/programs/$programId`), Shared TS Protobuf Client & Dexie Read-Through Cache, Live Muscle-Group Balance Preview, and Playwright L3 E2E (**Phase 1 Gate**)
- **Precondition:** Stage `1.3` Gates 1–3 passed on `dev`:
  - Shared TS binary Protobuf client (`ui/src/api/client.ts` — sole module importing `@/generated/proto/*`), `catalogErrorDisplayMap` with mandatory fallback arm, Dexie v1 read-through snapshot cache, and Zustand `catalogStore`.
  - Desktop `/registry` view (two-tier append-only master catalog + user overlays, collapsed-by-default Equipment Setup Profiles & pinned notes, inline Custom Exercise form).
  - Desktop `/programs` & `/programs/$programId` Program & Mesocycle Builder (muscle-group-first exercise picker, auto-populated collapsed setup profiles, warm-ups, structural types & superset grouping, strictly optional `startingWeightKg`, benchmark eligibility guardrails, mesocycle phase progression, and custom Tailwind/SVG `MuscleBalanceStrip`).
  - Full Phase 1 C++23 stack (`lift_core` native + WASM, `persistence` SQLite WAL, `catalog_program`, `transport` 12 `/api/v1/*` binary Protobuf endpoints) + slim `deploy/Dockerfile.runtime`.
- **Execution Order:** **Gate 4A** (Testing Sub-Agent verification) → **Gate 4B** (Lead visual/interactive verification & Phase 1 Gate sign-off before Phase 2).

---

## Prerequisites & Setup *(Run First from the `lift-lab` Project Root)*

Run all commands below from your `lift-lab` repository root (the directory containing `CMakeLists.txt`, `deps.json`, and `scripts/`).

1. **Set and verify `WS_ROOT`** *(defaults to `$HOME/ws`)*:
   ```bash
   export WS_ROOT="${WS_ROOT:-$HOME/ws}"
   ls -l "$WS_ROOT/ws-workspaces/cpp23-web/run.sh" "$WS_ROOT/ws-tools/sync.sh"
   ```
2. **Verify Docker daemon and pinned workspace image:**
   ```bash
   docker info >/dev/null && docker image inspect ws-workspaces-cpp23-web:latest >/dev/null && echo "Workspace image OK"
   ```
3. **Sync pinned `ws-base-libs` and inspect port reservations:**
   ```bash
   "$WS_ROOT/ws-tools/sync.sh" deps.json
   ./scripts/portmap.sh list
   ```
   *Expected:* All `ws-base-libs` repositories are current (exit `0`), and `portmap` shows no conflicts for `lift-lab-api` (`20600`), `lift-lab-dev-ui` (`20610`), and `lift-lab-https` (`20643`).

---

## Pillar 1 — Functionality & Phase 1 Full-Stack Regression

1. [ ] **Phase 1 full-stack regression (Protobuf codegen, C++23 multi-toolchain + WASM + integration, UI lint/build/unit tests):**
   *Gate 1–3 evidence:* these automated commands are recorded as Gate 1–3 results. Gate 4A focuses on live UX, the D22 multi-display checks, the runtime probe, and cold-reader docs, and does not blindly re-run Gate 1–3 suites. Run any heavy command locally through `~/skills/memory-guard/scripts/memguard run --need <11G|8G|4G> --`.
   ```bash
   WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh
   ./scripts/build.sh debug && ./scripts/test.sh debug
   ./scripts/build.sh asan && ./scripts/test.sh asan
   ./scripts/build.sh tsan && ./scripts/test.sh tsan
   ./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug && ./scripts/lint_cpp.sh
   ./scripts/build.sh wasm
   ./scripts/test.sh integration
   ./scripts/lint_ui.sh && ./scripts/build_ui.sh && ./scripts/test_ui.sh unit
   ```
   - **Expected:**
     - Offline `gen_proto.sh` passes (`buf lint`, C++ `libprotobuf`, TS `tsc`) with zero unintended diff.
     - All native C++23 presets (`debug`, `asan`, `tsan`, `clang-debug`) and `wasm` (`liblift_core.a`) compile cleanly with `0` warnings under `-Wall -Wextra -Werror` and pass `100%` of Catch2 suites (including `lift_lab_phase1_integration_test`).
     - `lint_cpp.sh` (`clang-format` + `clang-tidy --warnings-as-errors='*'`) passes with `0` warnings/errors.
     - `lint_ui.sh` (`biome check .` + strict `tsc --noEmit`) passes with `0` warnings/errors and confirms zero `@/generated/proto/**` imports anywhere in `ui/src/routes/**` or `ui/src/components/**`.
     - `test_ui.sh unit` passes all 5 Vitest suites (`smoke.test.ts`, `pwa_shell.test.ts`, `catalog_contract.test.ts`, `registry_view.test.tsx`, `program_builder.test.tsx` — 43 tests total).

2. [ ] **Live `lift-lab-server` + full Playwright L3 E2E suite (Desktop `1440×900` & Mobile `390×844`):**
   Start an isolated `lift-lab-server` against a fresh temporary SQLite directory (leaving tracked `data/` and host `~/.portmap/registry.json` untouched), then run the complete Playwright E2E suite (`phase0_offline_boot.spec.ts` + `phase1_desktop_authoring.spec.ts`):
   ```bash
   (
     set -euo pipefail
     E2E_PORT="${LIFT_LAB_E2E_PORT:-20691}"
     SRV_NAME="lift-lab-gate4-s13-$$"
     TMP_DATA="$(mktemp -d)"
     trap 'docker stop -t 2 "${SRV_NAME}" >/dev/null 2>&1 || true; rm -rf "${TMP_DATA}"' EXIT

     WS_DOCKER_ARGS="--name ${SRV_NAME} -p 127.0.0.1:${E2E_PORT}:${E2E_PORT} -v ${TMP_DATA}:/tmp/e2e-data -e LIFT_LAB_HOST=0.0.0.0 -e LIFT_LAB_PORT=${E2E_PORT} -e LIFT_LAB_DATA_DIR=/tmp/e2e-data" \
       "${WS_ROOT}/ws-workspaces/cpp23-web/run.sh" \
       "./build/debug/lift-lab-server --config config/app.json" > "${TMP_DATA}/server.log" 2>&1 &

     for _ in $(seq 1 40); do
       curl -fsS "http://127.0.0.1:${E2E_PORT}/health" >/dev/null 2>&1 && break
       sleep 0.25
     done
     curl -fsS "http://127.0.0.1:${E2E_PORT}/health" | jq .

     WS_DOCKER_ARGS="--network=host -e PLAYWRIGHT_BASE_URL=http://127.0.0.1:${E2E_PORT}" \
       ./scripts/test_ui.sh e2e
   )
   ```
   - **Expected:**
     - `GET /health` returns HTTP `200` with `healthy_systems: 5`, `degraded_systems: 0`.
     - All **12** Playwright L3 E2E tests pass across both `desktop-chromium` (`1440×900`) and `mobile-chromium` (`390×844`):
       - **Phase 0 carry-forward (`phase0_offline_boot.spec.ts`, 6 tests):** Service Worker activation (`lift-lab-shell-v1`), Dexie v1 preference persistence, Airplane-Mode cold boot `< 1500 ms`, Light/Dark overflow & touch target checks, fail-loud `/config/ui` unknown-key alert.
       - **Phase 1 desktop authoring (`phase1_desktop_authoring.spec.ts`, 6 tests):**
         1. `/registry` loads 14 seeded muscle groups & 32 master exercises over binary Protobuf; filters by muscle group & search; enforces append-only master Archive/Restore with zero Delete button; expands collapsed Equipment Setup Profile behind `Barbell Back Squat` and persists a default setup profile + user-scoped custom exercise across page reload.
         2. `/programs` & `/programs/$programId` creates a new program with Muscle-Group-First picker (`quads` → `Barbell Back Squat`), verifies auto-populated collapsed default setup profile, blank optional `startingWeightKg`, eligible `standard` Benchmark checkbox, live `MuscleBalanceStrip` server preview (`quads`, `glutes`), pessimistic SQLite save + reload persistence, and `Initial → Intense` mesocycle phase advancement persisted across reload.
         3. Light ↔ Dark visual layout checks on `/registry` and `/programs` confirm `0` console/page errors, `0` horizontal overflow, and `≥ 44 px` interactive target height.

3. [ ] **Slim runtime container (`deploy/Dockerfile.runtime`) Phase 1 full-stack probe:**
   ```bash
   RUNTIME_TAG="lift-lab-runtime:gate4-phase1"
   RUNTIME_NAME="lift-lab-gate4-phase1-probe"
   RUNTIME_PORT="${LIFT_LAB_CHECK_PORT:-18080}"

   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t "${RUNTIME_TAG}" .
   docker run --rm --memory 512m --entrypoint /bin/sh "${RUNTIME_TAG}" -c \
     'id; for b in g++ clang++ cmake node pnpm emcc; do command -v "$b" && exit 1 || true; done; test -x /app/bin/lift-lab-server && test -f /app/migrations/0001_initial.sql && test -f /app/config/master_exercises_seed.json && test -f /app/ui/dist/index.html && test -f /app/ui/dist/sw.js && echo "Phase 1 runtime artifacts OK"'

   docker run -d --rm --memory 512m --name "${RUNTIME_NAME}" -p "127.0.0.1:${RUNTIME_PORT}:8080" "${RUNTIME_TAG}"
   sleep 1

   curl -fsS "http://127.0.0.1:${RUNTIME_PORT}/health" | jq .
   curl -fsS -H "Accept: application/json" "http://127.0.0.1:${RUNTIME_PORT}/api/v1/registry/muscle-groups" | jq '.muscleGroups | length'
   curl -fsS -D - -o /dev/null "http://127.0.0.1:${RUNTIME_PORT}/api/v1/registry/exercises"
   curl -fsSI "http://127.0.0.1:${RUNTIME_PORT}/registry" | head -n 5
   curl -fsSI "http://127.0.0.1:${RUNTIME_PORT}/programs" | head -n 5

   docker stop "${RUNTIME_NAME}"
   ```
   - **Expected:**
     - Runs as non-root `liftlab`, carries zero build toolchains, packages `/app/bin/lift-lab-server`, `/app/migrations/0001_initial.sql`, `/app/config/master_exercises_seed.json`, and `/app/ui/dist/`.
     - `/health` reports `5` healthy systems, `/api/v1/registry/muscle-groups` returns `14` groups, `/api/v1/registry/exercises` returns HTTP `200` `Content-Type: application/x-protobuf`, and SPA routes `/registry` and `/programs` return HTTP `200`.

---

## Pillar 2 — Visuals & Layout (Light & Dark WCAG 2.2 AA)

4. [ ] **Desktop (`1440×900`) & Phone (`390×844`) interactive authoring & theme review:**
   Start `./scripts/dev_server.sh` (serving `http://127.0.0.1:20600`; over SSH forward per `docs/user/ssh-port-forwarding.md`).
   - **`/registry` (Dark & Light at `1440×900` and `390×844`):**
     - Verify muscle-group filter pills wrap cleanly with zero horizontal overflow (`scrollWidth <= innerWidth`).
     - Confirm master lifts display `Master` badge + `Archive`/`Restore` (never `Delete`), and custom lifts display `Custom` badge.
     - Confirm Equipment Setup Profiles start collapsed behind each exercise name with a compact summary chip (`Default: … · 2.5 kg`) and expand cleanly into setup attributes, inline profile form, and pinned notes.
     - Confirm keyboard `Tab` focus rings are high-contrast and every button/input meets `≥ 44 px` height.
   - **`/programs` & `/programs/$programId` (Dark & Light at `1440×900` and `390×844`):**
     - Click `+ New Program`, add a Split Day, select a Muscle Group first and confirm the exercise dropdown filters strictly to active lifts in that muscle group.
     - Verify selecting an exercise with a saved default setup profile auto-populates the collapsed `Setup:` chip behind the exercise name without cluttering the slot row.
     - Test switching Structure to `Superset` (confirm `Superset Group ID` appears and pairs matching slots visually with a `Superset A · Paired (2)` badge) and switching Intensifier to `Dropset` (confirm `Mark as Benchmark Slot` disables with a clear explanation).
     - Leave `Starting Weight (kg)` blank and verify the `"Optional — leave blank for Session 1 calibration"` helper text.
     - Inspect the custom Tailwind/SVG `MuscleBalanceStrip`: confirm weekly hits (`Nx/wk`), effective sets (`tabular-nums-metric`), SVG progress bars, semantic status badges (`Under-trained`, `Optimal`, `Approaching Limit`, `Over-trained`), and concise guardrail reasons remain crisp and readable in both Dark and Light themes.
     - Save pessimistically, open `/programs/$programId`, reload the browser, and click `Advance to Intense` (`Initial → Intense → Deload → Benchmark → Initial`).
   - **D22 6-band multi-display spot-checks (`docs/testing_spec.md` §3.4.1; Light & Dark, `/registry`, `/programs`, `/programs/$programId`).** Check the min and max edge of each class and record a note per class. Classes `1, 2, 3a, 3b, 5` are required in Phase 1; full Class `4` parity arrives in Stage `5.2`, so record Class `4` findings as notes.
     - [ ] **1** Ultrawide: `1600×900`, `2560×1080`
     - [ ] **2** Standard desktop: `1280×720`, `1599×900`
     - [ ] **3a** Split / tablet landscape: `900×640`, `1279×800`
     - [ ] **3b** Tight split / portrait: `640×900`, `899×900`, `1080×1920`
     - [ ] **4** Mobile portrait: `360×800`, `639×900`
     - [ ] **5** Short-height landscape: `800×480`, `1280×500`
   - [ ] **Live continuous resize & orientation sweep:** with an unsaved program draft open, step `2560×1080 → 1600×900 → 1599×900 → 1280×720 → 1279×800 → 900×640 → 899×900 → 640×900 → 639×900 → 360×800`, then `390×844 ↔ 844×390` and `1080×1920 ↔ 1920×1080`. Expect zero overflow, no flicker, and intact draft state and focus. Note any findings.

5. [ ] **Deliverable Docs Cold-Reader Check (`README.md`, `docs/user/ssh-port-forwarding.md`):** following only these documents, a reader new to the project can build, start, reach (including over SSH), and stop the app. Record every missing, wrong, or unclear step.

---

## Pillar 3 — Performance & Footprint Budgets

6. [ ] **Frontend static bundle budget (`≤ 500 KiB` gzipped) & hidden sourcemaps:**
   ```bash
   ./scripts/build_ui.sh
   ls -lh ui/dist/assets/*.js.map && ! grep -q "sourceMappingURL" ui/dist/assets/*.js && echo "Hidden sourcemap OK"
   ```
   - **Expected:**
     - Total gzipped `ui/dist/` (`index.html` + `assets/*.css` + `assets/*.js` + `sw.js`) stays well below `500 KiB` (`512,000` bytes; Stage `1.3` baseline `~192 KiB`).
     - Hidden `.js.map` exists and zero `sourceMappingURL` markers leak into shipped `.js`.

7. [ ] **Runtime container footprint (`< 250 MB`) & L1/L2/L3 test timings:**
   ```bash
   docker images lift-lab-runtime:gate4-phase1 --format '{{.Repository}}:{{.Tag}}  {{.Size}}'
   ./scripts/test.sh debug -R "[Pp]ersistence|[Cc]atalog|^App |MasterExercise|ProgramExerciseSlot|PerformedSet|ScheduleAdjustment|^Full Program|^Metrics|[Bb]alance"
   ./scripts/test_ui.sh unit
   ```
   - **Expected:**
     - `lift-lab-runtime:gate4-phase1` size is `< 250 MB` with zero build toolchains installed.
     - SQLite 1-year persistence budget test stays `<= 30 MB` (`< 15 MB` target) and `< 150 ms` (`< 50 ms` target).
     - Vitest L1/L2 unit & component suite finishes in `< 1 s` (`≤ 5 s` ceiling); Playwright L3 E2E suite completes well within `60 s` (`~3 s` local); cold offline boot remains `< 1500 ms`.
   - *(Cleanup optional after verification: `docker rmi lift-lab-runtime:gate4-phase1`.)*

---

## Sign-off Evidence (Phase 1 Gate)

- [ ] **Pillar 1:** Offline `gen_proto.sh`, all 5 C++ presets (`debug`, `asan`, `tsan`, `clang-debug`, `wasm`), `lint_cpp.sh`, `test.sh integration`, `lint_ui.sh`, `build_ui.sh`, `test_ui.sh unit` (43 tests), live Playwright L3 E2E (12 tests across desktop + mobile), and slim runtime container probe all PASS.
- [ ] **Pillar 2:** Light & Dark visual/accessibility review at `1440×900` and `390×844` on `/registry`, `/programs`, and `/programs/$programId` passes with zero horizontal overflow and `≥ 44 px` interactive targets; D22 class spot-checks, resize/orientation sweep, and docs cold-reader check recorded.
- [ ] **Pillar 3:** Gzipped bundle `≤ 500 KiB`, hidden sourcemaps verified, runtime container `< 250 MB`, SQLite 1-year budget and L1/L2/L3 timings within budgets.
- [ ] **Gate 4A:** Testing Sub-Agent verification recorded.
- [ ] **Gate 4B:** Lead confirmation & **Phase 1 Gate** sign-off before Phase 2.
