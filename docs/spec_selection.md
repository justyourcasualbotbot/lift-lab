# Spec Selection Record — `lift-lab`

- **Project Name:** `lift-lab`
- **Project Root:** `/srv/ai/projects/web/lift-lab` (`~/Projects/web/lift-lab`)
- **Spec Library Source:** `/srv/ai/projects/tech-specs/` (`~/Projects/tech-specs/`)
- **Date:** 2026-11-28

---

## 1. Project Summary (Self-Sufficient Seed for Doc 2)

`lift-lab` is a **local-first adaptive strength training web platform** hosted initially on a local home network and accessed via standard browsers across desktop, tablet, and phone (PWA, no native mobile apps).

- **Surfaces & Evolution:**
  - *Initial split:* Desktop/tablet as the primary authoring and analytics surface (program/mesocycle builder, two-tier exercise registry, equipment setup profiles, analytics, human-in-the-loop recommendation review); phone as the low-friction live gym execution surface (focus-locked accordion cards, unified superset cards, single-button toggleable rest/rep timer, read-only swipeable last-$X$ history lookback with cycle phase tags, two-tier notes, and lightweight on-the-fly workout edits/swaps).
  - *Later stage:* Bring desktop authoring and analytics features to mobile in a phone-friendly layout for phone-only users while keeping desktop as the power authoring surface.
- **Connectivity & Deployment Evolution:**
  - *Starting point:* Fully offline phone execution in the gym via pre-session hydration (`IndexedDB` + custom Service Worker) and append-only post-session sync upon reconnecting to the home LAN.
  - *Later stages:* Low-bandwidth live gym sync (e.g., incremental compressed deltas over Tailscale/WireGuard for personal devices), then server hardening and optional multi-user hosted deployment.
- **Core Domain Highlights:**
  - Two-tier exercise registry: append-only `MasterExercise` baseline + mutable `UserExerciseOverlay` (custom exercises, hiding/archiving, collapsed `EquipmentSetupProfile` auto-populated into programs).
  - Mesocycle loop (`Initial` → `Intense` → `Deload` → `Benchmark`, with benchmarks restricted to traditional/standard exercise types and optional/deferred starting weight).
  - Unified single-row set/cluster model covering `standard`, `giant_set`, `myorep_match`, `superset`, and intra-set intensifiers (`dropset`, `myorep`, `long_length_partials`) with `weight`, `reps`, optional `RIR`, failure-rep markers, and follow-up drop/rep targets.
  - Two-tier notes: carry-forward `PinnedNote` vs. date-bound `SessionLogNote`.
  - Two-policy adaptive intelligence layer: Macro Policy (inter-session, server) + Micro Policy (intra-session set-to-set, offline edge execution), holistic whole-workout scoring, human-in-the-loop approval for program changes, deterministic Day-1 baseline + bounded residual learning, and post-deload Benchmark reward anchoring against reward hacking.

---

## 2. Selected Spec Set (By Layer)

Upward closure chain verified: `web_ui_tech_spec.md` → `system_architecture_spec.md` → `cpp23_tech_spec.md` + `typescript_tech_spec.md` → `base_tech_spec.md`.

| Layer | Spec | Strength | Spec Summary Evidence | Prompt Signal | Role in Set |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **base** | `base_tech_spec.md` | mandated | *"shared ideas — the rules, processes, and principles every tech spec in this family carries"* | *(every set)* | Shared process, principles, contracts, planning, workflow |
| **language** | `cpp23_tech_spec.md` | language | *"applies to every project written in C++23 (with CMake as its build system)"* | *"Backend pure c++23"* | C++23/CMake realization of backend server, core domain logic, and WASM-compiled offline micro-policy |
| **language** | `typescript_tech_spec.md` | language | *"applies to every project written in TypeScript — browser-side and Node-side code alike"* | *"TS, Vite, Tailwind ... UI use react"* | Strict-mode ESM TypeScript realization of the browser PWA |
| **architecture** | `system_architecture_spec.md` | direct | *"applies to process-based software — host-side services, desktop tools, CLIs, and networked backends"* | *"Hosted on a local home network ... Backend pure c++23"* | Governs server layers, contracts, persistence, deployment |
| **architecture** *(companion)* | `web_ui_tech_spec.md` | direct | *"applies only when a project includes a browser-based UI, and it is designed to be read alongside the architecture spec"* | *"Local-First Web Architecture ... accessed via standard web browsers across desktop, tablet, and phone"* | Governs browser PWA architecture & API projection seam |

---

## 3. Accepted Stack & Rationale

