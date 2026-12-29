# Project Understanding — `lift-lab`

- **Document:** Doc 2 (`docs/project_understanding.md`)
- **Status:** Accepted *(2026-11-30)*
- **Project Name / Root:** `lift-lab`
- **Governing Spec Set (Doc 1):** `docs/base_tech_spec.md`, `docs/cpp23_tech_spec.md`, `docs/typescript_tech_spec.md`, `docs/system_architecture_spec.md`, `docs/web_ui_tech_spec.md`

---

## 1. Project Identity, Scope & Evolution

`lift-lab` is a **local-first adaptive strength training web platform** built as a single-origin Progressive Web App (PWA) backed by a pure C++23 server. It pairs fast, distraction-free gym execution with structured mesocycle programming, muscle-group balance tracking, and a bounded two-policy adaptive intelligence engine.

### 1.1 Staged Surface & Deployment Evolution
- **Deployment & Connectivity Path:**
  1. *Initial:* Self-hosted on a local home network behind a Caddy TLS reverse proxy (local CA) for personal devices. The phone hydrates before leaving home Wi-Fi, runs **100% offline** in the gym, and syncs append-only session logs on reconnect.
  2. *Live Gym Sync:* Extends the same append-only delta queue to sync live over cellular/Wi-Fi via Tailscale/WireGuard with minimal data usage (`< 10 KB` per full session using Protobuf deltas over WebSocket/HTTP).
  3. *Hardened / Multi-User Ready:* Public ACME TLS via Caddy, passkey/session auth behind the Day-1 auth middleware seam, and migration from SQLite WAL to a multi-user relational store (e.g., PostgreSQL) enabled by Day-1 `user_id` scoping and a clean repository boundary.
- **Interface Split & Parity Path:**
  1. *Initial Split:* **Desktop / Tablet** serves as the primary authoring and analytics surface (program/mesocycle builder, exercise registry, equipment setup profiles, muscle-group balance, analytics, HITL recommendations); **Phone** serves as the low-friction live gym execution surface with lightweight on-the-fly workout adjustments (exercise/muscle-group swaps, skipped days, set/intensifier edits, notes).
  2. *Mobile Authoring Parity:* A follow-on phase brings full desktop authoring and analytics features to mobile via phone-friendly wizards, bottom sheets, and summary cards sharing 100% of the underlying TypeScript state, validation, and contract layer, while retaining Desktop as the fastest power surface.

---

## 2. Accepted Stack Record

*(Mandatory record per `docs/base_tech_spec.md` §2 — options considered, accepted choices, and stated objections.)*

| Layer | Options Considered | Accepted Choice | Stated Objections / Mitigations |
| :--- | :--- | :--- | :--- |
| **Frontend Core** | React · SolidJS · Svelte 5 | **TypeScript (strict ESM) + Vite + Tailwind CSS + React 19** | Larger runtime than SolidJS, accepted for superior accessible primitive/PWA ecosystem. |
| **Routing & State** | TanStack Router vs. React Router; Zustand vs. XState | **TanStack Router** (path-based) + **Zustand** (with explicit pure FSM modules for card focus lock, superset pointer, history lookback, and timer) | None. |
| **Offline & PWA** | `vite-plugin-pwa` vs. Custom SW; Dexie.js vs. SQLite-WASM | **Dexie.js** (`IndexedDB`) + **Custom Service Worker & Web App Manifest** | Custom SW requires careful cache-version invalidation discipline (covered by automated tests). |
| **Touch Gestures** | Native CSS Scroll-Snap vs. `@use-gesture/react` | **Native CSS Scroll-Snap** | None. |
| **Charts** | `uPlot` · Custom SVG/HTML + Tailwind · Hybrid | **Hybrid:** Custom HTML/SVG + Tailwind for compact widgets (volume meters, phase strips, inline sparklines, RIR/balance badges) + **`uPlot`** for multi-series analytics time-series | `uPlot` Canvas requires reading Tailwind CSS tokens via JS; scoped cleanly to one thin chart wrapper. |
| **Wire Contract** | Protobuf (`buf` + `@bufbuild/protobuf` + `protoc`) vs. `protoc` + `ts-proto` vs. JSON/Zod | **Protobuf** via `buf` + `@bufbuild/protobuf` (Protobuf-ES) + `protoc` C++ plugin | Requires `buf`/`protoc` build tooling on host; pays off with compact binary gym sync and single-source TS/C++ types. |
| **Backend & Core** | Pure C++23 · Go transport + C++23 core · Rust | **Pure C++23** (CMake) for both server transport and domain/adaptive core + **Emscripten WASM** build of `lift_core` for offline phone Micro-Policy | Pure C++23 transport has higher web-plumbing and public-hardening overhead than Go/Rust; mitigated by Boost.Beast behind Caddy TLS edge, sanitizers (`asan`/`tsan`), strict auth seam, and fuzzing before any public exposure. |
| **C++23 Transport** | Boost.Beast (Asio) · uWebSockets · Drogon | **Boost.Beast (Boost.Asio)** HTTP/1.1 + WebSocket | None. |
| **Database** | SQLite (WAL) · PostgreSQL | **SQLite (WAL mode)** behind a repository abstraction with Day-1 `user_id` scoping | Single-writer concurrency ceiling for multi-user scale; mitigated by keeping all SQL behind `persistence` repository contracts and avoiding SQLite-only dialect lock-in where multi-user migration would hurt. |
| **Serving & TLS** | `transport` serves `ui/dist/` behind Caddy vs. Caddy serves static directly | **C++23 `transport` serves `ui/dist/`** behind **Caddy** reverse proxy (local CA → Tailscale HTTPS → ACME), isolated in a minimal runtime container (`deploy/Dockerfile.runtime` + `deploy/compose.yaml`) | Keeps deployed server isolated from host OS with zero compilers/dev tools in runtime. |
| **Build / Dev Environment** | Native host installs vs. Containerized workspace (`ws-workspaces`) | **Containerized Workspace (`$WS_ROOT/ws-workspaces/cpp23-web/`)** — holds GCC 15, Clang 21, CMake, Ninja, Emscripten, Boost, SQLite3, Protobuf/`buf`, Node 24, `pnpm`, and Playwright | Guards all compilers/deps cleanly off the host server and guarantees identical local & CI builds (mirrors `$WS_ROOT/ws-workspaces/stm32/`). |
| **Standalone Sandbox** | Build `ws-sandboxes` prototype vs. Skip | **Skip** — validate phone gym UX in Vite dev mode with mocked Dexie fixtures | None. |

