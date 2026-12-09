# Stage 1.1 User Test Checklist — Canonical Protobuf Schemas & Pure `lift_core` Domain Library

- **Stage ID:** `1.1`
- **Scope:** `schemas/proto/domain.proto`, `schemas/proto/catalog_api.proto`, deterministic generated C++/TS projections + `docs/api_projection.md`, pure zero-I/O C++23 `lift_core` (`lift_lab::core`) native + Emscripten WASM builds, and Catch2 domain invariant tests (`tests/cpp/lift_core_domain_test.cpp`).
- **Gate Coverage:** Gate 4 (User Verification) + Gate-4A cold-consumer CLI sandbox note per `docs/testing_spec.md` §6.

---

## Prerequisites & Setup

1. Run all commands from the `lift-lab` repository root.
2. Ensure Docker is running and the `cpp23-web` workspace image is available for the canonical `./scripts/*` wrappers.
3. No server or browser is required for Stage `1.1` (pure schema + zero-I/O domain library stage).
4. Optional clean-room check: verify no host-specific absolute paths appear in committed files (`schemas/proto/`, `src/core/lift_core/`, `docs/api_projection.md`, `tests/cpp/lift_core_domain_test.cpp`).

```bash
# Confirm repository root and scripts are executable
ls -la scripts/gen_proto.sh scripts/build.sh scripts/test.sh scripts/lint_cpp.sh
```

---

## Pillar 1 — Canonical Protobuf Schemas & Offline Deterministic Codegen

### 1.1 Offline deterministic `gen_proto.sh` (double-run byte identity)

```bash
WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh
sha256sum docs/api_projection.md generated/cpp/*.pb.* ui/src/generated/proto/*_pb.ts > /tmp/stage_1_1_proto_run1.sha256

WS_DOCKER_ARGS="--network=none" ./scripts/gen_proto.sh
sha256sum -c /tmp/stage_1_1_proto_run1.sha256
```

**Expected:**
- Both offline runs exit `0` (`buf lint`, C++ `libprotobuf` smoke link/run, and TS `tsc --noEmit` all pass).
- `sha256sum -c` reports `OK` for every generated file and `docs/api_projection.md`.

### 1.2 Contract projection inspection (`docs/api_projection.md`)

- [ ] Confirm `schemas/proto/domain.proto` declares `package liftlab.v1;` with all 19 domain enums (each having `*_UNSPECIFIED = 0`) and 25 domain messages.
- [ ] Confirm `schemas/proto/catalog_api.proto` declares the registry and program/mesocycle authoring RPC message contracts plus `FieldValidationError` / `CatalogApiErrorResponse`.
- [ ] Confirm `docs/api_projection.md` reflects the exact current schema (zero manual edits; matches regenerated output).

---

## Pillar 2 — Pure Zero-I/O `lift_core` Across Native, WASM, Sanitizers & Lint

### 2.1 Native Debug Build & Full CTest Suite

```bash
./scripts/build.sh debug && ./scripts/test.sh debug
```

**Expected:**
- `src/core/lift_core/liblift_core.a` builds with `0` warnings.
- All CTest tests pass (`100% tests passed`), including every `lift_lab_lift_core_domain_test` case.

### 2.2 Emscripten WASM Build (`liblift_core.a` zero-I/O proof)

```bash
./scripts/build.sh wasm
ls -lh build/wasm/src/core/lift_core/liblift_core.a
```

**Expected:**
- Exits `0` with `0` warnings under Emscripten 7.0.1.
- Confirms `lift_core` links ONLY `ws::error` + C++23 stdlib (no SQLite, Boost, Protobuf runtime, or host I/O headers).

### 2.3 Sanitizers & Alternate Compiler (`asan`, `tsan`, `clang-debug`)

```bash
./scripts/build.sh asan && ./scripts/test.sh asan
./scripts/build.sh tsan && ./scripts/test.sh tsan
./scripts/build.sh clang-debug && ./scripts/test.sh clang-debug
```

**Expected:**
- `0` compiler warnings, `0` ASan/UBSan leaks or UB reports, `0` TSan race reports, and `100%` test pass rate on all three presets.

