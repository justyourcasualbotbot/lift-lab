# Stage 1.2 User Test Checklist — Backend Persistence, Catalog/Program Systems & HTTP/Protobuf Wiring

- **Stage ID:** `1.2`
- **Scope:**
  - `persistence` C++23 system (`migrations/0001_initial.sql`, SQLite WAL, append-only triggers, `user_id` tenant scoping, 1-year storage/latency budget tests)
  - `catalog_program` C++23 system (`config/master_exercises_seed.json`, 14 muscle groups / 32 master exercises, benchmark eligibility, default `EquipmentSetupProfile` auto-population, mesocycle phase progression, planned balance preview)
  - 4-artifact `App` wiring (`config` → `persistence` → `catalog_program` → `transport`) and all 12 `/api/v1/*` HTTP/Protobuf (+ ProtoJSON) endpoints
  - Full-app integration suite (`tests/cpp/phase1_integration_test.cpp`, CTest label `integration`)
  - Minimal runtime container (`deploy/Dockerfile.runtime`) with `/app/migrations` and live `/health` + `/api/v1/*` verification
- **Gate Coverage:** Gate 4 (User Verification across Pillars 1–3) + Gate-4A Cold-Consumer CLI Sandbox note per `docs/testing_spec.md` §6.

---

## Prerequisites & Setup

1. Run all commands from the `lift-lab` repository root.
2. Ensure Docker is running and the pinned `ws-workspaces-cpp23-web:latest` image is available.
3. Export `WS_ROOT` with a safe default if your shared workspace libraries live outside the default path.

```bash
# Confirm repository root, Docker availability, and workspace environment
pwd
export WS_ROOT="${WS_ROOT:-$HOME/ws}"
docker info --format 'Docker Server: {{.ServerVersion}}'
ls -la scripts/gen_proto.sh scripts/build.sh scripts/test.sh scripts/lint_cpp.sh deploy/Dockerfile.runtime
```

---

## Pillar 1 — Builds, Schema Freshness, Static Analysis & 4-Artifact Boundary

### 1.1 Dependency Manifest Validation & Offline Protobuf Freshness

```bash
python3 - <<'PY'
import json, pathlib
import jsonschema

schema = json.loads(pathlib.Path("schemas/deps.schema.json").read_text(encoding="utf-8"))
deps = json.loads(pathlib.Path("deps.json").read_text(encoding="utf-8"))
jsonschema.validate(deps, schema)
print("deps.json VALID (system packages:", ", ".join(deps["third_party"]["system_packages"].keys()), ")")
PY

WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh
```

**Expected:**
- [ ] `deps.json VALID` prints with `Catch2`, `nlohmann_json`, `Boost`, `SQLite3`, and `Protobuf` pinned.
- [ ] Offline `gen_proto.sh` exits `0` (`buf lint`, C++ `libprotobuf` smoke check, TS `tsc --noEmit`) with zero unintended diff.

### 1.2 Debug, WASM, Sanitizers (`asan`, `tsan`), Clang Cross-Check & C++ Lint

```bash
./scripts/build.sh debug && ./scripts/test.sh debug
./scripts/build.sh asan && ./scripts/test.sh asan
./scripts/build.sh tsan && ./scripts/test.sh tsan
./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug
./scripts/build.sh wasm
./scripts/lint_cpp.sh
```

**Expected:**
- [ ] All five CMake presets configure and build with `0` warnings under `-Wall -Wextra -Werror`.
- [ ] Configure-time check confirms `lift_lab_user_api` does NOT expose `src/` in `INTERFACE_INCLUDE_DIRECTORIES`, and `app/main.cpp` links ONLY `lift_lab::user_api`.
- [ ] `debug`, `asan` (ASan + UBSan), `tsan` (ThreadSanitizer), and `clang-debug` pass `100%` of Catch2 tests with `0` leaks, `0` UB reports, and `0` data races.
- [ ] `wasm` builds pure zero-I/O `liblift_core.a` cleanly (skipping native SQLite/Boost/Protobuf targets).
- [ ] `lint_cpp.sh` exits `0` (`clang-format --dry-run --Werror` and `clang-tidy --warnings-as-errors='*'`).