---

## 3. System Architecture & System Catalog

The backend follows `docs/system_architecture_spec.md` strictly: three library tiers (**`ws-base-libs`** → **independent bus-mediated systems** + shared pure `lift_core` → **minimal App surface**). Systems communicate exclusively via past-tense **Events** and imperative **Commands** on the bus; no system calls another system's methods. All systems start at **Deployment Stage 1 (in-process)** with **Protobuf-serializable payloads** so any system (e.g., `adaptive_engine`) can promote to a separate process/service without code changes.

### 3.1 System Map & Responsibilities

| System / Lib | Tier | Target Stage | Primary Responsibility | Error Domain |
| :--- | :--- | :--- | :--- | :--- |
| `config` | System | Stage 1 (in-process) | Three-tier config loading (`defaults → system → user`), whitelist enforcement, field-level hot-reload diffing, watches `config/ui.json`. | `ConfigError` |
| `persistence` | System | Stage 1 (in-process) | SQLite WAL lifecycle, schema migrations, `user_id`-scoped CRUD & append-only event/session storage, snapshots/backups, export. | `PersistenceError` |
| `catalog_program` | System | Stage 1 (in-process) | Two-tier exercise registry, equipment setup profiles, pinned notes, program/mesocycle builder, benchmark validation, skipped-day & muscle-group override rules. | `CatalogProgramError` |
| `session_sync` | System | Stage 1 (in-process) | Pre-session hydration packing (active workout + swap registry + profiles + pinned notes + last $X$ sessions + micro-policy artifact), post-session append-only ingestion, LWW metadata merge, live incremental delta sync. | `SyncError` |
| `adaptive_engine` | System | Stage 1 (promotable to Stage 2/3) | Muscle-group frequency/volume/load balance tracking, Macro Policy (deterministic + bounded residual RL/bandit), Benchmark-anchored reward attribution, HITL recommendation generation, Micro-Policy Artifact compilation (`< 50 KB`). | `AdaptiveError` |
| `transport` | System | Stage 1 (in-process) | Boost.Beast HTTP/1.1 + WebSocket listener, Protobuf framing, auth/tenancy middleware seam, static serving of `ui/dist/`, `/config/ui` runtime config endpoint, bus command/event bridge. | `TransportError` |
| `lift_core` | Internal Pure Lib | Compiled native + Emscripten WASM | Zero-I/O pure C++23 domain logic: unified set/cluster validation, e1RM & `avg_rep_time` math, equipment increment quantization, muscle-group frequency/load calculations, deterministic + bounded residual Micro-Policy inference, hard safety clipping. | `CoreError` *(via `ws-error-cpp23`)* |

### 3.2 System Communication Contracts (Commands & Events)

- **`config`**
  - *Commands:* `ReloadConfig`, `GetUiRuntimeConfig`
  - *Events:* `ConfigLoaded`, `ConfigFieldUpdated`, `ConfigRestartRequired`, `UiConfigUpdated`, `ConfigValidationFailed`
  - *Config Ownership:* Own reload debounce & config file paths (`requires_restart: true`).
