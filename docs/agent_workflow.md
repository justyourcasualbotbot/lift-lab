# Agent Workflow — `lift-lab`

- **Document:** Doc 6 (`docs/agent_workflow.md`)
- **Status:** Accepted *(2026-12-01)* · **Amended:** *(2026-12-25 — aligned with `~/skills/global/AGENTS.md` model routing & cross-model review, `memory-guard`, `git-workflow`, optional Gate 3.5 External Review, updated Gate 4A non-duplication + cold-reader doc checks, and `docs/git_workflow.md` §7 Lead-only `main` merge authority)*
- **Project Name / Root:** `lift-lab`
- **Inputs:** `docs/base_tech_spec.md` (§9–§13), `docs/system_architecture_spec.md` (§15, §16.4, §16.8, §16.10, §17.3), `docs/project_understanding.md`, `docs/testing_spec.md`, `docs/git_workflow.md`, `docs/project_plan.md`, `~/skills/global/AGENTS.md`, `~/skills/memory-guard/SKILL.md`, `~/skills/git-workflow/SKILL.md`

---

## 1. Roles, Model Routing & Strict Boundaries

Model and reasoning-level selection follows `~/skills/global/AGENTS.md` (unless overridden by the lead in the prompt or a repo `AGENTS.md`): well-specified coding → Sonnet 5.6 `medium` (up to `high`); architecture/hard code/debugging → Opus 5.6 `medium` (up to `high`); review/deep audit → fresh read-only cross-model delegate (Neon `high`/`xhigh` reviews Claude's work; Opus reviews Neon's work — never self-review); Git/GitHub operations → Helium `medium` (`high` only for rebases/conflicts) using `git-workflow`; exploration/scaffolding/repetitive edits → Helium `medium`. Every heavy command (builds, full test suites, sanitizers, linters, benchmarks, container builds) MUST run through `~/skills/memory-guard/scripts/memguard` (and explicit Docker `--resource memory=...` / `--memory` caps outside `cpp23-web/run.sh`).

Four non-overlapping roles coordinate all execution on `lift-lab`:

