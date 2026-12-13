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
   - **User Dialogue & Brief Authoring:** Clarify intent with the user, read the repository map, keep the master checklist, and translate messy conversation history into crisp 4-Part Handoff Packets for Astra.
   - **Skill Forwarding (`--skill <name>`):** Because `gpt-6.3-astra` does not auto-load `~/.agents/skills/` unless pointed to them, **always pass `--skill <skill-name>`** (repeatable) whenever a design or domain skill in `.agents/skills/` or `~/.agents/skills/` fits (e.g., `--skill attention-ui-architect`, `--skill design-taste-frontend`, `--skill emil-design-eng`, `--skill apple-design`, `--skill high-end-visual-design`, `--skill liquid-glass`).
   - **Zero-Trust Verification Gate (Doubt Astra More Than You Trust It):** Astra hallucinates easily: it may claim work is `"DONE:"` while skipping prompt requirements, leave old code intact, cite a partial test run (e.g., 16 of 35 suites) as full verification, hallucinate sandbox/read-only errors on `resume`, misjudge browser CSS rendering without seeing pixels, or suggest spend-violating cloud settings (`min_containers=1`). **Never let an Astra session check or grade its own work.** After every `astra task` or `astra resume`, run 4 independent checks yourself in Antigravity:
     1. Run `git status -sb` and read `git diff` directly against every constraint in the handoff packet.
     2. Run the **full** project verification commands (`typecheck`, full test suite, production `build`) yourself—never rely on Astra's self-reported test count.
     3. For non-trivial changes, run a **fresh cold** `astra review --uncommitted --intent "<goal & constraints>"` session (separate session ID, zero shared memory with the builder) to catch hidden edge cases.
     4. Verify UI/visual rendering via real Playwright/browser screenshots (`read_file`) and verify runtime/cloud issues via live logs and spend rules directly in Antigravity.
   - **Persistence Steering (`astra resume`):** If Astra stops at 80%, misses a user constraint, or fails a test/visual check, steer it back in via `astra resume <session_id> "<exact correction>"` until 100% verified (max 2 fix rounds before escalating to the user).
   - **Authenticated Tools, MCPs & Deploys:** Execute `git push`, Cloudflare `wrangler deploy`, Langfuse, Clerk, Figma MCP, and OAuth actions yourself in Antigravity—never pass credentials to Astra.

## 2. The 4-Part Handoff Packet (Required on Every `astra task`)

Structure every `astra task` prompt (or piped `stdin` spec) with 4 explicit sections:
1. **Goal:** Exact design proposal or behavioral/visual outcome required.
2. **Context:** Exact files/references to read, existing design tokens/components, and any screenshots (`--image <path>`) or error traces.
3. **Constraints:** Non-negotiable product rules, files **not** to touch (e.g., locked `.mp3`-hashed lines or shared CSS primitives), and responsive viewport targets.
4. **Done When:** Exact deliverable or local verification command Astra must run and pass.

**Isolation Rule:** Never edit files while `astra task` runs in `workspace-write` mode; pass `--worktree` when fanning out parallel tasks in the same repo.

## 3. Commands

1. **Delegate UI/UX or architecture design exploration (`read-only` + `--skill`):**
   ```bash
   ~/.local/bin/astra task "Propose 3 distinct layout & motion options for Podium.tsx" \
     --skill attention-ui-architect --sandbox read-only --cd <repo_path>
   ```
2. **Delegate implementation (`workspace-write` + `--skill` + optional `--image`):**
   ```bash
   cat <<'EOF' | ~/.local/bin/astra task --skill design-taste-frontend --cd <repo_path>
   Goal: ...
   Context: ...
   Constraints: ...
   Done When: ...
   EOF
   ```
3. **Steer or relay human answers (`astra resume`):**
   - If `status: needs_context` returns, answer repo questions yourself via `astra resume <session_id> "<facts>" --cd <repo_path>`.
   - If `status: needs_input` returns, ask the user in Antigravity (`ask_question` for discrete choices, plain text for open-ended feedback), then run `astra resume <session_id> "<user choice>" --cd <repo_path>`.
   - Start a **fresh** `astra task` for unrelated new phases so old context stays clean.
4. **Cold adversarial diff audit (`astra review --intent`):**
   ```bash
   ~/.local/bin/astra review --uncommitted --intent "<goal & non-negotiables>" --cd <repo_path>
   ```
5. **Status, full output & CLI auto-update:**
   ```bash
   ~/.local/bin/astra
   ~/.local/bin/astra view <session_id> --full
   ~/.local/bin/astra update
   ```

## 4. Run defaults and quota exhaustion (`status: quota_exhausted`)

`astra task`, `astra review` and `astra resume` share these defaults.

- **Reasoning defaults to `xhigh`** (Extra High reasoning depth). Pass `--effort ultra` (or `--effort ultracode`) for multi-agent automatic task delegation, or `--effort persistent` only for explicitly requested multi-hour runs.
- **Speed defaults to `fast`**. Astra passes `-c 'service_tier="priority"'` for Fast mode. Use `--speed inherit` or `ASTRA_SPEED=inherit` to leave the Codex tier unchanged. Astra rejects `ultrafast` in either the flag or environment with exit code 2.
- Run results and `astra view` show the requested speed. Check `astra watch <session_id> --once` for the applied settings, such as `[settings] model=gpt-6.3-astra | effort=xhigh | speed=fast`.
- If `astra` returns `status: quota_exhausted`, **stop immediately—never switch models or take over coding silently**. Report to the user: (1) the ChatGPT Codex usage-limit / reset time, (2) what slices are already completed vs. remaining, and wait for user approval on whether to wait for reset, switch to a lighter Codex model (`--model gpt-6.2-sol`), or finish directly in Antigravity.
