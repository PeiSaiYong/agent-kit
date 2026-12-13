---
name: astra-orchestrator
description: >-
  On-demand CLI bridge (`~/.local/bin/astra`) for explicitly requested OpenAI Codex CLI tasks,
  adversarial cold diff audits (`astra review`), and token telemetry (`astra stats`). Activate ONLY
  when the user explicitly asks to use `astra` or run a cold Codex review; never auto-route normal
  coding, UI/UX, refactors, or bug fixes out of the active session model.
---

# On-Demand Astra CLI (`astra review`, `astra stats`, and Explicit Codex Delegation)

> **Activation Rule:** Do **not** automatically route normal coding, UI/UX, refactoring, or bug-fix work to `astra task`, and do **not** enforce any `<= 5`-line direct-edit cap. Edit files and run tests directly in the active session model by default. Use `~/.local/bin/astra` **only** when the user explicitly asks to delegate a task to `astra` / Codex CLI, run an adversarial cold diff review (`astra review`), or inspect Codex token telemetry (`astra stats`).

`astra` is **100% model-agnostic**: by default (`--model inherit`), it omits `-m` so Codex CLI automatically runs whatever flagship model is configured as default (or set in `~/.codex/config.toml`), and it never caps reasoning effort by model name prefix.

## 1. When Explicitly Invoked: Workflow & Anti-Waste Rules

1. **On-Demand Cold Review or Explicit Builder Delegation:**
   - **Adversarial Cold Diff Review (`astra review`):** Run `~/.local/bin/astra review --base main --intent "<goal & invariants>"` (or `--uncommitted`) before a PR or high-risk release when requested.
   - **Closed-Loop `Build -> Verify -> Cold Review -> Auto-Fix` Gate (when `astra task` is explicitly requested):** On any `workspace-write` coding task delegated to `astra`, pass `--verify "<fast-test-cmd>"` (e.g. `--verify "npm run typecheck && npx vitest run && npm run build"`). Inside one single `astra task` invocation, `scripts/astra` runs the builder, executes `--verify`, spawns a cold read-only review against the uncommitted diff, and auto-resumes for up to `2` fix rounds until `--verify` passes and cold review returns `VERDICT: CLEAN`.
2. **Caller Responsibilities (when invoking `astra`):**
   - **Skill Forwarding (`--skill <name>`):** Pass relevant domain skills from `.agents/skills/` or `~/.agents/skills/` (such as `--skill backend-production-seams`).
   - **Zero `astra watch` Polling:** Pass a generous `NotificationTimeoutSeconds` (e.g. `600`) on background `astra task` calls and wait for reactive wakeup. Never poll `astra watch --once` in a loop.
   - **Stay in Execution Phase for Mechanical Fixes:** Do not bounce from execution mode back to plan mode (`enter_plan_mode`) for mechanical test, lint, or CLI-flag fixes.
   - **Independent Final Verification (never trust self-certification):** Always inspect `git status -sb`, `git diff`, integration/build checks, and real browser/runtime logs independently.
   - **Equip & diagnose harness blocks:** `astra` passes `--trust`, `approvals_reviewer="auto_review"`, `sandbox_workspace_write.network_access=true`, and preserved `sandbox_mode` across `task`/`resume` so Codex receives `mcp__playwright` and `mcp__computer_use`.
   - **Authenticated Tools, MCPs & Deploys:** Execute `git push`, Cloudflare `wrangler deploy`, cloud CLIs, and OAuth actions directly - never pass credentials to `astra`.

## 2. The 6-Part Expert Brief

Translate the user's request into these six sections for every `astra task`, including piped prompts.
Never ask the user to reformat a request.

1. **Outcome** - State the concrete end result in one sentence. Name the audience for user-facing work.
2. **Context** - Give exact files, paths, traces, and screenshots (`--image <path>`) as relevant. Include "Read relevant modules and verify current behavior before editing."
3. **The Bar** - Say what a senior expert would refuse to ship. Supply 2-3 visual or code references when relevant.
4. **Constraints** - Include only hard boundaries and what would break if crossed.
5. **Proof / Done When** - Set a measurable check and pass the fast local check command via `--verify "<cmd>"`.
   - **Code** - Run the named command to a passing result. Report `Verified` with evidence and `Not verified` with gaps.
   - **Design** - Write a 6-line design system first. Inspect screenshots at `390px` and `1440px`.
   - **HyperFrames Video** - Write a motion spec for each scene. Inspect boundary and mid-scene stills and check inter-frame motion against the spec.
   - **Docs** - Write for one reader, lead with the answer, and remove all internal working notes.
   - **Persistent** - Set a measurable `DONE WHEN` score and a hard hour cap. Record scores and rejected approaches in `PROGRESS.md`.
