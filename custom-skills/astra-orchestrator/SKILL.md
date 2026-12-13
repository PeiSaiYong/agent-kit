---
name: astra-orchestrator
description: >-
  Model-agnostic Pure Orchestrator workflow delegating UI/UX design decisions, motion/CSS, feature coding,
  refactoring, bug fixes, and closed-loop verify/cold-review gating from Antigravity or Claude Code to
  OpenAI Codex CLI on the user's flat ChatGPT subscription while the lead orchestrator owns user dialogue,
  final independent verification, and cloud deploys.
---

# Pure Orchestrator Mode (Lead Orchestrator -> Delegated Codex Builder & Cold Reviewer)

Use `~/.local/bin/astra` (or `./scripts/astra` relative to this `SKILL.md`) so the active lead orchestrator operates strictly as Tech Lead, QA Verifier, and Release Manager, while Codex CLI (`astra`) executes creative design, hands-on coding, deterministic test checks, and cold adversarial diff reviews on the user's flat ChatGPT subscription (`$0` marginal API spend).

`astra` is **100% model-agnostic**: by default (`--model inherit`), it omits `-m` so Codex CLI automatically runs whatever flagship model is configured as default (or set in `~/.codex/config.toml`), and it never caps reasoning effort by model name prefix.

## 1. Role Split & Anti-Waste Rules

1. **Delegated Codex Builder & Internal Closed-Loop Gate (~95-100% of design, implementation & v1 self-healing):**
   - **Design & Creative Direction:** Delegate UI/UX redesign options, layout decisions, motion choreography, component styling, and gameplay/product proposals to `astra task --sandbox read-only` (with `--skill <name>`) prior to approval, and `workspace-write` when building.
   - **Closed-Loop `Build -> Verify -> Cold Review -> Auto-Fix` Gate:** On every `workspace-write` coding task, pass `--verify "<fast-test-cmd>"` (e.g. `--verify "npm run typecheck && npx vitest run && npm run build"` or `--verify "npm run verify:fast"`). Inside one single `astra task` invocation (at `0` orchestrator tokens), `scripts/astra` automatically runs the builder, executes `--verify`, spawns a separate cold read-only review against the uncommitted diff, and auto-resumes the builder for up to `2` fix rounds until `--verify` passes and cold review returns `VERDICT: CLEAN`.
   - **Tiny-Tweak Escape Hatch:** Only edit a file directly in the lead orchestrator for trivial `<= 5`-line mechanical typo, env, or config tweaks where a subprocess adds zero value.
2. **Lead Orchestrator (Briefing, Final Verification, Live QA & Cloud Ops):**
   - **Brief authoring:** Read the repository map, track user requirements, and prepare the 6-Part Expert Brief in Section 2.
   - **Skill Forwarding (`--skill <name>`):** Automatically pass one `--skill` per relevant design or domain skill in `.agents/skills/` or `~/.agents/skills/` (such as `--skill backend-production-seams` or `--skill monthly-performance-reports`). Never wait for the user to name a skill.
   - **Zero `astra watch` Polling:** Pass a generous `NotificationTimeoutSeconds` (e.g. `600`) on background `astra task` calls and wait for reactive completion wakeup. Never poll `astra watch --once` in a loop (each poll re-reads the entire orchestrator context window).
   - **Stay in Execution Phase for Mechanical Fixes:** Do not bounce from execution mode back to plan mode (`enter_plan_mode`) for test, lint, or runtime CLI-flag fixes (which wipes the prompt cache). Only return to plan mode when product behavior, architecture, or a user decision changes.
   - **Independent Final Verification (never trust self-certification):**
     1. Run `git status -sb` and read `git diff` against every requirement in the brief.
     2. Skip redundant manual `astra review` when `astra task` already reported `gate: clean (..., verify=pass, cold_review=clean)` - instead run your independent `git diff` inspection, any integration/build checks not covered by `--verify`, and real browser/Playwright/runtime log verification.
     3. If `status: needs_attention` returns with `gate_findings`, inspect the findings and either resolve directly (`<= 5` lines) or run one targeted `astra resume <session_id> "<fix>"`.
   - **Equip & diagnose harness blocks (never blame the model):** `astra` passes `--trust`, `approvals_reviewer="auto_review"`, `sandbox_workspace_write.network_access=true`, and preserved `sandbox_mode` across `task`/`resume` so Codex receives outside-sandbox `mcp__playwright` (screenshots in `/tmp/playwright-mcp`) and `mcp__computer_use` without triggering macOS Seatbelt crashes on raw browser binaries. Whenever Codex reports a sandbox or MCP block, inspect `~/.codex/config.toml` and `scripts/astra` rather than assuming the model cannot use browser tools.
   - **Authenticated Tools, MCPs & Deploys:** Execute `git push`, Cloudflare `wrangler deploy`, cloud CLIs, and OAuth actions directly in the lead orchestrator - never pass credentials to `astra`.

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
