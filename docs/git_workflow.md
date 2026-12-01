# Git & GitHub Workflow — `lift-lab`

- **Document:** Doc 4 (`docs/git_workflow.md`)
- **Status:** Accepted *(2026-12-01)*
- **Project Name / Root:** `lift-lab`
- **Inputs:** `docs/base_tech_spec.md` (§3, §10), `docs/system_architecture_spec.md` (§13, §14, §17), `docs/project_understanding.md`, `docs/testing_spec.md`

---

## 1. Repository Topology & Credentials

- **App Repository:** `<lead-github-account>/lift-lab` — repository root is the project root directly (no wrapper directory).
- **Base Libraries (`ws-base-libs` org):** Promoted reusable primitives (`ws-error-cpp23`, `ws-bus-cpp23`, `ws-config-cpp23`, `ws-error-typescript`) live in dedicated repositories under `ws-base-libs`, tagged and consumed strictly via `deps.json` pins linked from `$WS_ROOT/ws-libs/`.
- **Workspace Container (`ws-workspaces` org):** The dev/build workspace image (`ws-workspaces/cpp23-web`, cloned into `$WS_ROOT/ws-workspaces/cpp23-web/`) lives as its own repository under `ws-workspaces` (lead-created, never a build dependency of app code).
- **Transport & Auth:**
  - `git` uses SSH (`origin → git@github.com:<owner>/lift-lab.git`); credentials are never embedded in remote URLs.
  - `gh` CLI authenticates via a scoped **fine-grained PAT** with finite expiry (verified before use; never logged, stored in repo files, or committed).
  - **Repository and organisation creation is lead-only.** Agents prepare the exact repo request block and verify reachability after creation; agents never run `gh repo create`.

---

## 2. Branch Model

Two long-lived branches (`main` + `dev`), plus optional short-lived task branches for parallel tasks or larger refactors:

| Branch | Role | Who Writes | Merge / Landing Rule |
| :--- | :--- | :--- | :--- |
| **`main`** | Stable, phase-gated live version | Merges from `dev` only (via PR) | Merges **only at closed Phase Gates** after Gates 1–3, Gate 4A (sub-agent pass), and Gate 4B (lead sign-off) all pass. Tagged `phase/<N>` immediately upon merge. |
| **`dev`** | Active buildable integration branch | Version-control sub-agent (serial) | Receives one commit per completed task after **Gates 1–2** pass (always buildable). Stage gates close on `dev` after **Gate 3** passes. |
| **`task/<id>-<slug>`** *(optional)* | Short-lived isolation for parallel or multi-step work | Version-control sub-agent | Branched from `dev`; merged cleanly back to `dev` once Gates 1–2 pass, then deleted. |

**Immutable History Rules:**
- Never rewrite published history; never force-push `main` or `dev`.
- Mistakes in published history are corrected with forward commits (`git revert`).
- Every commit landing on `dev` or `main` must leave the branch buildable with Gates 1–2 green.

---

## 3. Commit Discipline & Message Format

- **One logical unit per commit (minimum one commit per Task ID):** Never combine two tasks' `Files-touched` surfaces in a single commit.
- **Deliberate staging:** Stage only explicit paths from the task's `Files-touched` list and inspect `git diff --cached` before every `git commit`.
- **Manifest-only pin commits:** Third-party and `ws-base-libs` version pins change **only** in dedicated `deps.json` / `pnpm-lock.yaml` commits—never mixed with feature code.
- **Subject format (`≤ 72` chars, imperative mood, no trailing period):**
  - *Plan tasks:* `<Task-ID>: <imperative summary>`
    - Example: `1.2.3: enforce append-only master exercise registry`
  - *Docs / Planning / Manifest:* `<scope>: <imperative summary>`
    - Examples: `docs: accept git_workflow.md`, `deps: pin ws-bus-cpp23 v0.1.0`
- **Optional body:** Wrapped at 72 chars; explains non-obvious trade-offs, generated-file triggers, or issue links (`Closes #<N>`).

---

## 4. `.gitignore` Baseline

Committed before the first source file so build outputs and ephemeral state never enter history:
- `build/`, `tmp/` (`tmp/scratchpad/`, `tmp/handoff/`), `ui/dist/`, `ui/node_modules/`
- Local databases & runtime files (`*.db`, `*.db-wal`, `*.db-shm`, `*.log`)
- Local TLS certificates/keys, `.env*`, and OS/IDE scratch files

---

## 5. Tags & Releases