| Role | Owns | Explicitly Forbidden |
| :--- | :--- | :--- |
| **Main Agent** *(Planner / Coordinator / Reviewer)* | Reading specs & accepted docs (`docs/system_architecture_spec.md → docs/project_understanding.md → docs/project_plan.md → docs/testing_spec.md`); scheduling tasks via `Depends on`; dispatching self-contained briefs via `delegate_task` with explicit `target.options`; reviewing Gates 1–2 results (or dispatching a fresh read-only cross-model reviewer); running/coordinating Gate 3 under `memory-guard`; pausing for Pre-4A Token Check & optional Gate 3.5; editing `docs/project_plan.md`, `docs/agent_workflow.md`, & `docs/worklog.md`; dispatching the version-control sub-agent. | Never writes project source code directly (unless the lead explicitly overrides with `@self`); never silently patches a sub-agent's output when a spec/brief gap exists; never runs `git`/`gh` write commands once coding starts; never runs heavy commands unguarded. |
| **Task Sub-Agent** *(Code / Asset Executor)* | Executing a single Task ID strictly within its `Files touched` list; reading the Stage Brief (mandatory first), Task Brief, and named `tmp/handoff/<dep-task-id>.md` + dependency `docs/worklog.md` entries; running Gates 1–2 self-verification via `~/skills/memory-guard/scripts/memguard run --need <11G\|8G\|4G> -- ./scripts/...`; writing `tmp/handoff/<task-id>.md`; returning only status + handoff filename. | Never reads specs or full conversation history; never modifies files outside `Files touched` (Main Agent appends `docs/worklog.md` so parallel `Files touched` remain disjoint); never adds dependencies bypassing `deps.json` / `ui/package.json`; never runs `git` or `gh`; never delegates again; never runs Gate 3 or Gate 4. |
| **Version-Control Sub-Agent** *(Single History Writer)* | All `git` and `gh` write operations (`git-workflow` skill → `docs/git_workflow.md` §8, one Git delegate at a time per worktree): verifying `git status --porcelain` matches `Files touched` exactly, staging explicitly, committing `<Task-ID>: <subject>`, branching/merging into `dev`, opening phase PRs (`dev → main`), creating annotated `phase/<N>` tags after Lead merge & Gate 4B sign-off, filing/closing `[Gate 4]` issues. | Never edits code, test, config, or doc files; never commits dirty trees outside `Files touched`; never runs `gh repo create`, destructive git (`reset --hard`, force-push, `clean -fd`, branch deletion), or `gh pr merge` into `main` without explicit lead authorization. |
| **Gate-4 Testing Sub-Agent** *(First-Line User-Level Verifier — Every Stage)* | Dispatched at **every stage gate** **only after** the lead clears the Pre-4A Pause following Gates 1–3 (and optional Gate 3.5). Strictly does **not** blindly re-run automated Gate 1–3 suites; validates real user/consumer experience and **cold-reader clarity of deliverable docs** (`README.md`, user/dev/agent guides): for UI/product stages, runs live UX + D22 6-band multi-display min/max spot-checks & continuous resize/orientation sweeps, Light/Dark visuals, offline Airplane-Mode PWA behavior, and runtime budgets in `tests/stage_<phase>_<stage>_user_test.md`; for library/backend-only stages, acts as a **cold consumer** (given ONLY published libs/headers/READMEs or live API contracts, zero internal project context) to build & run a throwaway CLI simulator + minimal mock UI under gitignored `tmp/sandbox/stage_<phase>_<stage>/` and audit docs/ergonomics/error formatting. | Never modifies tracked project source/config/doc/manifest files to "fix as it tests" (throwaway sandbox files are permitted strictly inside gitignored `tmp/sandbox/stage_<phase>_<stage>/`); never runs `git`/`gh` write commands; never self-approves Gate 4B closure (lead sign-off is mandatory); never launches before the lead confirms readiness. |

---

## 2. Standard Execution Cycle (Task → Stage → Phase)

1. **Dispatch:** Main agent selects the next ready Task ID(s) from `docs/project_plan.md` whose `Depends on` tasks have closed. Parallel dispatch is allowed **only** when `Files touched` lists are provably disjoint.
2. **Self-Contained Prompting:** Main agent sends the Task Sub-Agent **only**:
   - The owning **Stage Brief** (verbatim system-prompt layer),
   - The **Task Brief** (verbatim instruction layer),
   - Exact filenames of dependency handoff files (`tmp/handoff/<dep-task-id>.md`) and dependency Task IDs to look up in `docs/worklog.md`.