---

## Pillar 2 — Backend Systems, Domain Invariants & Full-App Integration Budgets

### 2.1 Targeted Integration Suite (`./scripts/test.sh integration`)

```bash
./scripts/test.sh integration
```

**Expected:**
- [ ] Runs `lift_lab_phase1_integration_test` (`LABELS "integration"`) against a live `lift_lab::App` (`ConfigSystem` + SQLite WAL `PersistenceSystem` + `CatalogProgramSystem` + Boost.Beast `TransportSystem` on ephemeral port `0`).
- [ ] `GET /health` reports `healthy_systems == 4`, `degraded_systems == 0`.
- [ ] `GET /api/v1/registry/muscle-groups` returns all `14` seeded muscle groups (binary Protobuf and ProtoJSON); `GET /api/v1/registry/exercises` returns all `32` seeded master exercises.
- [ ] `POST /api/v1/registry/exercises/master` returns `201 Created`; duplicate/mutation returns `409 Conflict` with `CatalogApiErrorResponse`.
- [ ] `PUT /api/v1/registry/exercises/overlay` archives/customizes an exercise; `POST /api/v1/profiles/equipment` saves a default `EquipmentSetupProfile`; `PUT /api/v1/notes/pinned` + `POST /api/v1/notes/pinned/{id}/dismiss` persist and dismiss notes.
- [ ] `POST /api/v1/programs` auto-populates the default `EquipmentSetupProfile`, preserves omitted `starting_weight_kg`, returns non-empty `planned_balance`, and persists across full `App::stop()` → `App::start()` on the same SQLite database.
- [ ] Invalid benchmark slots (`is_benchmark = true` on ineligible exercise, non-`STANDARD` structure, or `DROPSET` intensifier) fail loud with `422 Unprocessable Entity` and populated `field_errors`.
- [ ] `POST /api/v1/programs/{id}/mesocycles/{meso_id}/advance` advances `INITIAL → INTENSE` (`200 OK`) and rejects invalid skip `INTENSE → BENCHMARK` (`422`).
- [ ] `POST /api/v1/programs/preview-balance` computes balance without persisting (`GET` returns `404`).
- [ ] `X-Correlation-Id` is echoed verbatim on responses and populated in `error.request_id`; cross-tenant `user_id` spoofing is rejected with `403 Forbidden`; oversized payloads fail with `413 Payload Too Large`.

### 2.2 Persistence 1-Year Volume & Latency Budgets + Catalog Standalone Suites

```bash
./scripts/test.sh debug -R "[Pp]ersistence|[Cc]atalog|^App |MasterExercise|ProgramExerciseSlot|PerformedSet|ScheduleAdjustment|^Full Program|^Metrics|[Bb]alance"
```

**Expected:**
- [ ] `persistence` 1-year synthetic load (200 sessions / 4,000 sets) stays well under the `<= 30 MB` CI footprint cap (`< 15 MB` target) and `< 150 ms` CI window-query ceiling (`< 50 ms` target).
- [ ] `catalog_program` standalone tests run with zero `PersistenceSystem` / SQLite linkage.
- [ ] Stage `1.1` carry-forward: all `lift_core` domain validator, metric, and balance tests pass.

---

## Pillar 3 — Runtime Container Live Boot & Manual API Probes

### 3.1 Build & Boot Slim Runtime Image (`deploy/Dockerfile.runtime`)

