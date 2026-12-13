---
name: astra-orchestrator
description: >-
  Pure Orchestrator workflow delegating all UI/UX & visual design decisions, motion/CSS, feature coding,
  refactoring, bug fixes, and adversarial diff reviews from Antigravity to OpenAI Codex CLI (`gpt-6.3-astra`)
  on the user's flat ChatGPT subscription while Neon/Carbon manages user dialogue, browser QA, tests, and deploys.
---

# Pure Orchestrator Mode (`Neon / Carbon = Tech Lead -> gpt-6.3-astra = Designer & Builder`)

Use `~/.local/bin/astra` (or `./scripts/astra` relative to this `SKILL.md`) so **you (Neon / Carbon) operate strictly as the Pure Tech Lead, QA Verifier, and Release Manager**, while **`gpt-6.3-astra` executes all creative design and hands-on coding** over the user's ChatGPT subscription (`$0` marginal API spend).

## 1. Pure Orchestrator Role Split

1. **Astra (`gpt-6.3-astra`) = Chief Designer & Builder (~95–100% of design & implementation):**
   - **Design & Creative Direction:** Delegate UI/UX redesign options, visual/layout decisions, motion/animation choreography, component styling, and product/gameplay mechanics proposals to `astra task` (using `--sandbox read-only` when proposing design options prior to user approval, and `workspace-write` when building).
   - **All Feature Coding, Refactors & Bug Fixes:** Delegate frontend, backend, state, scoring, and test implementation to `astra task`.
   - **Tiny-Tweak Escape Hatch:** Only edit a file directly yourself for trivial `<= 5`-line mechanical typo, env, or config tweaks where a 30s subprocess adds zero value.
2. **You (Neon / Carbon) = Pure Orchestrator, Visual/Test QA & Cloud Operator (0 feature coding):**
   - **Brief authoring.** Read the repository map, track the user's requirements and prepare the Expert Brief in Section 2.
   - **Skill Forwarding (`--skill <name>`).** Automatically pass one `--skill` per relevant design or domain skill in `.agents/skills/` or `~/.agents/skills/`. Never wait for the user to name a skill.
     - Pass `--skill backend-production-seams` for backend, database, migration, queue, cron, webhook or live-cost work.
     - Pass `--skill monthly-performance-reports` for monthly or campaign performance reports, decks or PDF reviews.
   - **Independent verification.** Astra reviews its own draft before `DONE:`. After every `astra task` or `astra resume`, verify its claims yourself in Antigravity (never let Astra self-certify):
     1. Run `git status -sb` and read `git diff` against every requirement in the brief.
     2. Run the **full** project verification commands (`typecheck`, full test suite, production `build`) yourself and check the test count.
     3. For non-trivial changes, run a **fresh cold** `astra review --uncommitted --intent "<goal & constraints>"` session (separate session ID, zero shared memory with the builder) to catch hidden edge cases.
     4. Verify UI/visual rendering via real Playwright/browser screenshots (`read_file`) and verify runtime/cloud issues via live logs and spend rules directly in Antigravity.
   - **Equip & diagnose the terminal harness (never blame the model for harness blocks):** `astra` passes `--trust`, `sandbox_workspace_write.network_access=true`, and preserved `sandbox_mode` across `task`/`resume` so Astra receives outside-sandbox `mcp__playwright` (25+ browser/vision/devtools tools, screenshots in `/tmp/playwright-mcp`) and `mcp__computer_use` (`SkyComputerUseClient` macOS CUA tools) without triggering macOS Seatbelt crashes on raw Chromium/WebKit shell launches. Whenever Astra reports a sandbox, read-only, or browser block, inspect `~/.codex/config.toml` and `scripts/astra` to fix the harness wiring rather than assuming Astra is incapable.
   - **Persistence Steering (`astra resume`):** If Astra stops at 80%, misses a user constraint, or fails a test/visual check, steer it back in via `astra resume <session_id> "<exact correction>"` until 100% verified (max 2 fix rounds before escalating to the user).
   - **Authenticated Tools, MCPs & Deploys:** Execute `git push`, Cloudflare `wrangler deploy`, Langfuse, Clerk, Figma MCP, and OAuth actions yourself in Antigravity—never pass credentials to Astra.

## 2. The 6-Part Expert Brief

As Neon/Carbon, automatically translate the user's natural request into these six sections for every `astra task`, including piped prompts.
Never ask the user to reformat a request.

