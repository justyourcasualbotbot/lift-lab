# Testing Specification — `lift-lab`

- **Document:** Doc 3 (`docs/testing_spec.md`)
- **Status:** Accepted *(2026-12-01)*
- **Project Name / Root:** `lift-lab`
- **Inputs:** `docs/base_tech_spec.md` (§9, §13), `docs/cpp23_tech_spec.md`, `docs/typescript_tech_spec.md`, `docs/system_architecture_spec.md` (§6.4, §16.8), `docs/web_ui_tech_spec.md` (§12), `docs/project_understanding.md`

---

## 1. Three-Pillar Verification Scope & Test Stack

Every feature is verified across three ordered pillars—starting with **Functionality** and **Visuals**, then enforcing **Performance (Latency, Data Storage, and Network/Data Usage)** within explicit budgets:

1. **Functionality (First):** Domain invariants, bus contracts, offline durability, append-only sync idempotency, state machines, and adaptive safety guardrails.
2. **Visuals & Layout (Second):** Desktop and mobile (`390×844` phone) layout integrity in both Light and Dark themes—no horizontal overflow or text clipping, clean single-row inline set/cluster alignment, unambiguous read-only history framing, `≥ 44×44 px` phone touch targets, and WCAG 2.2 AA contrast.
3. **Performance — Latency, Data Storage & Network Usage (Third):** Automated budget assertions covering UI/WASM/backend latency, `IndexedDB` / `ui/dist/` / WASM / SQLite storage footprints, and Protobuf wire transfer size (keeping both offline hydration and future live cellular gym sync lightweight).

| Surface | Test Level | Framework / Tool | Canonical Invocation |
| :--- | :--- | :--- | :--- |
| **Base Libs (`ws-*-cpp23`)** | Standalone Unit & Sanitizer | **Catch2 v3** + CTest (`debug`, `asan`, `tsan`) | Repo's own `scripts/test.sh <preset>` before publishing to `ws-base-libs` |
| **Base Libs (`ws-error-typescript`)** | Standalone Unit | **Vitest** | Repo's own `scripts/test.sh` before publishing |
| **Pure Core (`lift_core`)** | Native Unit + Property/Fuzz + Simulation | **Catch2 v3** + CTest | `scripts/test.sh debug` / `asan` / `tsan` |
| **Core Parity (`lift_core` Native ↔ WASM)** | Cross-Target Bit-Parity | Catch2 fixture generator + **Vitest** WASM runner | `scripts/test_wasm_parity.sh` *(invoked in Gate 3 & CI)* |
| **Backend Systems (6 C++23 systems)** | Standalone Unit (in-process bus) & Integration | **Catch2 v3** + CTest | `scripts/test.sh debug` *(unit)* · `scripts/test.sh integration` *(app-level)* |
| **Frontend PWA — Levels 1 & 2** | L1 Contract + L2 View/FSM/Dexie | **Vitest** + Testing Library + fake-indexeddb | `scripts/test_ui.sh unit` |
| **Frontend PWA — Level 3** | L3 End-to-End Smoke & Offline PWA | **Playwright** *(Desktop Chrome/Firefox + Mobile viewport & Airplane-Mode offline contexts)* | `scripts/test_ui.sh e2e` |
| **Static Quality & Lint** | Format, Lint, Import Boundaries, Typecheck | `clang-format` / `clang-tidy` (`scripts/lint_cpp.sh`) · **Biome** + `tsc --noEmit` (`scripts/lint_ui.sh`) | `scripts/lint_cpp.sh` · `scripts/lint_ui.sh` |

---

## 2. Four-Gate Verification Model

Every task, stage, and phase closes through the four ordered gates (`docs/system_architecture_spec.md` §16.8, `docs/web_ui_tech_spec.md` §12.4). A failing gate halts progression immediately.