- **`persistence`**
  - *Commands:* `RunMigrations`, `StoreMasterExercise`, `UpsertUserOverlay`, `UpsertEquipmentProfile`, `UpsertPinnedNote`, `SaveProgramGraph`, `AppendWorkoutSession`, `AppendScheduleAdjustment`, `QueryHydrationSlice`, `QueryAnalyticsWindow`, `SaveAdaptiveArtifacts`, `ExportUserData`
  - *Events:* `MigrationsCompleted`, `SessionPersisted`, `ScheduleAdjustmentPersisted`, `ProgramGraphSaved`, `OverlayUpdated`, `PersistenceQueryResult`, `PersistenceFailed`
  - *Config Ownership:* `db_path` (`requires_restart: true`), `wal_checkpoint_interval_sec` (hot, whitelisted), `backup_dir` (hot, whitelisted).
- **`catalog_program`**
  - *Commands:* `AppendMasterExercise`, `UpdateUserExerciseOverlay`, `SaveEquipmentProfile`, `UpsertPinnedNote`, `DismissPinnedNote`, `CreateOrUpdateProgram`, `AdvanceMesocyclePhase`, `RecordSkippedDay`, `ApplyMuscleGroupOverride`, `ApplyApprovedRecommendation`
  - *Events:* `MasterExerciseAppended`, `UserOverlayChanged`, `EquipmentProfileSaved`, `PinnedNoteChanged`, `ProgramUpdated`, `MesocyclePhaseChanged`, `SkippedDayRecorded`, `MuscleGroupOverrideRecorded`, `CatalogValidationFailed`
  - *Config Ownership:* `default_weight_unit` (`kg | lb`, hot, whitelisted), `default_equipment_increments` (hot, whitelisted).
- **`session_sync`**
  - *Commands:* `BuildHydrationBundle`, `IngestSessionBundle`, `IngestLiveSetDelta`, `MergeMetadataDeltas`
  - *Events:* `HydrationBundleReady`, `SessionSynced`, `LiveSetDeltaAccepted`, `MetadataMerged`, `SyncConflictResolved`, `SyncRejected`
  - *Config Ownership:* `default_history_window_x` (default `6`, range `1–20`, hot, whitelisted), `swap_candidate_history_y` (default `2`, hot, whitelisted).
- **`adaptive_engine`**
  - *Commands:* `EvaluateCompletedSession`, `EvaluateScheduleAdjustment`, `CompileMicroPolicyArtifact`, `ComputeMuscleGroupBalance`, `ResolveRecommendation`, `RunOfflinePolicyTraining`
  - *Events:* `PrescriptionsGenerated`, `MicroPolicyCompiled`, `MuscleGroupBalanceUpdated`, `MuscleGroupGuardrailTriggered`, `RecommendationProposed`, `RecommendationResolved`, `BenchmarkCycleScored`, `AdaptiveEvaluationFailed`
  - *Config Ownership:* `safety_bounds` (max weekly load/volume delta, non-whitelisted for end users; developer config only), `residual_blending_enabled` (hot, whitelisted), `muscle_frequency_guardrails` (min/max weekly hits & min recovery hours per muscle group, hot, whitelisted).
- **`transport`**
  - *Commands:* `StartServer`, `StopServer`, `PushWsEvent`
  - *Events:* `TransportStarted`, `TransportStopped`, `ClientConnected`, `ClientDisconnected`, `TransportErrorOccurred`
  - *Config Ownership:* `bind_address`, `port`, `static_dist_dir` (`requires_restart: true`), `auth_mode` (`local_single_user | token_session`, `requires_restart: true`), `max_payload_bytes` (hot).

---

## 4. Core Domain Data Contracts & Invariants

All persisted entities carry `user_id` (defaulted to local primary user in single-user mode) except the globally shared `MuscleGroup` and `MasterExercise` tables.

### 4.1 Two-Tier Exercise Registry & Equipment Setup Profiles
- **`MuscleGroup`:** `{ id, name, region, default_recovery_hours, default_min_freq_per_week, default_max_freq_per_week }`.
- **`MasterExercise` (Append-Only / Immutable):** `{ id, canonical_name, movement_pattern, equipment_category, primary_muscle_group_id, secondary_muscles[{ muscle_group_id, volume_weight }], is_benchmark_eligible, biomechanical_profile, created_at }`. Never hard-deleted or destructively renamed/reclassified; corrections or variations append new entries.
- **`UserExerciseOverlay` (Mutable, LWW per `user_id`):** `{ exercise_ref_id, user_id, master_exercise_id?, is_custom, custom_name?, custom_primary_muscle_id?, custom_secondary_muscles?, is_benchmark_eligible?, is_archived, updated_at, version }`. Unifies master and custom exercises behind `exercise_ref_id`; archiving hides irrelevant master exercises without modifying master data.
- **`EquipmentSetupProfile` (Mutable, LWW per `user_id`):** `{ id, user_id, exercise_ref_id, profile_name, is_default, attributes{ bench_angle?, j_hook_height?, safety_pin_slot?, cable_pulley_height?, seat_slot?, attachment?, grip_width?, custom_kv }, updated_at, version }`. Collapsed behind the exercise name during creation/editing; auto-populated onto new program slots and **snapshotted immutably** onto each `PerformedExercise` so later rack adjustments never rewrite historical records.