3. **Containerized Execution & Gates 1–2 (Under `memory-guard`):** Task Sub-Agent executes steps within `Files touched`, invokes canonical `scripts/` commands strictly through `~/skills/memory-guard/scripts/memguard run --need <11G|8G|4G> -- ...` (which sets `WS_MEMORY_LIMIT` and `CMAKE_BUILD_PARALLEL_LEVEL` for `$WS_ROOT/ws-workspaces/cpp23-web/run.sh`), verifies Gates 1–2 pass, writes `tmp/handoff/<task-id>.md`, and returns a concise outcome + handoff filename.
4. **Review, Worklog & Commit:** Main agent verifies the delegate's result (dispatching a fresh read-only cross-model reviewer when warranted), appends one `---`-separated entry to `docs/worklog.md`, and dispatches the **Version-Control Sub-Agent** (Helium `medium`, `git-workflow` skill + `docs/git_workflow.md` §8 template) with the exact `Files touched` list (including `docs/worklog.md`) to commit to `dev` (or `task/<id>-<slug>`).
5. **Stage Gate — Full Gates 1–4 Closure (Every Stage):**
   - **Gate 3:** After the final task in a stage commits, main agent runs/verifies Gate 3 strictly under `memory-guard` (Clang 21.1 cross-check, `asan`, `tsan`, `scripts/test_wasm_parity.sh`, C++ integration & SQLite storage/latency budgets, Playwright L3 E2E + D22 multi-display + Light/Dark visual + IndexedDB/transfer budgets as applicable to the stage).
   - **Pre-4A Token & Optional Gate 3.5 Pause:** Immediately after Gates 1–3 are green for **any stage**, the main agent **stops** and reports a concise **Gates 1–3 findings summary** plus an optional **Gate 3.5 External Review** recommendation (`external-code-review` skill: `ai-studio` + dedicated read-only Review-Triage Sub-Agent, `fallback` local read-only cross-model reviewer, or explicit `skip` logged in `docs/worklog.md`). No Gate-4 sub-agent runs until the lead confirms go-ahead.
   - **Gate 4A (Sub-Agent First Pass):** On lead go-ahead, main agent dispatches the **Gate-4 Testing Sub-Agent** to execute the user-level checks in `tests/stage_<phase>_<stage>_user_test.md` (without duplicating automated Gate 1–3 suites) plus deliverable-doc cold-reader clarity checks. Any failure becomes a `[Gate 4]` GitHub issue (via Version-Control Sub-Agent), is fixed via a targeted task through Gates 1–3, and is re-verified before moving on.
   - **Gate 4B (Lead Verification & Stage Closure):** Once Gate 4A passes cleanly, main agent hands the sub-agent report and `tests/stage_<phase>_<stage>_user_test.md` to the **lead** for final hands-on verification. The stage closes in `docs/worklog.md` (and the next stage may start) only on explicit lead sign-off.
6. **Phase Gate Closure (Final Stage of a Phase):** Closing Gate 4B on a phase's final stage (which includes prior-stage phase regression, Core Gym-Floor Smoke from Phase 2 onward, and mandatory **Library Lifecycle Review** per `base_tech_spec.md` §8) also closes the Phase Gate: per `docs/git_workflow.md` §7, the Version-Control Sub-Agent opens the phase PR (`dev → main`), the **lead reviews and merges** into `main`, and the Version-Control Sub-Agent creates and pushes the annotated `phase/<N>` tag on `main`, fast-forwards `dev`, and records closure in `docs/worklog.md`.

---

## 3. Escalation & Timeout Rules

### 3.1 Mandatory Escalation Paths
A sub-agent must **stop, log the blocker in `docs/worklog.md`, and escalate to the main agent** (never improvising silently) whenever any of the following occur:
- **Scope / File-Surface Expansion:** Completing the task requires modifying a file outside `Files touched` or changing a contract consumed by another task.
- **Brief Defect / Contradiction:** A step contradicts an inlined contract, references a missing symbol/path, or cannot compile as written → main agent fixes the brief/spec and re-dispatches.
- **Unlisted Dependency:** A capability requires a library not pinned in `deps.json` / `ui/package.json` → main agent evaluates via the library decision tree and issues a manifest task.
- **Dirty Tree Anomaly:** Version-Control Sub-Agent detects modified/untracked non-ignored files outside `Files touched` → halts commit immediately and escalates.
- **Lead-Only Gate:** Creating any GitHub repository/org (`lift-lab`, `ws-base-libs/*`, `ws-workspaces/cpp23-web`), rotating a fine-grained PAT, or signing off Gate 4B → main agent hands the exact request block to the lead.

### 3.2 Test Timeout Triage Rule
Whenever any automated test or E2E spec hits a timeout:
1. Diagnose **hang/deadlock/regression vs. legitimate workload** under the active preset (`asan`/`tsan` overhead, cold Playwright browser startup, WASM compile, or 10,000-case property/simulation runs).
2. Verify whether the configured timer is realistic for that specific task/test and preset.
3. Fix hangs/slowdowns first; if the work is genuinely heavier and deterministic, escalate to set an **explicit, documented per-test or per-preset timeout** rather than blindly raising global timeouts or retrying blindly.