| Gate | C++23 / Core / WASM Check | UI / PWA Check | Owner |
| :--- | :--- | :--- | :--- |
| **Gate 1 — Build & Static Checks** | `scripts/gen_proto.sh` clean; `scripts/build.sh debug` passes under `-Wall -Wextra -Werror` with zero warnings; `scripts/build.sh wasm` succeeds when `lift_core` or schemas changed; `scripts/lint_cpp.sh` clean. | `scripts/lint_ui.sh` (Biome format, lint, import-boundary rules + `tsc --noEmit`) clean; `scripts/build_ui.sh` produces content-hashed `ui/dist/` with zero warnings. | Sub-agent *(self-verify)* + Main agent *(review)* |
| **Gate 2 — Unit & Contract Tests** | `scripts/test.sh debug` passes all task-minimum Catch2 tests (each system tested standalone against an in-process bus with simulated peers; zero inter-system coupling). | `scripts/test_ui.sh unit` passes all Vitest L1 Contract tests (mocked transport/Protobuf/Dexie) and L2 View/FSM tests. | Sub-agent *(self-verify)* |
| **Gate 3 — Integration, Parity, Visuals, Performance & Sanitizers** | `scripts/build.sh asan && scripts/test.sh asan`; `scripts/build.sh tsan && scripts/test.sh tsan`; Clang 21.1 cross-compile check; `scripts/test_wasm_parity.sh` (native ↔ WASM bit-identical outputs); full-app integration & SQLite storage/latency budget tests against real SQLite WAL & Boost.Beast server. | `scripts/test_ui.sh e2e` (Playwright L3 smoke against real C++23 server: offline Airplane-Mode PWA sync, Desktop + Mobile `390×844` Light/Dark visual & layout checks, plus bundle/IndexedDB/network-transfer budget assertions). | Main agent *(or designated verifier)* |
| **Gate 4 — User Testing *(Every Stage)*** | **4A:** After Gates 1–3 pass on **each stage**, main agent reports Gates 1–3 findings to the lead and waits for go-ahead (token check) before dispatching a **Gate-4 Testing Sub-Agent** to run `tests/stage_<phase>_<stage>_user_test.md` first against the running app/artifacts.<br>**4B:** After the sub-agent pass is green, the lead executes/confirms `tests/stage_<phase>_<stage>_user_test.md` and signs off stage closure (and phase closure on a phase's final stage). | **4A:** Gate-4 Testing Sub-Agent *(after lead go-ahead)* exercises the stage's UI/PWA/offline/visual/performance checks from `tests/stage_<phase>_<stage>_user_test.md` first.<br>**4B:** **Lead** performs final hands-on confirmation and closure sign-off before the next stage begins. | **Sub-Agent (4A) → Lead (4B, final blocking gate per stage)** |

---

## 3. Testing Tiers & Mandatory Always-Tested Invariants

### 3.1 Base Libraries (`ws-base-libs`)
- Tested standalone inside each library repository with **zero project dependencies** before tagging or pinning in `deps.json`.
- `ws-bus-cpp23` and `ws-config-cpp23` must pass `debug`, `asan`+`ubsan`, and `tsan` cleanly, including ring-buffer overflow policies, correlation ID routing, and hot-reload field-diff rejection of non-whitelisted keys.

### 3.2 Backend C++23 Systems (Standalone & Integration)
- **Standalone Isolation Rule:** Each of the 6 systems (`config`, `persistence`, `catalog_program`, `session_sync`, `adaptive_engine`, `transport`) is unit-tested against an in-process bus with peer systems simulated via synthetic events/commands—no unit test may instantiate a second real system.
- **Always-Tested Backend Invariants:**
  - *Append-only Master Registry:* Attempts to delete or destructively rename/reclassify a `MasterExercise` return `CatalogValidationFailed`.
  - *Benchmark Eligibility:* Setting `is_benchmark = true` on non-`standard` slots (`giant_set`, `myorep_match`, `superset`) or non-eligible exercises is rejected.
  - *Idempotent Append-Only Sync:* Re-submitting an identical `WorkoutSession` (same `session_id` UUIDv7) succeeds idempotently without duplicating sets or double-counting volume.
  - *LWW Metadata Merge:* Out-of-order `PinnedNote` and `EquipmentSetupProfile` updates resolve deterministically by version/logical timestamp without data loss.
  - *Skipped Days & Muscle-Group Guardrails:* `ScheduleAdjustment` (`skipped_day`, `muscle_group_override`) never fabricates 0-set workouts, updates `MuscleGroupBalanceState` accurately, and fires `MuscleGroupGuardrailTriggered` when under-trained or over-trained thresholds trip.
  - *Tenant (`user_id`) Scoping:* Queries for User A never leak User B's overlays, setup profiles, notes, sessions, or adaptive state.
  - *Portmap Isolation:* Any automated test exercising `scripts/portmap.sh` or host TCP port binds MUST isolate `PORTMAP_HOME` to a disposable `mktemp -d` directory so `~/.portmap/registry.json` is never polluted.
  - *Config Fail-Loud:* Non-whitelisted or invalid Tier-3 user overrides abort startup or reject hot reload visibly with the offending field named.

### 3.3 `lift_core` Native ↔ WASM Bit-Parity & Adaptive Safety Verification
- **Native ↔ WASM Parity (`scripts/test_wasm_parity.sh`):** Feeds a canonical corpus of serialized Protobuf inputs (all structural set types, intensifier clusters, timed/untimed sets, equipment increment ladders, swap scenarios, and Micro-Policy state transitions) into both the native C++23 binary and the Emscripten WASM module in Node/Vitest; serialized Protobuf outputs must match **bit-for-bit** (or within declared floating-point epsilon `1e-6` for continuous telemetry before quantization).
- **Safety-Bound Property / Fuzz Suite (Phases 3–4):** Runs `≥ 10,000` seeded randomized states against `lift_core` proving:
  1. `Clip_B(s)` **never** exceeds configured weekly load caps (`≤ +5%` upper / `≤ +7.5%` lower, snapped to valid equipment increments) or weekly muscle-group volume delta (`≤ +2` sets).
  2. `RIR < 0` is never prescribed outside explicitly configured intensifier clusters.
  3. `joint_flag == pain` unconditionally suppresses load/volume progression regardless of learned residual outputs.
  4. `alpha(n=0, sigma^2) == 0` guarantees 100% deterministic behavior on Day 1 and reverts safely toward deterministic calibration after an exercise swap widens `sigma^2`.
- **Synthetic Lifter Simulation Harness (Phase 4):** Deterministic multi-mesocycle simulator (`≥ 100` simulated cycles covering novice/intermediate lifters, skipped days, mid-cycle exercise swaps, acute fatigue spikes, and intentional reward-hacking perturbations) verifying:
  - Post-deload Benchmark outcomes dominate cycle return (`75%` anchor weight) so intermediate junk-volume or velocity-cheating policies score strictly worse.
  - **Shadow-Mode Off-Policy Gate:** New learned residual weights must pass Doubly Robust off-policy evaluation against the deterministic baseline with zero safety-bound violations before promotion to live inference.

### 3.4 Frontend PWA (Levels 1, 2, 3)
- **Level 1 — Contract Tests (Vitest, no network):** Scripted mock transport verifies Protobuf envelope encoding/decoding, command correlation lifecycle (send → resolve; timeout → terminal + retry affordance; late response → dropped & logged), WebSocket disconnect → stale indicator → reconnect → re-snapshot, and Dexie append-only queue durability across simulated browser reloads.
- **Level 2 — View, FSM & A11y Tests (Vitest, fixture-driven):**
  - Every view renders all **four UX states** (`loading`, `empty`, `populated`, `error`).
  - Unknown backend error codes route to the error display map's fallback arm.
  - Invalid `config/ui.json` keys fail loud visibly in dev mode.
  - **Focus-Lock Accordion FSM:** Proves `count(ActiveExpanded) <= 1` across arbitrary tap sequences; final keystroke **never** triggers auto-collapse; explicit `"Complete Exercise"` or opening another card transitions cleanly; `CompletedCollapsed` cards remain re-openable.
  - **Unified Superset Card:** Alternating slot pointer (`A1 → B1 → A2 → B2`) operates inside a single card without expand/collapse cycles.
  - **Single-Button Rest/Rep Timer FSM:** `Idle → SetActive → Resting → SetActive`, untimed set handling (`null` vs. `0`), pause handling, clean opt-out toggle, and `avg_rep_time_sec` calculation.
  - **Read-Only History Lookback:** Swipe/Prev/Next enters `HistoryLookback(-1..-X)` with all inputs disabled, displays `Cycle Phase` badge and date-bound `SessionLogNote`, offers one-tap `"Back to Today"`, and **never stops or resets** a running timer.
  - **A11y:** Keyboard navigation paths and accessible roles/labels verified on primary flows (`WCAG 2.2 AA`); phone action controls checked for `≥ 44×44 px` target classes.
- **Level 3 — E2E Smoke, Visuals & Offline PWA (Playwright against real C++23 server):** Deliberately shallow critical-path suite covering:
  1. Desktop program creation (muscle-group filter, collapsed setup profile, Benchmark validation) + one validation-failure path.
  2. Phone PWA install/Service Worker registration → pre-session hydration → **browser context set offline (Airplane Mode)** → execute full workout (standard + superset + dropset + timer + read-only history lookback + skipped day / swap + session note) → reload browser while offline (zero data loss) → restore network → verify append-only sync & updated analytics on Desktop.
  3. HITL Recommendation review → Accept updates program slot; Reject/Defer leaves program untouched.
  4. **Visual & Responsive Layout Checks:** Desktop (`1440×900`) and Phone (`390×844`) checks across Light and Dark themes verifying zero horizontal overflow, clean inline set/cluster row rendering, clear read-only history differentiation, and `≥ 44×44 px` touch targets on phone controls.
  5. **Client Storage & Network Telemetry Checks:** Captures actual IndexedDB usage after hydration/session logging and measured HTTP/WS Protobuf transfer bytes during hydration and live sync, asserting against §4.2 budgets.

---

## 4. Timeouts, Timeout Calibration & Runtime Budgets

### 4.1 Default Timeout Ceilings & Realism Rule
Time is a mandatory test dimension (`docs/base_tech_spec.md` §13): every test that can block, wait on I/O, or spin must carry an explicit timeout.

| Tier / Scope | Default Timeout (`debug` / normal) | Sanitizer Multiplier (`asan` / `tsan`) |
| :--- | :--- | :--- |
| C++23 Unit Test (per Catch2 case) | `≤ 5 s` | `3×` (`≤ 15 s`) |
| C++23 Property / Simulation Suite | `≤ 30 s` *(explicit per-suite tag)* | `3×` (`≤ 90 s`) |
| C++23 Integration Test (per case) | `≤ 30 s` | `2×` (`≤ 60 s`) |
| Vitest Unit / Contract / View (per test) | `≤ 5 s` | — |
| Playwright E2E Spec (per spec file) | `≤ 60 s` | — |

**Timeout Triage & Realism Rule:** Whenever any test hits its timeout:
1. **Diagnose hang vs. legitimate work first:** Inspect whether the test deadlocked, leaked a socket/timer, or hit an unintended algorithmic slowdown vs. performing valid work that exceeds the timer under the active preset/runner.
2. **Verify timer realism for that specific task/test:** Check whether the assigned timeout is realistic for the test's workload and environment (e.g., `tsan`/`asan` overhead, WASM compilation warm-up, Playwright cold browser launch, or 10,000-iteration fuzzing).
3. **Act explicitly:** Fix hangs and regressions first; if the work is genuinely heavier and deterministic, assign a **documented per-test or per-preset timeout override** with its rationale rather than blindly raising global timeouts or masking flakes with silent retries.

### 4.2 Asserted Performance Budgets — Latency, Data Storage & Network Usage *(with CI Headroom)*

#### Latency Budgets
| Metric | Product Target | CI Assertion Ceiling | Verified At |
| :--- | :--- | :--- | :--- |
| WASM `lift_core` Micro-Policy inference | `< 5 ms` | `< 15 ms` | Gate 3 (`test_wasm_parity.sh`) |
| Phone set-entry UI interaction | `< 16 ms` | `< 32 ms` *(dev runner)* | Gate 2 (Vitest perf smoke) |
| Backend CRUD / sync API P95 response | `< 25 ms` | `< 50 ms` | Gate 3 (integration test) |
| SQLite analytics query (1 yr / ~200 sessions) | `< 50 ms` | `< 150 ms` | Gate 3 (`persistence` perf test) |
| LAN Pre-Session Hydration pack latency | `< 500 ms` | `< 1000 ms` | Gate 3 (integration test) |
| Cold offline PWA boot from Service Worker cache | `< 500 ms` | `< 1500 ms` | Gate 3 (Playwright offline E2E) |

#### Data Storage & Artifact Size Budgets
| Metric | Product Target | CI Assertion Ceiling | Verified At |
| :--- | :--- | :--- | :--- |
| Compiled `MicroPolicyArtifact` size | `< 50 KB` | `≤ 50 KB` *(hard cap)* | Gate 2 (`adaptive_engine` unit test) |
| WASM `lift_core` binary (gzipped) | `< 100 KB` | `≤ 150 KB` | Gate 1 (`scripts/build_ui.sh` size check) |
| Frontend static bundle `ui/dist/` (initial load, gzipped) | `< 350 KB` | `≤ 500 KB` | Gate 1 (`scripts/build_ui.sh` size check) |
| Phone `IndexedDB` hydrated footprint (last $X=6$ + registry + queue) | `< 5 MB` | `≤ 10 MB` | Gate 3 (Playwright storage check) |
| Server SQLite DB growth (synthetic 1-year load: ~200 sessions / ~4,000 sets per user) | `< 15 MB` | `≤ 30 MB` | Gate 3 (`persistence` storage growth test) |

#### Network / Data Usage Budgets *(LAN Hydration & Live Cellular Gym Sync)*
| Metric | Product Target | CI Assertion Ceiling | Verified At |
| :--- | :--- | :--- | :--- |
| Typical Hydration bundle payload (Protobuf, $X=6$) | `< 250 KB` | `≤ 512 KB` | Gate 2 (`session_sync` unit test) |
| Single live gym Protobuf set delta | `< 1 KB` | `≤ 1 KB` *(hard cap)* | Gate 2 (Protobuf contract test) |
| Full 20-set live gym session total transfer (deltas + acks, compressed) | `< 10 KB` | `≤ 25 KB` | Gate 3 (Playwright / integration transfer test) |

---

## 5. CI Pipeline (GitHub Actions)

CI runs exclusively through the project's canonical `scripts/` wrappers (`docs/project_understanding.md` §7.3) inside the pinned workspace container image (`ws-workspaces-cpp23-web`, matching `$WS_ROOT/ws-workspaces/cpp23-web/`)—never inventing custom compiler or bundler flags inside workflow YAML and guaranteeing local/CI parity.

| Workflow Trigger | Jobs Executed | Purpose |
| :--- | :--- | :--- |
| **Every Push / Branch Commit (Fast Gate)** | 1. `scripts/gen_proto.sh` *(verify clean git diff)*<br>2. `scripts/build.sh debug && scripts/test.sh debug` *(GCC 15.2)*<br>3. `scripts/build.sh wasm`<br>4. `scripts/lint_cpp.sh`<br>5. `scripts/lint_ui.sh && scripts/build_ui.sh && scripts/test_ui.sh unit` *(Node 24 + `pnpm --frozen-lockfile`)* | Fast inner-loop verification of Gates 1–2 (`< 5 min` target). |
| **PR to `main` & Stage/Phase Gate Tags (Deep Gate)** | All Fast Gate jobs **plus**:<br>6. **Clang 21.1** build & test cross-check<br>7. `scripts/build.sh asan && scripts/test.sh asan`<br>8. `scripts/build.sh tsan && scripts/test.sh tsan`<br>9. `scripts/test_wasm_parity.sh`<br>10. `scripts/test.sh integration` *(incl. SQLite latency & 1-year storage growth budgets)*<br>11. `scripts/test_ui.sh e2e` *(Playwright Desktop + Mobile offline PWA, Light/Dark visual checks, IndexedDB & network transfer budgets)*<br>12. *(Phases 3–4+)* Safety-bound property & synthetic lifter simulation suites | Full Gate 3 verification across functionality, visuals, performance (latency/storage/data usage), sanitizers, WASM parity, and adaptive guardrails. |

---

## 6. Gate-4 User-Testing Mechanics & Per-Stage Regression Cadence

- **Per-Stage Execution Rule:** Gate 4 runs at the end of **every stage**—never deferred to the end of a phase—so defects are caught, debugged, and fixed immediately before subsequent stages compound on them.
- **No Gate-3 Redundancy — User-Experience & Cold-Consumer Sandbox Rule:**
  - Gate 4 must validate **how the deliverable works for a real user or consumer**—never merely re-run the same automated build/unit/CI scripts that Gate 3 already verified.
  - **For Library & Backend-Only Stages** *(stages without a real user-facing UI yet, such as Stage `0.2`, Stage `1.1`, Stage `1.2`)*: Gate 4A dispatches the Gate-4 Testing Sub-Agent as a **cold consumer** given **only** the stage's public contracts/promoted libraries (`$WS_ROOT/ws-libs/*`, public headers/exports, READMEs, or live API projection)—with **zero internal project context**—to build a small **throwaway sandbox** under gitignored `tmp/sandbox/stage_<phase>_<stage>/`:
    1. A runnable **CLI simulator** (scripted `--demo` mode + interactive mode) letting a human trigger and visually inspect real library/system behavior (events, directed commands, correlation IDs, overflow policies, config reloads/rejections, and exact formatted error codes/messages/sources).
    2. A **minimal mock UI** (when TypeScript/browser libraries or API contracts are in scope) wiring the promoted package or live trace output into a runnable mock app so the lead can see real rendered behavior (e.g., `ws-error-typescript` known-code presentation vs. mandatory fallback arm).
    3. A **Cold-Consumer Audit** in `tmp/handoff/gate4_stage_<phase>_<stage>.md` recording any README gaps, integration friction, or unclear error formatting encountered without reading internal project code.
  - **For UI / Product Stages** *(Stage `0.3` onward)*: Gate 4 exercises the live app end-to-end as a real user across Desktop + Phone, Light/Dark themes, offline Airplane-Mode PWA behavior, and real workflows.
- **Checklist Location:** One checklist file per stage under `tests/stage_<phase>_<stage>_user_test.md` (e.g., `tests/stage_0_1_user_test.md`, `tests/stage_0_2_user_test.md`, `tests/stage_2_3_user_test.md`).
- **Precondition:** Gates 1–3 must all be green for that stage before initiating Gate 4.
- **Two-Stage Gate-4 Handshake (Sub-Agent First, Lead Final — Every Stage):**
  1. **Token-Check Pause (Pre-4A):** Immediately after Gates 1–3 pass for a stage, the main agent stops and reports a concise **Gates 1–3 findings summary** to the lead, stating explicitly that **Stage `<phase>.<stage>` is ready for Gate-4 agent testing**. No Gate-4 test sub-agent is launched until the lead confirms they have enough tokens/budget and gives the go-ahead.
  2. **Gate 4A — Sub-Agent First Pass:** Upon lead go-ahead, a dedicated **Gate-4 Testing Sub-Agent** executes `tests/stage_<phase>_<stage>_user_test.md` end-to-end (and builds/runs the cold-consumer sandbox under `tmp/sandbox/stage_<phase>_<stage>/` for library/backend-only stages) as the first line of user-level verification and reports findings. Any defects discovered are fixed and re-verified through Gates 1–3 before proceeding.
  3. **Gate 4B — Lead Verification & Sign-Off:** Once Gate 4A passes cleanly, the main agent presents the sub-agent's results (plus runnable sandbox commands when applicable) alongside `tests/stage_<phase>_<stage>_user_test.md` to the **lead** for final hands-on verification. A stage gate closes (and the next stage may begin) only on the lead's explicit confirmation; gate outcomes are recorded in `docs/worklog.md`. On the final stage of a phase, closing Gate 4B also closes the **Phase Gate** (`dev → main` PR + `phase/<N>` tag).
- **Checklist Format (Self-Contained & Copy-Pasteable):** Every `tests/stage_<phase>_<stage>_user_test.md` checklist MUST open with a **Prerequisites & Setup** block stating the working directory (project root), copy-paste commands to export and verify any required environment variables or out-of-repo paths with safe defaults (e.g., `export WS_ROOT="${WS_ROOT:-$HOME/ws}"` plus a quick discovery command if relocated), and any required service/daemon checks (e.g., Docker, `portmap`). Every numbered verification step uses only canonical `scripts/` or `deploy/` commands (with defensive `${VAR:-default}` fallbacks), explicit observable expected behavior across Functionality, Visuals, and Performance budgets, and `[ ]` checkboxes covering happy paths and key failure/offline paths so a tester never has to hunt outside the checklist.
- **Regression Carry-Forward:** Each stage's checklist verifies the new stage deliverables plus a compact regression section covering prior stages in the same phase; starting from Stage `2.3` onward, every phase's final stage carries forward the **Core Gym-Floor Smoke** section (offline PWA boot, focus-locked set entry + timer, append-only sync).