### 4.2 Program Builder, Mesocycle Structure & Skipped-Day / Muscle-Group Adjustments
- **`Program`:** `{ id, user_id, name, goal, status(draft|active|completed|archived), history_window_x, created_at, version }`. Saves use optimistic locking: a save based on an older `version` is rejected *(lead decision, 2026-12-26)*.
- **`Mesocycle`:** `{ id, program_id, cycle_number, current_phase(initial|intense|deload|benchmark), phase_week_plan, start_date, end_date?, benchmark_discontinuous }`. Enforces the progression loop `Initial → Intense → Deload → Benchmark`. Advancing past `Benchmark` closes the mesocycle and opens a **new** one in the same program with the next `cycle_number`; `program_id` + `cycle_number` is the link used to trend progress across cycles *(lead decision, 2026-12-26)*.
- **`WorkoutSplitDay`:** `{ id, program_id, day_index, name, target_muscle_group_ids[] }`.
- **`ProgramExerciseSlot`:** `{ id, split_day_id, order_index, exercise_ref_id, equipment_profile_id?, structural_type(standard|giant_set|myorep_match|superset), superset_group_id?, is_benchmark, planned_warmups[{ sets, reps, weight_optional? }], target_sets, target_rep_spec(rep_range | total_rep_pool), starting_weight_optional?, default_intensifier(none|dropset|myorep|long_length_partials), program_comments }`.
  - *Invariants:* `starting_weight_optional` is nullable (selected during Session 1 or predicted by Macro Policy from prior history). `is_benchmark == true` is valid **only** when `structural_type == standard`, `default_intensifier == none`, and the referenced exercise has `is_benchmark_eligible == true`. A superset is **2+** consecutive slots of one split day sharing `superset_group_id`; a single exercise is a regular set, never a superset *(lead decision, 2026-12-26)*.
- **`ScheduleAdjustment` (Append-Only per `user_id`):** Captures both **Skipped Days** and **Ad-Hoc Muscle-Group Changes** without corrupting the base `Program` template or logging bogus zero-set sessions:
  - `{ id (UUIDv7), user_id, mesocycle_id, planned_split_day_id, occurred_date, kind(skipped_day | muscle_group_override), resolution_mode(shift_schedule | skip_and_continue | redistribute_undertrained | replace_muscle_group), replaced_muscle_group_id?, substitute_muscle_group_id?, reason?, apply_to_future_proposal_flag, created_at }`.
- **`MuscleGroupBalanceState` (Server-Derived & Cached to Phone):**
  - `{ user_id, muscle_group_id, rolling_7d_sessions, days_since_last_hit, rolling_7d_effective_sets, rolling_7d_effective_load_optional?, guardrail_status(under_trained | optimal | approaching_limit | over_trained), guardrail_reason }`.
  - *Phased rollout:* **Frequency (`rolling_7d_sessions`, `days_since_last_hit`) and effective set volume** ship first (Phase 2–3); **fatigue/intensity-weighted muscle-group load** layers into `rolling_7d_effective_load_optional` in Phase 4 without schema breakage.

### 4.3 Unified Set, Exercise Type & Intensifier Ledger (Append-Only)
- **`WorkoutSession`:** `{ id (UUIDv7), user_id, mesocycle_id, split_day_id, phase_tag(initial|intense|deload|benchmark), started_at, completed_at?, device_id, sync_status(local_draft|pending_sync|synced), readiness_tag_optional(low|normal|high), context_tags[] }`.
- **`PerformedExercise`:** `{ id (UUIDv7), session_id, program_slot_id?, planned_exercise_ref_id, actual_exercise_ref_id, swap_reason?, superset_group_id?, execution_order, structural_type, equipment_profile_snapshot, rep_target_established?, total_rep_pool_target?, timer_enabled, joint_flag_optional(ok|tight|pain), stimulus_rating_optional(low|med|high) }`.
- **`PerformedSet`:** `{ id (UUIDv7), performed_exercise_id, set_index, set_kind(warmup|working), rest_before_sec?, set_duration_sec?, avg_rep_time_sec?, prescribed_target_snapshot?, clusters: SetClusterEntry[] }`.
  - `avg_rep_time_sec = set_duration_sec / sum(working reps in clusters)` when timed; `null` when the timer is disabled, the set start was skipped, or the set has 0 completed reps (distinct from `0`).
- **`SetClusterEntry` (Ordered inline segments on one row):**
  - `{ cluster_index, cluster_type(primary|dropset|myorep_mini|myorep_match_mini|long_length_partial), weight, weight_unit, reps_completed (0 = missed lift), rir_optional?, failure_rep_marker? (the rep that failed, from 1), predicted_failure_rep?, followup_target_optional{ next_cluster_type, target_weight, target_reps }, intra_cluster_rest_sec? }`.
  - Covers Standard (`[primary]`), Dropset (`[primary, dropset...]`), Myorep (`[primary, myorep_mini...]`), Long-Length Partials (`[primary, long_length_partial]`), Giant Set (`total_rep_pool_target` accumulated across sets), Myorep Match (Set 1 sets `rep_target_established`; Sets 2..N append `myorep_match_mini` until matched), and Superset (2+ `PerformedExercise` entries sharing `superset_group_id`).

