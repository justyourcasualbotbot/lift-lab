# Agent Workflow — `lift-lab`

- **Document:** Doc 6 (`docs/agent_workflow.md`)
- **Status:** Accepted *(2026-12-01)*
- **Project Name / Root:** `lift-lab`
- **Inputs:** `docs/base_tech_spec.md` (§9–§11), `docs/system_architecture_spec.md` (§15, §16.4, §16.8, §16.10, §17.3), `docs/project_understanding.md`, `docs/testing_spec.md`, `docs/git_workflow.md`, `docs/project_plan.md`

---

## 1. Roles & Strict Boundaries

Four non-overlapping roles coordinate all execution on `lift-lab`:

| Role | Owns | Explicitly Forbidden |
| :--- | :--- | :--- |
| **Main Agent** *(Planner / Coordinator / Reviewer)* | Reading specs & accepted docs (`docs/system_architecture_spec.md → docs/project_understanding.md → docs/project_plan.md → docs/testing_spec.md`); scheduling tasks via `Depends on`; dispatching self-contained briefs; reviewing Gates 1–2 results; running/coordinating Gate 3; pausing for lead token check before Gate 4A; editing `docs/project_plan.md` & `docs/worklog.md`; dispatching the version-control sub-agent. | Never writes project source code directly; never silently patches a sub-agent's output when a spec/brief gap exists (fixes the brief/spec and re-dispatches); never runs `git`/`gh` write commands once coding starts. |
| **Task Sub-Agent** *(Code / Asset Executor)* | Executing a single Task ID strictly within its `Files touched` list; reading the Stage Brief (mandatory first), Task Brief, and named `tmp/handoff/<dep-task-id>.md` + dependency `docs/worklog.md` entries; running Gates 1–2 self-verification via canonical containerized `scripts/`; writing `tmp/handoff/<task-id>.md`; appending one `---`-separated entry to `docs/worklog.md`; returning only status + handoff filename. | Never reads specs or full conversation history; never modifies files outside `Files touched`; never adds dependencies bypassing `deps.json`; never runs `git` or `gh`; never starts adjacent tasks "while at it"; never runs Gate 3 or Gate 4. |
| **Version-Control Sub-Agent** *(Single History Writer)* | All `git` and `gh` write operations (`docs/git_workflow.md` §8): verifying `git status --porcelain` matches `Files touched` exactly, staging explicitly, committing `<Task-ID>: <subject>`, branching/merging into `dev`, opening phase PRs (`dev → main`), creating annotated `phase/<N>` tags after Gate 4B sign-off, filing/closing `[Gate 4]` issues. | Never edits code, test, config, or doc files; never commits dirty trees outside `Files touched`; never runs `gh repo create` or force-pushes; never merges into `main` without lead authorization. |
| **Gate-4 Testing Sub-Agent** *(First-Line User-Level Verifier — Every Stage)* | Dispatched at **every stage gate** **only after** the lead clears the Token-Check Pause following Gates 1–3. Validates real user/consumer experience rather than merely repeating Gate-3 CI scripts: for UI/product stages, runs `tests/stage_<phase>_<stage>_user_test.md` against the live app across functionality, Desktop/Phone Light/Dark visuals, offline Airplane-Mode PWA sync, and budgets; for library/backend-only stages, acts as a **cold consumer** (given ONLY published libs/headers/READMEs or live API contracts, zero internal project context) to build & run a throwaway CLI simulator + minimal mock UI under gitignored `tmp/sandbox/stage_<phase>_<stage>/` and audit docs/ergonomics/error formatting. | Never modifies tracked project source/config/doc/manifest files to "fix as it tests" (throwaway sandbox files are permitted strictly inside gitignored `tmp/sandbox/stage_<phase>_<stage>/`); never runs `git`/`gh` write commands; never self-approves Gate 4B closure (lead sign-off is mandatory); never launches before the lead confirms token readiness. |

---

## 2. Standard Execution Cycle (Task → Stage → Phase)

1. **Dispatch:** Main agent selects the next ready Task ID(s) from `docs/project_plan.md` whose `Depends on` tasks have closed. Parallel dispatch is allowed **only** when `Files touched` lists are provably disjoint.
2. **Self-Contained Prompting:** Main agent sends the Task Sub-Agent **only**:
   - The owning **Stage Brief** (verbatim system-prompt layer),
   - The **Task Brief** (verbatim instruction layer),
   - Exact filenames of dependency handoff files (`tmp/handoff/<dep-task-id>.md`) and dependency Task IDs to look up in `docs/worklog.md`.