- **Phase Gate Tags:** Annotated tags created by the version-control sub-agent on `main` when a phase closes: `phase/0`, `phase/1`, `phase/2`, `phase/3`, `phase/4`, `phase/5`.
  - Command pattern: `git tag -a phase/<N> -m "Phase <N>: <milestone summary>"`
- **Version Releases:** Annotated SemVer tags (`v0.1.0`, `v0.2.0`, `v1.0.0`) starting at the Phase 2 Gym-Ready milestone, with GitHub release notes generated from closed phase tasks and Gate-4 checklists.

---

## 6. Issue Workflow (Gate-4 Failures & Defects)

- Every defect surfaced during **Gate 4A (sub-agent pass)** that cannot be fixed within the active task cycle, and every failure during **Gate 4B (lead verification)**, is recorded as a GitHub Issue so findings remain durable and searchable.
- **Required Issue Fields:**
  - Title: `[Gate 4] <Phase/Stage/Task ID>: <concise failure summary>`
  - Body: affected Phase/Stage/Task IDs, checklist item reference (`tests/phase<N>_user_test.md`), canonical reproduction steps, expected vs. actual behavior, and relevant logs/metrics.
  - Labels: `gate-4` (or `bug`) plus surface label (`backend`, `ui`, `wasm`, `sync`, `perf`, `visual`).
- **Closure Rule:** An issue closes only after the fix lands with Gates 1–3 green **and** the failed Gate-4 checklist item is re-run and confirmed passing.

---

## 7. `gh` & Git Authority Matrix

| Operation | Version-Control Sub-Agent | Lead Only |
| :--- | :---: | :---: |
| `git status`, `diff`, `log`, `add` *(explicit paths)*, `commit` | Yes *(on main agent instruction)* | Yes |
| `git checkout -b task/...`, merge `task/... → dev`, `git push origin dev` | Yes *(after Gates 1–2 pass)* | Yes |
| `git tag -a phase/<N>` & push tag | Yes *(only after Gate 4B lead sign-off)* | Yes |
| `gh pr create` (`dev → main` at Phase Gate), `gh pr view/checks` | Yes | Yes |
| `gh issue create/comment/close` *(Gate-4 findings & fixes)* | Yes | Yes |
| `gh pr merge` into `main` | No *(unless explicitly authorized per PR)* | **Lead** |
| Create GitHub repos or orgs (`lift-lab`, `ws-base-libs/*`) | **Forbidden** | **Lead** |
| Create/rotate fine-grained PATs, branch protection, force-push | **Forbidden** | **Lead** |

---

## 8. Version-Control Sub-Agent Contract & Invocation Template

Per `docs/system_architecture_spec.md` §17.3, **one dedicated version-control sub-agent owns all `git` and `gh` write operations** once coding starts. Code-writing sub-agents never run `git` or `gh` commands; they edit files, pass Gates 1–2, write their handoff file, and stop.

**Strict Guardrails for the Version-Control Sub-Agent:**
- Never edit source, config, test, or doc code files—only stage, commit, branch, merge, tag, push, or run authorized `gh` commands.
- Before staging, compare `git status --porcelain` against the main agent's supplied `Files-touched` list. If **any** modified or untracked non-ignored file lies outside `Files-touched`, **stop immediately without committing** and report the anomaly to the main agent as a scope escalation.
- Never commit when Gates 1–2 are not confirmed passing.
- Return only factual results: commit SHA, branch, tag name, PR URL, or issue number (or anomaly report).

### Standard Invocation Prompt Template *(Main Agent → Version-Control Sub-Agent)*

```text
Role: Version-Control Sub-Agent (lift-lab)
Action: <commit_task | close_stage_gate | open_phase_pr | tag_phase_gate | file_gate4_issue>

Context:
- Branch: <dev | task/<id>-<slug> | main>
- Task / Stage / Phase ID: <e.g., 1.2.3>
- Goal summary: <1-line imperative description>
- Gate status: <Gate 1 PASS, Gate 2 PASS [, Gate 3 PASS, Gate 4B SIGNED OFF]>
- Expected Files-touched (exact relative paths):
  - <path/to/file1>
  - <path/to/file2>

Required operations:
1. Verify `git status --porcelain` matches ONLY the Expected Files-touched list above (halt and escalate on any unexpected dirty file).
2. Stage the listed files explicitly and review `git diff --cached` (confirm no secrets, build outputs, or tmp/ artifacts).
3. Commit with message: `<Task-ID>: <imperative subject>` (+ optional body if provided).
4. <Push branch / create PR / create annotated tag phase/<N> / file or close GitHub issue #N>.

Return: commit SHA, branch/push status, and any tag/PR/issue URL or anomaly.
```