```bash
RUNTIME_TAG="lift-lab-runtime:stage-1-2-check"
RUNTIME_NAME="lift-lab-stage-1-2-probe"
RUNTIME_PORT="${LIFT_LAB_CHECK_PORT:-18080}"

~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t "${RUNTIME_TAG}" .
docker image inspect "${RUNTIME_TAG}" --format 'Image Size: {{.Size}} bytes'

docker run -d --rm --memory 512m --name "${RUNTIME_NAME}" \
  -p "127.0.0.1:${RUNTIME_PORT}:8080" \
  "${RUNTIME_TAG}"

# Wait briefly for SQLite migrations + master catalog seed + HTTP listener
sleep 1

# Verify /app/migrations exists inside the running container
docker exec "${RUNTIME_NAME}" ls -la /app/migrations

# Probe 1: /health reports 4 healthy systems and echoes X-Correlation-Id
curl -fsS -i -H "X-Correlation-Id: stage-1-2-health" \
  "http://127.0.0.1:${RUNTIME_PORT}/health"

# Probe 2: /api/v1/registry/muscle-groups (JSON mode for human inspection)
curl -fsS -H "Accept: application/json" -H "X-Correlation-Id: stage-1-2-mg" \
  "http://127.0.0.1:${RUNTIME_PORT}/api/v1/registry/muscle-groups" | python3 -m json.tool | head -n 30

# Probe 3: /api/v1/registry/exercises (binary Protobuf default Content-Type)
curl -fsS -D - -o /dev/null "http://127.0.0.1:${RUNTIME_PORT}/api/v1/registry/exercises"

# Probe 4: Cross-tenant spoof rejection (expect HTTP 403)
curl -sS -o /dev/null -w "Cross-tenant status: %{http_code}\n" \
  -H "Accept: application/json" \
  "http://127.0.0.1:${RUNTIME_PORT}/api/v1/programs?user_id=other_user"

# Cleanup temporary container & image tag
docker stop "${RUNTIME_NAME}"
docker rmi "${RUNTIME_TAG}"
```

**Expected:**
- [ ] Runtime image builds cleanly with `/app/migrations/0001_initial.sql` owned by `liftlab:liftlab`.
- [ ] `/health` returns HTTP `200`, `X-Correlation-Id: stage-1-2-health`, `"status":"ok"`, `"healthy_systems":4`, `"degraded_systems":0`.
- [ ] `/api/v1/registry/muscle-groups` with `Accept: application/json` returns HTTP `200` with all 14 seeded muscle groups.
- [ ] `/api/v1/registry/exercises` without `Accept` returns HTTP `200` with `Content-Type: application/x-protobuf` and non-zero `Content-Length`.
- [ ] `/api/v1/programs?user_id=other_user` returns `Cross-tenant status: 403`.
- [ ] Temporary container and image tag are cleanly removed after verification.

---

## Gate-4A Cold-Consumer CLI Sandbox Note (`docs/testing_spec.md` §6)

Because Stage `1.2` is a backend-only milestone (no Stage `1.3` Program Authoring UI yet), Gate-4A dispatches a **cold-consumer Testing Sub-Agent** given **only** the public contracts (`include/user/user_api.h`, `docs/api_projection.md`, `schemas/proto/*.proto`, `tmp/handoff/1.2.3.md`, and the running server / runtime image — zero internal `src/` access) to build a throwaway CLI sandbox under gitignored `tmp/sandbox/stage_1_2/`:
1. A runnable **CLI simulator** (`--demo` + interactive mode) exercising the live `/api/v1/*` binary Protobuf and ProtoJSON endpoints (list seeded catalog, append master exercise, save default equipment setup profile, create program with omitted `starting_weight_kg`, trigger a `422` benchmark eligibility error with field-level details, advance mesocycle phase, and verify `403` tenant isolation).
2. A **Cold-Consumer Audit** in `tmp/handoff/gate4_stage_1_2.md` documenting any route, wire-format, or error-envelope friction encountered without reading `src/`.

---

## Sign-off Evidence

- [ ] Pillar 1: `deps.json` valid, offline `gen_proto.sh` clean, all 5 presets (`debug`, `asan`, `tsan`, `clang-debug`, `wasm`) + `lint_cpp.sh` green.
- [ ] Pillar 2: `scripts/test.sh integration` green + `persistence` 1-year budget & `catalog_program` / `lift_core` suites green.
- [ ] Pillar 3: Slim runtime container boots cleanly with `/app/migrations`, passes live `/health` (`healthy_systems: 4`) and `/api/v1/*` probes, and cleans up.
- [ ] Gate 4A: Cold-consumer CLI sandbox executed under `tmp/sandbox/stage_1_2/` and audit recorded in `tmp/handoff/gate4_stage_1_2.md`.
- [ ] Gate 4B: Lead confirmation and Stage `1.2` closure sign-off.