3. **Containerized Execution & Gates 1–2:** Task Sub-Agent executes steps within `Files touched`, invokes only canonical `scripts/` commands (which run inside `$WS_ROOT/ws-workspaces/cpp23-web/run.sh`), verifies Gates 1–2 pass, writes `tmp/handoff/<task-id>.md`, appends its `docs/worklog.md` entry, and returns a concise outcome + handoff filename.
4. **Commit:** Main agent reviews self-verify results and dispatches the **Version-Control Sub-Agent** (`docs/git_workflow.md` §8 template) with the exact `Files touched` list to commit to `dev` (or `task/<id>-<slug>`).
5. **Stage Gate — Full Gates 1–4 Closure (Every Stage):**
   - **Gate 3:** After the final task in a stage commits, main agent runs/verifies Gate 3 (Clang 21.1 cross-check, `asan`, `tsan`, `scripts/test_wasm_parity.sh`, C++ integration & SQLite storage/latency budgets, Playwright L3 E2E + Light/Dark visual + IndexedDB/transfer budgets as applicable to the stage).
   - **Token-Check Pause (Pre-4A):** Immediately after Gates 1–3 are green for **any stage**, the main agent **stops** and reports a concise **Gates 1–3 findings summary** to the lead, stating explicitly: *"Stage `<phase>.<stage>` Gates 1–3 passed — ready for Gate-4 agent testing."* No Gate-4 sub-agent runs until the lead confirms token budget and gives go-ahead.
   - **Gate 4A (Sub-Agent First Pass):** On lead go-ahead, main agent dispatches the **Gate-4 Testing Sub-Agent** to execute `tests/stage_<phase>_<stage>_user_test.md` end-to-end. Any failure becomes a `[Gate 4]` GitHub issue (via Version-Control Sub-Agent), is fixed via a targeted task through Gates 1–3, and is re-verified before moving on.
   - **Gate 4B (Lead Verification & Stage Closure):** Once Gate 4A passes cleanly, main agent hands the sub-agent report and `tests/stage_<phase>_<stage>_user_test.md` to the **lead** for final hands-on verification. The stage closes in `docs/worklog.md` (and the next stage may start) only on explicit lead sign-off.
6. **Phase Gate Closure (Final Stage of a Phase):** Closing Gate 4B on a phase's final stage (which includes prior-stage phase regression + Core Gym-Floor Smoke from Phase 2 onward) also closes the Phase Gate: the Version-Control Sub-Agent opens/merges the phase PR into `main`, tags `phase/<N>`, and closes the phase entry in `docs/worklog.md`.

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
- Run commands ONLY via canonical scripts/ wrappers (which execute inside the cpp23-web workspace container).
- Never run git or gh commands.
- Run Gates 1–2 self-verification (checking timeout realism if any test times out), write tmp/handoff/<Task-ID>.md, append one --- entry to docs/worklog.md, and return ONLY your self-verify outcome and handoff filename.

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
Validate real user/consumer experience for Stage <phase.stage> as Gate 4A (first-line verification before lead handoff) without merely repeating Gate-3 CI scripts.
- For UI / product stages: execute tests/stage_<phase>_<stage>_user_test.md end-to-end against the live app across Functionality, Visuals/Layout (Desktop 1440x900 + Phone 390x844, Light + Dark), Offline PWA, and Performance budgets.
- For library / backend-only stages (Cold-Consumer Sandbox mode): using ONLY the promoted libraries/READMEs/public contracts named below (NEVER reading internal project source, design docs, or tests), build a small throwaway sandbox strictly inside gitignored tmp/sandbox/stage_<phase>_<stage>/ (CLI simulator with scripted + interactive modes, plus minimal mock UI when TS/browser libs are in scope) so the lead can interactively observe real behavior, error formats, and wiring in Gate 4B. Record a candid Cold-Consumer Audit of docs, integration friction, and error clarity.

Rules:
- Never modify any tracked project source, config, manifest, or doc file, and never run git/gh write commands.
- Any throwaway sandbox files live strictly inside gitignored tmp/sandbox/stage_<phase>_<stage>/.
- Never pollute ~/.portmap/registry.json (use isolated temp PORTMAP_HOME for automated checks).
- Record every check/scenario PASS/FAIL with concrete measurements, screenshots/evidence paths (under tmp/handoff/gate4_stage_<phase>_<stage>/), and exact reproduction steps for any failure.

Output:
Write tmp/handoff/gate4_stage_<phase>_<stage>.md (including copy-pasteable commands for the lead to run the sandbox in Gate 4B) and return a concise summary of PASS/FAIL counts, Cold-Consumer Audit findings, measured budgets, and any blockers.
```