### 4.4 Two-Tier Notes System
- **`PinnedNote` (Carry-Forward, LWW):** `{ id, user_id, exercise_ref_id, program_id_optional?, content, status(active|dismissed), updated_at, version }`. Auto-displayed prominently in the active exercise card every session until edited or dismissed.
- **`SessionLogNote` (Date-Bound, Append-Only):** `{ id (UUIDv7), user_id, session_id, performed_exercise_id_optional?, content, created_at }`. Bound strictly to that workout date; displayed read-only during historical lookback.

---

## 5. Two-Policy Adaptive Intelligence Specification

### 5.1 Hybrid Bounded Residual Policy (Cold Start & Safety)
Both Macro and Micro policies follow one safety-first residual formulation executed by `lift_core` / `adaptive_engine`:

$$\pi_{\text{total}}(s) = \text{Clip}_{\mathcal{B}(s)}\!\Big(\pi_{\text{det}}(s) + \alpha(n, \sigma^2) \cdot \Delta\pi_{\text{learned}}(s)\Big)$$

- **Deterministic Baseline ($\pi_{\text{det}}$):** Day-1 usable controller enforcing mesocycle phase rules (`Initial` calibration at 2–3 RIR → `Intense` double progression & RIR progression → `Deload` volume/load clearance → `Benchmark` standardized evaluation), equipment increment quantization, and muscle-group frequency/recovery guardrails.
- **Learned Residual ($\Delta\pi_{\text{learned}}$):** Sample-efficient Hierarchical Bayesian Linear / Contextual Bandit models pooled across `Global User → Movement Pattern / Muscle Group → Exercise`, so velocity-fatigue slopes and recovery constants transfer across movements even at 1–2 sessions/week.
- **Uncertainty Gate ($\alpha(n, \sigma^2) \in [0, 1]$):** Starts at `0` on Day 1 and ramps smoothly only as sample count grows and posterior variance falls.
- **Hard Safety Bounds ($\text{Clip}_{\mathcal{B}(s)}$):** Unconditionally caps weekly load jumps (`≤ +5%` upper / `≤ +7.5%` lower, quantized to equipment increments), weekly muscle volume delta (`≤ +2` sets), disallows `RIR < 0` outside planned intensifiers, and overrides progression immediately on `joint_flag == pain`.

### 5.2 Holistic State, Action Space & Benchmark Reward Anchoring
- **Macro Policy (Server, Inter-Session):** Evaluates whole-workout state (exercise order, overlapping-muscle pre-fatigue, `MuscleGroupBalanceState` frequency/volume/load, 7d/28d systemic ACWR, skipped-day/swap adjustments, optional biofeedback masks) to emit next-session `Prescription` records (starting weight, sets, reps, target RIR/rep-time band, intensifier placement with `predicted_failure_rep` & `followup_target`) plus **advisory HITL `Recommendation` items** (`swap_exercise`, `add_volume`, `reduce_volume`, `trigger_deload`, `redistribute_after_skip`) that always require explicit user approval.
- **Micro Policy (Phone Edge WASM, Intra-Session `< 5 ms`):** Runs locally via Emscripten-compiled `lift_core` against the `< 50 KB` compiled `MicroPolicyArtifact` synced during hydration. Consumes live Set $1..N$ telemetry (`weight`, `reps`, `RIR`, `rest_before_sec`, `avg_rep_time_sec` drift, `failure_rep_marker`) plus whole-session cumulative working sets and optional readiness/joint flags to adjust Set $N+1$ load/reps/rest or intra-set drop/myorep targets. Writes full off-policy trace (`policy_version`, features, prescribed target) onto each `PerformedSet` for server-side Doubly Robust evaluation.
- **Anti-Reward-Hacking Guardrail:** Long-term cycle return weights **standardized post-deload `Benchmark` outcomes at 75%** (comparing matched-setup `e1RM` with a rep-time inflation penalty) and caps intermediate step shaping (prediction calibration, user override penalty, safety/joint-pain penalty) at **25%**.
- **Swap Continuity & Optional Biofeedback:** Swapping Exercise A → B preserves 100% of `MuscleGroupBalanceState` and systemic fatigue while widening exercise-specific uncertainty $\sigma^2$ (dropping $\alpha$ back toward deterministic calibration, with Set-1 feeler calibration for novel movements; swapping a `Benchmark` tags the cycle `benchmark_discontinuous`). Subjective signals (`readiness_tag`, `joint_flag`, `stimulus_rating`) are strictly optional 0-tap-ignorable chips with explicit missingness masks; `joint_flag == pain` acts as a hard safety override.

---

## 6. UI (Browser) — Specification & Behavior Contracts

*(Structured per `docs/web_ui_tech_spec.md` §16.3.)*