### 2.4 C++ Formatting & Static Analysis (`clang-format` + `clang-tidy`)

```bash
./scripts/lint_cpp.sh
```

**Expected:**
- `clang-format` reports `0` violations across all tracked C++ files.
- `clang-tidy --warnings-as-errors='*'` exits `0` across all translation units including `src/core/lift_core/src/*.cpp` and `tests/cpp/lift_core_domain_test.cpp`.

---

## Pillar 3 — Domain Invariants, Math & Gate-4A Cold-Consumer CLI Sandbox

### 3.1 Domain Invariants & Math Spot-Check (via Catch2 tags)

```bash
./scripts/test.sh debug
```

Verify the following test cases execute and pass:
- [ ] **Append-only `MasterExercise`:** rejects blank fields, unspecified enums, secondary muscle duplicating primary or another secondary, non-finite / out-of-`(0.0, 1.0]` weights, and destructive mutation (`kImmutableEntityViolation`).
- [ ] **Benchmark eligibility & optional `starting_weight_kg`:** allows `is_benchmark = true` ONLY when `structural_type == kStandard`, `exercise_is_benchmark_eligible == true`, AND `default_intensifier == kNone`; fails loud naming `is_benchmark` / `structural_type` / `default_intensifier` on violations; permits `std::nullopt` and `0.0` for `starting_weight_kg` and rejects negative/non-finite loads.
- [ ] **Unified `PerformedSet` & `SetClusterEntry[]`:** validates standard, warmup (no intensifiers), monotonic dropsets, myoreps, myorep match (gated to `kMyorepMatch`), and single trailing long-length partial; rejects negative RIR, bad cluster indices, mixed intensifiers, and non-null `avg_rep_time_sec` on untimed sets.
- [ ] **`ScheduleAdjustment`:** validates `kSkippedDay` (`kShiftSchedule`, `kSkipAndContinue`, `kRedistributeUndertrained`, rejecting `kReplaceMuscleGroup`), `kMuscleGroupOverride` (`kReplaceMuscleGroup` + distinct non-empty replaced/substitute IDs), and real calendar `YYYY-MM-DD` dates including leap years.
- [ ] **Metrics & Quantization:** verifies exact 1RM (`reps == 1 => weight`), Epley + RIR adjustment, untimed `std::nullopt` vs timed `avg_rep_time_sec`, and `kg`/`lb` equipment increment quantization (`2.5 kg`, `1.25 kg`, `5 lb`) returning canonical `kg` (`1 lb = 0.45359237 kg`).
- [ ] **Muscle-Group Balance Guardrails:** verifies rolling 7-day sessions (`1.0` primary, `secondary.volume_weight` secondary, `0.0` warmup, distinct sessions, `days_since_last_hit = -1` when never hit, `rolling_7d_effective_load = std::nullopt`) and planned program weekly preview across all four statuses (`kUnderTrained`, `kOptimal`, `kApproachingLimit`, `kOverTrained`).

### 3.2 Gate-4A Cold-Consumer CLI Sandbox Note (`docs/testing_spec.md` §6)

Because Stage `1.1` delivers a C++ library (`lift_lab::core`) with no HTTP/UI surface yet, Gate-4A verifies cold external consumption by compiling and running a standalone consumer program outside `src/` (e.g., under `tmp/sandbox/stage_1_1/`) that includes ONLY the public `lift_core/*.hpp` headers, links ONLY `lift_lab::core` (both native and Emscripten WASM), exercises every public validator/metric/balance API, and confirms zero transitive dependency on SQLite, Boost, Protobuf, or internal `src/systems/` headers.

---

## Sign-off Evidence

- [ ] Pillar 1: Offline `gen_proto.sh` double-run hash match + `docs/api_projection.md` verified.
- [ ] Pillar 2: `debug`, `wasm`, `asan`, `tsan`, `clang-debug`, and `lint_cpp.sh` all green.
- [ ] Pillar 3: All `lift_core` domain invariant tests green + Gate-4A cold-consumer sandbox executed.