---

## 4. Standardized Dispatch Prompt Templates

### 4.1 Task Sub-Agent Prompt Template
```text
Role: Task Sub-Agent (lift-lab) — Task <Task-ID>

Mandatory operating rules:
- Read the Stage Brief below first (it is your governing contract), then the Task Brief.
- Read ONLY the listed dependency handoff files and dependency entries in docs/worklog.md.
- Edit ONLY files listed in Files touched. Escalate immediately if anything outside Files touched or a missing dependency is needed.
- Run heavy commands ONLY through `~/skills/memory-guard/scripts/memguard run --need <11G|8G|4G> -- ./scripts/...` (which runs inside the `cpp23-web` workspace container under `WS_MEMORY_LIMIT`; exit `86` = memory limit hit, `75` = wait timeout, never a test failure).
- Never run `git` or `gh` commands.
- Run Gates 1–2 self-verification (checking timeout realism if any test times out), write `tmp/handoff/<Task-ID>.md`, and return ONLY your self-verify outcome and handoff filename (Main Agent updates `docs/worklog.md`).

Dependency handoff files to read:
- tmp/handoff/<dep-id>.md  (or "None")

=== STAGE BRIEF ===
<Verbatim Stage Brief from docs/project_plan.md>

=== TASK BRIEF ===
<Verbatim Task Brief from docs/project_plan.md>
```

### 4.2 Gate-4 Testing Sub-Agent Prompt Template *(Every Stage — Dispatched Only After Lead Token-Check Go-Ahead)*
```text
Role: Gate-4 Testing Sub-Agent (lift-lab) — Stage <phase.stage>

Objective:
Validate real user/consumer experience and cold-reader deliverable-doc clarity for Stage <phase.stage> as Gate 4A (first-line verification before lead handoff) strictly without re-running automated Gate 1–3 suites.
- For UI / product stages: execute user-level checks in tests/stage_<phase>_<stage>_user_test.md against the live app across Functionality, D22 6-band Multi-Display min/max spot-checks & live resize/orientation sweeps, Light/Dark visuals, Offline PWA, Performance budgets, and cold-reader clarity of README.md / user / dev guides.
- For library / backend-only stages (Cold-Consumer Sandbox mode): using ONLY the promoted libraries/READMEs/public contracts named below (NEVER reading internal project source, design docs, or tests), build a small throwaway sandbox strictly inside gitignored tmp/sandbox/stage_<phase>_<stage>/ (CLI simulator with scripted + interactive modes, plus minimal mock UI when TS/browser libs are in scope) so the lead can interactively observe real behavior, error formats, and wiring in Gate 4B. Record a candid Cold-Consumer Audit of docs, integration friction, and error clarity.

Rules:
- Never modify any tracked project source, config, manifest, or doc file, and never run git/gh write commands.
- Run any heavy command (build, container build, full test suite) through ~/skills/memory-guard/scripts/memguard (and explicit Docker --resource memory=... / --memory caps outside cpp23-web/run.sh).
- Any throwaway sandbox files live strictly inside gitignored tmp/sandbox/stage_<phase>_<stage>/.
- Never pollute ~/.portmap/registry.json (use isolated temp PORTMAP_HOME for automated checks).
- Record every check/scenario PASS/FAIL with concrete measurements, screenshots/evidence paths (under tmp/handoff/gate4_stage_<phase>_<stage>/), and exact reproduction steps for any failure.

Output:
Write tmp/handoff/gate4_stage_<phase>_<stage>.md (including copy-pasteable commands for the lead to run the sandbox in Gate 4B) and return a concise summary of PASS/FAIL counts, Cold-Consumer Audit findings, measured budgets, and any blockers.
```