- **Scope & Users:** Single personal lifter initially across Desktop/Tablet (LAN) and Phone (offline gym PWA, later live Tailscale/cellular); structured cleanly for future multi-user web hosting and mobile authoring parity.
- **Stack (`D1–D6`):** TypeScript 5.x strict ESM (`D1`); React 19 (`D2`); Zustand + Dexie.js local-first projection/sync layer (`D3`); Vite + `tsc --noEmit` (`D4`); `pnpm` 12.x + committed lockfile with exact pins (`D5`); Biome + `tsc --noEmit` via `scripts/*_ui.sh` (`D6`).
- **Contract Binding (`D7–D11`):**
  - Channel split (`D7`): Protobuf over HTTP for request/sync bundles + **WebSocket** for live desktop updates and future live gym delta streaming.
  - State sync (`D8`): Offline pre-session hydration snapshot + append-only `IndexedDB` queue, evolving to snapshot-then-delta-stream over WebSocket when online.
  - Auth (`D9`): Stage 1 single-user LAN/Tailscale behind auth middleware seam; Stage 2 multi-user passkeys / HTTP-only session cookie + in-memory short-lived token (never `localStorage`).
  - Projection & client (`D10–D11`): Canonical Protobuf schemas in `schemas/proto/` + generated `docs/api_projection.md`; generated strict-ESM typed client via `buf` + `@bufbuild/protobuf`.
- **State & Performance (`D13`, `D14`):**
  - Optimistic policy (`D13`): **Optimistic-local** for phone live gym logging (commits immediately to Dexie with visible sync badge) + **Pessimistic** for Desktop authoring and HITL recommendation approval *(declared deviation from console-only pessimistic default, required by offline-first gym execution)*.
  - Budget tier (`D14`): **Standard** — phone input response `< 16 ms`, WASM micro-policy evaluation `< 5 ms`, LAN hydration `< 500 ms`.
- **UX Systems (`D15–D18`):** Tailwind CSS token-first styling (`D15`); Light + Dark themes with high-contrast gym dark primary (`D16`); WCAG 2.2 AA on Desktop authoring and Phone live flows with `≥ 44×44 px` phone touch targets (`D17`); English only with user-switchable `kg`/`lb` weight display (`D18`).
- **Testing (`D19`):** Vitest (L1 unit + L2 component/store/FSM/Dexie integration) + Playwright (L3 E2E including offline Airplane-Mode PWA suite); Evergreen Chrome/Edge/Firefox (Desktop) + iOS Safari (current & previous major) + Android Chrome (Mobile PWA).
- **Serving & Config (`D20`, `D21`):** C++23 `transport` serves `ui/dist/` behind Caddy TLS reverse proxy (`D20`); source maps hidden-but-archived in build outputs (`D21`). Config home: `config` watches `config/ui.json`, `transport` serves `/config/ui`.
- **Assumed Defaults:** None unanswered; all `D1–D21` items explicitly ratified by the lead.

### 6.1 Views, Routes (`D12`: Path-Based) & Behavior Contracts

| Route | Surface | Behavior Contract *(Understanding Altitude)* |
| :--- | :--- | :--- |
| `/programs`, `/programs/:id` | Desktop *(later mobile wizard)* | Lists programs and mesocycle phase status. Authoring flow steps through Goal → Split Days → Ordered Daily Exercises (Muscle Group filter selects from active `UserExerciseOverlay`, auto-populating default `EquipmentSetupProfile` collapsed behind the exercise name; `starting_weight` optional) → Benchmark designation (restricted to `standard` eligible exercises). Displays live **Muscle-Group Frequency & Volume Balance** badges as days are edited. Save sends `CreateOrUpdateProgram`; `ProgramUpdated` refreshes view; `CatalogValidationFailed` shows inline field errors. |
| `/registry` | Desktop *(later mobile drawer)* | Search/filter two-tier registry by muscle group. Creating a custom exercise, archiving a master entry, or saving collapsed equipment geometry sends `UpdateUserExerciseOverlay` / `SaveEquipmentProfile`; `UserOverlayChanged` / `EquipmentProfileSaved` updates list; failures display inline error with retry. Master entries are never deletable. |
| `/analytics`, `/recommendations` | Desktop *(later mobile cards)* | Renders `uPlot` multi-series charts (e1RM, weekly effective sets, `avg_rep_time` drift, shaded mesocycle phase bands, post-deload Benchmark deltas) and custom Tailwind muscle-group frequency/volume/load balance widgets. Recommendations queue lists pending HITL proposals with evidence; Accept/Reject/Defer sends `ResolveRecommendation` (and `ApplyApprovedRecommendation` on Accept); `RecommendationResolved` updates queue and refreshes affected program slots. |
| `/workout/today` | Phone *(primary)* | Displays offline-readiness badge (`Ready • Synced ...`), optional 1-tap session readiness pill, non-blocking **Muscle-Group Frequency/Recovery** warnings, and quick **"Skip Day / Change Muscle Focus"** action (appends `ScheduleAdjustment` locally with resolution choice `shift_schedule | skip_and_continue | replace_muscle_group`). Renders exercise list as **focus-locked accordion cards** (`Pending → ActiveExpanded → CompletedCollapsed`, always re-openable; at most one `ActiveExpanded`; linked supersets share one unified card with an alternating active slot pointer). Never auto-collapses on final keystroke; collapses only on explicit **"Complete Exercise"** tap (beside optional 1-tap Joint/Stimulus chips) or opening another card. |
| `/workout/today` *(In-Card Timer & History)* | Phone *(sub-surfaces)* | **Single-Button Auto Rest/Rep Timer** (cleanly toggleable on/off): tap to start set (`SetActive`), tap to end set (`Resting`, records `set_duration_sec` & computes `avg_rep_time_sec`), tap to start next set (records `rest_before_sec`); long-press pauses without polluting telemetry. **Inline Set Row** edits weight/reps/RIR, failure-rep marker, and sequential intensifier clusters (`dropset`, `myorep`, `long_length_partial`) and immediately invokes WASM `lift_core` to update Set $N+1$ target. **Horizontal CSS Scroll-Snap** (or Prev/Next) switches the expanded card to strictly **read-only** `HistoryLookback(-1..-X)` with distinct chrome, `Cycle Phase` badge, session log note, and one-tap **"Back to Today"** pill without stopping the active timer. Card overflow (`⋮`) supports on-the-fly Exercise Swap, Muscle-Group Override, Add/Remove Set, Pinned Note edit, and Session Note entry. |
| `/sync` | Phone / Desktop | Shows pending local append-only session queue, hydration epoch, and compiled Micro-Policy version. **"Sync Now"** (or automatic LAN/live reconnect) pushes `IngestSessionBundle` + `MergeMetadataDeltas`, then pulls `BuildHydrationBundle`; `SessionSynced` + `HydrationBundleReady` clear the queue and update the readiness timestamp; network failure keeps queue intact and shows non-blocking retry status. |