6. **Time / Effort Budget** - Use `--effort high` for tiny surgical fixes. Use the defaults (`xhigh` and Fast) for full slices. Use `--effort persistent` only on explicit request with a measurable score and hour cap.

**Isolation Rule:** Never edit files while `astra task` runs in `workspace-write` mode; pass `--worktree` when fanning out parallel tasks in the same repo.

## 3. Commands

1. **Delegate UI/UX or architecture exploration (`read-only`, skips code gate automatically):**
   ```bash
   ~/.local/bin/astra task "$brief" \
     --skill attention-ui-architect --sandbox read-only --cd "$repo"
   ```
2. **Delegate implementation with closed-loop `--verify` + cold review gate (`workspace-write`):**
   ```bash
   ~/.local/bin/astra task --skill design-taste-frontend \
     --verify "npm run typecheck && npx vitest run && npm run build" \
     --cd "$repo" <<'EOF'
   Outcome: Let mobile readers use every filter without horizontal scrolling.
   Context: Read relevant modules and verify current behavior before editing. Start with Filters.tsx.
   The Bar: Match SearchBar.tsx and Toolbar.tsx. Reject clipped labels or overlapping controls.
   Constraints: Preserve filter behavior and keyboard order.
   Proof / Done When: Write a 6-line design system first. Verify zero overflow in 390px and 1440px screenshots.
   Time / Effort Budget: xhigh, Fast
   EOF
   ```
3. **Steer or relay human answers (`astra resume`):**
   - If `status: needs_context` returns, answer repo questions directly via `astra resume "$session_id" "<facts>" --cd "$repo"`.
   - If `status: needs_input` returns, ask the user, then run `astra resume "$session_id" "<user choice>" --cd "$repo"`.
   - Start a **fresh** `astra task` for unrelated new phases so old context stays clean.
4. **Standalone cold adversarial diff audit (`astra review --intent`):**
   ```bash
   ~/.local/bin/astra review --uncommitted --intent "<goal & non-negotiables>" --cd "$repo"
   ```
5. **Measure effectiveness & token efficiency (`astra stats`):**
   ```bash
   ~/.local/bin/astra stats --since 24h
   ~/.local/bin/astra stats --brain <conversation-id>
   ```
   Reports First-Wakeup Clean Rate, Internal Self-Heal Rate, Orchestrator New-Compute & Total Tokens per Task, Mid-Execution Cold-Cache Model Switches, and Polling/View Call Waste (grouped dynamically by whatever models appear in logs).
6. **Status, cached output & CLI auto-update:**
   ```bash
   ~/.local/bin/astra
   ~/.local/bin/astra view "$session_id" --full
   ~/.local/bin/astra update
   ```

## 4. Defaults, Model Inheritance & Quota Exhaustion (`status: quota_exhausted`)

- **Model defaults to `inherit`** (omits `-m` so Codex CLI / `~/.codex/config.toml` automatically tracks the newest model). Pass `--model <slug>` or `ASTRA_MODEL=<slug>` only when intentionally pinning a specific model.
- **Reasoning defaults to `xhigh`** (`--effort ultra`/`ultracode` or `--effort persistent` supported without model-prefix caps; if a runtime model rejects an effort tier, `astra` dynamically steps down once at runtime).
- **Speed defaults to `fast`** (`service_tier="priority"`). Use `--speed inherit` or `ASTRA_SPEED=inherit` to leave the Codex tier unchanged. `ultrafast` is rejected with exit code 2.
- If `astra` returns `status: quota_exhausted`, **stop immediately - never switch models or take over coding silently**. Report to the user: (1) the Codex usage-limit / reset time, (2) what slices are completed vs. remaining, and wait for user approval before switching models or continuing in the lead orchestrator.