- **Frontend:** TypeScript + Vite + Tailwind CSS + **React**
- **Routing:** **TanStack Router**
- **State Management:** **Zustand** (plus explicit state-machine modeling for focus-locked cards, superset slot pointers, read-only history lookback, and single-button rest/rep timer)
- **Offline Persistence & PWA:** **Dexie.js** (`IndexedDB`) + **Custom Service Worker & Web App Manifest**
- **Touch Gestures:** **Native CSS Scroll-Snap** (in-card horizontal swipe between Today and `History[-1..-X]`)
- **Charts:** **Hybrid** — Custom HTML/SVG + Tailwind for compact UI widgets (volume meters, mesocycle phase strips, inline sparklines, RIR/fatigue badges) + **`uPlot`** for multi-series time-series analytics charts
- **API / Serialization Contract:** **Protobuf** (shared TS ↔ C++23 schemas; compact payloads supporting future low-bandwidth live gym sync)
- **Backend & Core Logic:** **Pure C++23** (CMake) for HTTP/WS transport, domain/adaptive engine, and compiling the shared pure C++23 core/micro-policy library to **WebAssembly (WASM)** for bit-identical offline phone execution
- **Database:** **SQLite (WAL mode)** behind a clean repository abstraction with Day-1 `user_id` scoping on user-owned and execution tables to keep future migration to a multi-user database (e.g., PostgreSQL) straightforward
- **Objections / Trade-offs Noted:** Pure C++23 transport carries more web-plumbing and public-hardening discipline than Go/Rust; mitigated by running behind a reverse proxy (e.g., Caddy/Nginx) for TLS/HTTP2/rate limiting and keeping auth/tenancy behind clean boundaries from Day 1.

---

## 4. Rejected Near-Misses

| Spec | Why Not Selected | Would Apply If |
| :--- | :--- | :--- |
| `embedded_c_tech_spec.md` | No Embedded C or firmware code in the project | A custom MCU gym/wearable sensor firmware component joins |
| `embedded_system_spec.md` | No MCU/SoC firmware target; host server + browser PWA only | Firmware running on custom gym hardware joins |
| `hardware_tech_spec.md` | No custom electrical/PCB design work | Building custom barbell velocity sensor hardware/PCB |

---

## 5. Created Specs & Classified Gaps

- **Specs created this session:** None (all required base, language, and architecture specs existed in `/srv/ai/projects/tech-specs/`).
- **Project-specific gaps (confirmed by lead — no new universal specs; to be absorbed by `docs/project_understanding.md`):**
  1. **Adaptive Two-Policy RL & C++23→WASM Offline Micro-Policy:** Hybrid deterministic baseline + uncertainty-gated residual learning, Benchmark-anchored reward anti-hacking guardrail, compiled edge micro-policy artifact, swap-continuity state transfer, and zero-friction optional subjective biofeedback masks.
  2. **Offline-First PWA Hydration/Sync & Multi-User Migration Seam:** Pre-session hydration packs, append-only UUIDv7 execution logs, LWW metadata merges, evolution to live low-bandwidth cellular sync (Tailscale/WireGuard → hardened public server), and SQLite-to-multi-user repository/tenancy boundaries.

---

## 6. Staged Files (`docs/`)

All selected specs were **copied** (originals preserved in `/srv/ai/projects/tech-specs/`):

- `/srv/ai/projects/web/lift-lab/docs/base_tech_spec.md`
- `/srv/ai/projects/web/lift-lab/docs/cpp23_tech_spec.md`
- `/srv/ai/projects/web/lift-lab/docs/typescript_tech_spec.md`
- `/srv/ai/projects/web/lift-lab/docs/system_architecture_spec.md`
- `/srv/ai/projects/web/lift-lab/docs/web_ui_tech_spec.md`
- `/srv/ai/projects/web/lift-lab/docs/spec_selection.md` *(this selection record)*
- `/srv/ai/projects/web/lift-lab/docs/services.md` *(services, `portmap`-verified ports, Docker volumes & browser storage register)*

---

## 7. Accepted Assumptions & Open Decisions

- **Accepted Assumptions:**
  - CMake is the C++23 build system (per `cpp23_tech_spec.md`).
  - Deployment begins as single-user self-hosted on a local home network (HTTPS via local TLS/reverse proxy for PWA Service Worker support), with schema and transport boundaries kept ready for live gym sync and future multi-user hosting.
  - Phased delivery separates core manual tracking + offline sync from the deterministic progression engine and bounded adaptive RL layer.
- **Open Decisions (for `project_understanding.md` and downstream docs):**
  - Concrete C++23 HTTP/WebSocket library selection (e.g., Drogon vs. Boost.Beast / uWebSockets) and Protobuf toolchain/TS generator pin.
  - WASM toolchain choice (Emscripten vs. WASI/Clang) for compiling the shared C++23 micro-policy engine for the browser.
  - Specific LAN TLS termination approach (local CA vs. Tailscale HTTPS vs. split-horizon ACME).
  - Exact default sliding history window $X$ and equipment weight-increment defaults.
- **Proposed Changes to Existing Library Specs:** None.

---

## 8. Handoff

The next step is the doc-creation loop in `docs/base_tech_spec.md` §1–§2 — starting with **doc 2, `docs/project_understanding.md`**, whose first round ratifies the accepted stack recorded above and answers the deferred toolchain/architecture decision points against the staged spec set in `docs/`.