---

## 7. Toolchain & Canonical Command Set

### 7.1 C++23 Toolchain Answers (`docs/cpp23_tech_spec.md` §14 D1–D9)

| ID | Decision | Accepted Value |
| :--- | :--- | :--- |
| D1 | CMake presets | `CMakePresets.json` with named presets: `debug`, `release`, `asan`, `tsan`, `wasm` |
| D2 | Build directory layout | `build/<preset>` (`build/debug/`, `build/release/`, `build/wasm/`, etc.) |
| D3 | Task automation scripts | `scripts/` wrappers are the sole invocation vocabulary across briefs, README, and CI |
| D4 | Docker | **Dev/Build Workspace Container** (`$WS_ROOT/ws-workspaces/cpp23-web/`, invoked transparently by `scripts/` via `run.sh`) **+ Minimal Runtime Container** (`deploy/Dockerfile.runtime`) — host carries zero compilers or project build deps |
| D5 | Compiler pin | Primary **GCC 15.2+** (`libstdc++`) + **Clang 21.1+** CI cross-check; CMake 4.x + Ninja; Emscripten (`emcc`) for `wasm` preset |
| D6 | README surface | Full canonical command set verbatim |
| D7 | `user_types.h` generation | Build-generated header |
| D8 | Internal C++ modules | Plain headers everywhere |
| D9 | Warning policy | `-Wall -Wextra -Werror` on all project targets |

### 7.2 TypeScript Toolchain Answers (`docs/typescript_tech_spec.md` §14 D1–D12)

| ID | Decision | Accepted Value |
| :--- | :--- | :--- |
| D1 | Package manager & pins | `pnpm` 12.x, committed lockfile, `--frozen-lockfile` in CI, exact version pins |
| D2 | Task automation scripts | `scripts/*_ui.sh` wrappers |
| D3 | Toolchain pins | TypeScript 5.x (exact minor pinned at scaffold) + Node 24 LTS; bundler resolution with extensionless relative imports |
| D4 | Build & dev tooling | Vite + `tsc --noEmit`; content-hashed `ui/dist/` + dev proxy |
| D5 | Test tooling & E2E | Vitest (L1–L2) + Playwright (L3 E2E) |
| D6 | Quality tooling | Biome (format + lint + import-boundary rules) + `tsc --noEmit` |
| D7 | `user_types.ts` generation | Build-generated re-export module |
| D8 | Wire-type generator pin | `buf` + `@bufbuild/protobuf` over `schemas/proto/*.proto`; generated files never hand-edited |
| D9 | UI framework | React 19 |
| D10 | Browser support matrix | Evergreen Chrome/Edge/Firefox (Desktop) + iOS Safari (current & prev major) & Android Chrome (Mobile PWA) |
| D11 | Strictness extras | Baseline strict mode + `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature` |
| D12 | README surface | Full canonical command set verbatim |