1. **Outcome** - State the concrete end result in one sentence. Name the audience for user-facing work.
2. **Context** - Give exact files, paths, traces and screenshots (`--image <path>`) as relevant. Include “Read relevant modules and verify current behavior before editing.”
3. **The Bar** - Say what a senior expert would refuse to ship. Supply 2-3 visual or code references when relevant.
4. **Constraints** - Include only hard boundaries and what would break if crossed.
5. **Proof / Done When** - Set a measurable check. Specify the evidence to collect, inspect and recheck after fixes.
   - **Code** - Run the named command to a passing result. Report `Verified` with evidence and `Not verified` with gaps.
   - **Design** - Write a 6-line design system first. Inspect screenshots at `390px` and `1440px`.
   - **HyperFrames Video** - Write a motion spec for each scene. Inspect boundary and mid-scene stills and check inter-frame motion against the spec.
   - **Docs** - Write for one reader, lead with the answer and remove all internal working notes.
   - **Persistent** - Set a measurable `DONE WHEN` score and a hard hour cap. Record scores and rejected approaches in `PROGRESS.md`.
6. **Time / Effort Budget** - Use `--effort high` and “Quick (~2-5 min)” for tiny surgical fixes. Use the defaults (`xhigh` and Fast) for full slices. Use `--effort persistent` only on explicit request with a measurable score and hour cap.

**Isolation Rule:** Never edit files while `astra task` runs in `workspace-write` mode; pass `--worktree` when fanning out parallel tasks in the same repo.

## 3. Commands

1. **Delegate UI/UX or architecture design exploration (`read-only` + `--skill`):**
   ```bash
   ~/.local/bin/astra task "$brief" \
     --skill attention-ui-architect --sandbox read-only --cd "$repo"
   ```
2. **Delegate implementation (`workspace-write` + `--skill` + optional `--image`):**
   ```bash
   ~/.local/bin/astra task --skill design-taste-frontend --cd "$repo" <<'EOF'
   Outcome: Let mobile readers use every filter without horizontal scrolling.
   Context: Read relevant modules and verify current behavior before editing. Start with Filters.tsx.
   The Bar: Match SearchBar.tsx and Toolbar.tsx. Reject clipped labels or overlapping controls.
   Constraints: Preserve filter behavior and keyboard order.
   Proof / Done When: Write a 6-line design system first. Verify zero overflow in 390px and 1440px screenshots.
   Time / Effort Budget: xhigh, Fast
   EOF
   ```
3. **Steer or relay human answers (`astra resume`):**
   - If `status: needs_context` returns, answer repo questions yourself via `astra resume "$session_id" "<facts>" --cd "$repo"`.
   - If `status: needs_input` returns, ask the user in Antigravity (`ask_question` for discrete choices, plain text for open-ended feedback), then run `astra resume "$session_id" "<user choice>" --cd "$repo"`.
   - Start a **fresh** `astra task` for unrelated new phases so old context stays clean.
4. **Critic Pass (`astra resume`)** - For high-stakes UI, design or docs, resume the builder with the relevant field, then verify v2 independently.
   ```bash
   ~/.local/bin/astra resume "$session_id" "Review v1 as the harshest expert in [field], list top 5 issues ranked by impact, fix top 3, ship v2." --cd "$repo"
   ```
5. **Cold adversarial diff audit (`astra review --intent`):**
   ```bash
   ~/.local/bin/astra review --uncommitted --intent "<goal & non-negotiables>" --cd "$repo"
   ```
6. **Status, full output & CLI auto-update:**
   ```bash
   ~/.local/bin/astra
   ~/.local/bin/astra view "$session_id" --full
   ~/.local/bin/astra update
   ```

## 4. Run defaults and quota exhaustion (`status: quota_exhausted`)

`astra task`, `astra review` and `astra resume` share these defaults.

- **Reasoning defaults to `xhigh`** (Extra High reasoning depth). Pass `--effort ultra` (or `--effort ultracode`) for multi-agent automatic task delegation. Only `gpt-6.3*` models retain `persistent` effort. Other models clamp it to `ultra`.
- **Speed defaults to `fast`**. Astra passes `-c 'service_tier="priority"'` for Fast mode. Use `--speed inherit` or `ASTRA_SPEED=inherit` to leave the Codex tier unchanged. Astra rejects `ultrafast` in either the flag or environment with exit code 2.
- Run results and `astra view` show the requested speed. Check `astra watch <session_id> --once` for the applied settings, such as `[settings] model=gpt-6.3-astra | effort=xhigh | speed=fast`.
- If `astra` returns `status: quota_exhausted`, **stop immediately—never switch models or take over coding silently**. Report to the user: (1) the ChatGPT Codex usage-limit / reset time, (2) what slices are already completed vs. remaining, and wait for user approval on whether to wait for reset, switch to a lighter Codex model (`--model gpt-6.2-sol`), or finish directly in Antigravity.
