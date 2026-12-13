---
name: astra-orchestrator
description: >-
  Hands-free cross-model orchestration routing OpenAI Codex CLI (`gpt-6.3-astra`) from Antigravity or
  Claude Code as an evidence-grounded adversarial diff reviewer, 2-strike bug unsticker, or surgical
  engine coder on the user's flat ChatGPT subscription. Load automatically on 3+ file changes,
  backend/security/state logic, 2-strike test failures, contested architecture, or explicit Astra requests.
---

# Astra Orchestrator (`Neon / Carbon -> gpt-6.3-astra`)

Use `~/.local/bin/astra` (or `./scripts/astra` relative to this `SKILL.md`) to orchestrate **`gpt-6.3-astra`** over the user's ChatGPT subscription (`$0` marginal API spend). `astra` auto-runs `codex update` every 12 hours, forces `approval_policy="never"` so headless calls never freeze, and defaults to `xhigh` reasoning effort so bounded tasks do not spin in multi-hour `persistent` loops.

## 1. Hands-Free Routing Matrix (Avoid the Translation Tax)

Do **not** blindly offload every edit to Astra—cross-model serialization on small tasks adds 45–90s latency and drops nuanced chat context ("Translation Tax"). Route automatically by workload:

- **Execute Directly Yourself (Neon / Carbon — ~80% of steps):**
  - Whole-repo discovery, planning, user pushback, and checklist tracking.
  - UI/UX, CSS, React layout, and live browser / Playwright visual verification.
  - 1–2 file straightforward wiring, copy updates, and refactors.
  - All MCP integrations, OAuth flows, GitHub pushes, and cloud deploys (Langfuse, Cloudflare, Figma, Clerk, Chrome DevTools). **Never** pass credentials or MCP tasks to Astra.
- **Auto-Route to `gpt-6.3-astra` (~20% of steps — Highest Signal):**
  1. **Pre-Ship Cross-Vendor Adversarial Review (Mandatory on 3+ file or backend/security/state changes):** Once your deterministic checks (`typecheck` / `test` / `build`) pass, run `astra review --uncommitted --intent "<goal & constraints>"` before declaring work complete.
  2. **2-Strike Unstick Escalation:** If your own fix fails the same test, build, or bug reproduction **twice** in a row (before hitting the 3-strike hard stop), hand the failing slice to `astra task` for a fresh model lineage.
  3. **Self-Contained High-Risk Logic / Engine Modules:** Dense state machines, scoring/referee engines, parser/SQL/queue scheduling invariants, or migrations with clear file boundaries and input/output tests.
  4. **Contested Architecture / Second Opinion:** Run `astra task --sandbox read-only` to stress-test a high-stakes architecture plan for blind spots before editing code.

## 2. The 4-Part Handoff Packet (Required on Every `astra task`)

Never send vague one-liners to a stateless worker. Structure every `astra task` prompt (or piped `stdin` spec) with 4 explicit sections:
1. **Goal:** Exact behavioral outcome required.
2. **Context:** Exact file paths to read/modify and any failing test output or trace.
3. **Constraints:** Non-negotiable invariants, files **not** to touch, and existing patterns to preserve.
4. **Done When:** Exact local verification command Astra must run and pass (e.g., `npx vitest run test/scorer.test.ts`).

**Isolation Rule:** Never edit overlapping files while `astra task` is running in `workspace-write` mode. Either wait for `astra task` to return or pass `--worktree`.

## 3. Commands

1. **Pre-ship evidence-only adversarial review (`read-only`, always pass `--intent`):**
   ```bash
   ~/.local/bin/astra review --uncommitted --intent "<1-sentence user goal & non-negotiables>" --cd <repo_path>
   ~/.local/bin/astra review "Focus on race conditions and auth boundaries" --base main --intent "<goal>" --cd <repo_path>
   ```
   *(Passing `--intent` prevents the "Missing Context Trap" where a blind diff reviewer flags intentional design choices, and enforces S0/S1 reproducible findings only—zero style nitpicks.)*
2. **Surgical coding slice or 2-strike bug fix (`workspace-write`):**
   ```bash
   cat <<'EOF' | ~/.local/bin/astra task --cd <repo_path>
   Goal: ...
   Context: ...
   Constraints: ...
   Done When: ...
   EOF
   ```
3. **Resume an in-progress pause (`NEEDS_INPUT` / `NEEDS_CONTEXT`) vs. Fresh worker:**
   - Use `astra resume <session_id> "<answer>" --cd <repo_path>` **only** when answering a mid-task question or immediate missing seam on the same slice.
   - Start a **fresh** `astra task` for any new ticket or next phase so stale context never pollutes the new brief.
4. **Inspect full output or status:**
   ```bash
   ~/.local/bin/astra
   ~/.local/bin/astra view <session_id> --full
   ```

## 4. Verification & 2-Round Reconciliation Cap

- **`git diff` + Deterministic Tests = Ground Truth:** Never trust Astra's `"DONE:"` text summary alone—always inspect `git diff --stat` / modified hunks and run the repo's test suite yourself.
- **Reconcile Every S0/S1 Review Finding (Max 2 Rounds):** For each finding from `astra review`, verify it against the real code/tests—fix confirmed bugs (writing a regression test first when practical) and drop false positives that contradict full-file invariants. Cap fix-and-re-review loops at **2 rounds maximum** before escalating to the user.
- **Relay `status: needs_input` / `status: needs_context`:** Answer `needs_context` repo questions yourself via `astra resume`; surface genuine `needs_input` product choices to the user in Antigravity (`ask_question` for discrete options, plain text for open-ended/yes-no), then resume Astra.