### 7.3 Canonical Command Set *(Project-Root-Relative)*
```text
scripts/gen_proto.sh          # Regenerate C++23 + TypeScript Protobuf types & docs/api_projection.md
scripts/portmap.sh            # Thin portmap wrapper (installed via --into-project; never vendored) for claim/release around host port binds
scripts/build.sh <preset>     # Configure & build C++23 preset (debug | release | asan | tsan | wasm)
scripts/test.sh <preset>      # Run C++23 unit & integration tests
scripts/lint_cpp.sh           # Format/lint check for C++23
scripts/build_ui.sh           # Build WASM artifact + tsc --noEmit + Vite production ui/dist/
scripts/test_ui.sh            # Run Vitest (L1–L2) and Playwright (L3) suites
scripts/lint_ui.sh            # Run Biome check + tsc --noEmit
scripts/dev_ui.sh             # Run Vite dev server proxied to local backend (or mocked Dexie mode)
```

---

## 8. Library & Dependency Catalog

Checked `$WS_ROOT/ws-libs/`: only `embedded-c` libraries exist currently; zero `cpp23` or `typescript` base libraries exist yet. All dependencies are declared in `deps.json` with pinned refs and linked from `$WS_ROOT/ws-libs/` (or `pnpm-lock.yaml` for npm packages), never copied into the source tree.

- **New Reusable Base Libraries (`libs/base/` workshop → published to `ws-base-libs` when first needed):**
  - `ws-error-cpp23` — typed `Result<T, Error>` / `Error` value primitives (`docs/cpp23_tech_spec.md` §6).
  - `ws-bus-cpp23` — typed in-process event bus, directed command dispatch, correlation IDs, bounded ring buffers (`docs/system_architecture_spec.md` §5).
  - `ws-config-cpp23` — three-tier config merge, whitelist enforcement, field-level diffing (`docs/base_tech_spec.md` §7).
  - `ws-error-typescript` — strict ESM `Result<T, ErrorValue>` primitives matching `docs/typescript_tech_spec.md` §6.
- **Third-Party C++23 Libraries:** `Boost.Beast` / `Boost.Asio` (HTTP/WS transport), `SQLite3` (WAL persistence), `protobuf` (wire serialization), JSON parser (`nlohmann/json` for config/export), C++ test framework (pinned in `docs/testing_spec.md`), lightweight linear algebra (`Eigen` header-only, introduced in Phase 4 for Bayesian/bandit residual updates).
- **Third-Party TypeScript Packages:** `react`, `react-dom`, `vite`, `tailwindcss`, `@tanstack/react-router`, `zustand`, `dexie`, `@bufbuild/protobuf`, `uplot`, `@biomejs/biome`, `vitest`, `@playwright/test`.

---

## 9. High-Level Phased Scope Seed *(Input to Doc 5: `docs/project_plan.md`)*

| Phase | Scope & User-Testable Outcome |
| :--- | :--- |
| **Phase 0 — Scaffold & Base Primitives** | Repo layout, `CMakePresets.json`, `deps.json`, Protobuf pipeline (`buf`/`protoc`), `scripts/` canonical commands, Caddy local TLS template, initial `ws-base-libs` (`ws-error-*`, `ws-bus-cpp23`, `ws-config-cpp23`), custom PWA shell + Dexie store verifiable offline. |
| **Phase 1 — Core Domain, Registry & Desktop Authoring** | `persistence` (SQLite WAL, `user_id`-scoped), `catalog_program` (append-only Master Exercise seed, User Overlay, collapsed Equipment Setup Profiles, Program & Mesocycle Builder, Benchmark validation), unified set/cluster schema in `lift_core`, Desktop authoring UI + live muscle-group frequency balance preview. |
| **Phase 2 — Offline Phone Execution, Skipped Days & Append-Only Sync** | `session_sync` hydration/ingestion, Phone live execution UI (focus-locked accordion cards, unified superset card, single-button toggleable rest/rep timer, swipeable read-only history lookback with phase tags, two-tier notes, on-the-fly exercise/muscle-group swaps, skipped-day handling & muscle-group frequency/recovery warnings), post-session conflict-free sync. *(Gym-Ready Milestone)* |
| **Phase 3 — Deterministic Progression, WASM Micro-Policy & Analytics** | Deterministic Macro Policy (`Initial → Intense → Deload → Benchmark`), Emscripten WASM build of `lift_core` running offline Micro-Policy (`< 5 ms`), Desktop `uPlot` analytics & Benchmark views, HITL Recommendation approval workflow backed by deterministic stagnation/joint-pain/under-training heuristics. |
| **Phase 4 — Adaptive Bounded Residual RL & Load-Weighted Balance** | Hierarchical Bayesian/Contextual Bandit residual Macro & Micro trainers, Benchmark-anchored reward & eligibility-trace attribution, swap-continuity state transfer, load-weighted `MuscleGroupBalanceState`, shadow-mode off-policy evaluation harness, uncertainty-gated live activation. |
| **Phase 5 — Live Low-Bandwidth Gym Sync, Mobile Authoring Parity & Hardening** | Live WebSocket/Protobuf delta sync over Tailscale/WireGuard (`< 10 KB`/session), mobile-friendly authoring & analytics parity views sharing 100% of TS state/actions, automated DB backup/export, sanitizer/fuzzing hardening & multi-user migration verification. |
