---
name: astra-orchestrator
description: >-
  Orchestrate OpenAI Codex CLI (`gpt-6.3-astra`) from Antigravity or Claude Code as a surgical coder,
  algorithm specialist, or cold adversarial code reviewer using the user's existing ChatGPT subscription.
  Use whenever the user mentions Astra, Codex, cross-model orchestration/review, or when a complex logic,
  scoring, refactoring, or bug-audit slice benefits from `gpt-6.3-astra` while Neon/Carbon manages persistence.
---

# Astra Orchestrator (`Neon / Carbon -> gpt-6.3-astra`)

Use the bundled AXI wrapper (`~/.local/bin/astra`, or `./scripts/astra` relative to this `SKILL.md`) to delegate bounded local coding slices and cold adversarial diff reviews to **`gpt-6.3-astra`** over the user's flat ChatGPT subscription (`$0` marginal API spend).

## Architecture & Role Split

1. **You (Neon / Carbon) are the Persistent Tech Lead:**
   - Own whole-repository context, task decomposition, checklists, MCP tools (Langfuse, Cloudflare, Figma, Clerk, Chrome DevTools), browser verification, git pushes, and cloud deploys.
   - Never delegate OAuth flows, MCP plugins, or cloud deployments to Astra. Keep Astra strictly on **local files and local tests** so cross-app auth popups never happen.
2. **Astra (`gpt-6.3-astra`, auto-falling back to `gpt-6.2-astra` on ProLite tiers) is the Surgical Sniper & Cold Judge:**
   - Send Astra tight, self-contained specs (1–5 files, clear acceptance tests, explicit invariants).
   - `astra` automatically overrides ambient `persistent` config with `xhigh` reasoning effort by default so bounded tickets finish fast instead of spinning for hours (pass `--effort persistent` or `--effort max` only when explicitly warranted), and automatically falls back from `gpt-6.3-astra` to `gpt-6.2-astra` for 6 hours (or until `~/.codex/auth.json` changes) when the signed-in ChatGPT plan gates `6.3`.

## Commands

Run `~/.local/bin/astra` (falls back to `<this-skill-dir>/scripts/astra`):

1. **Check status & recent threads (no arguments):**
   ```bash
   ~/.local/bin/astra
   ```
2. **Delegate a bounded coding task (`workspace-write`):**
   ```bash
   ~/.local/bin/astra task "<focused spec, files, and acceptance checks>" --cd <repo_path>
   ```
   - Pipe large file context or specs cleanly via `stdin`:
     ```bash
     cat spec.md | ~/.local/bin/astra task "Implement this spec and run unit tests" --cd <repo_path>
     ```
   - Add `--worktree` when running parallel slices so Astra works in an isolated Git worktree without colliding with edits on the active branch.
3. **Run a cold, unbiased adversarial diff review (`read-only`):**
   ```bash
   ~/.local/bin/astra review --uncommitted --cd <repo_path>
   ~/.local/bin/astra review "Check for race conditions, auth bypass, and edge cases" --base main --cd <repo_path>
   ```
4. **Resume an existing Astra thread (`SESSION_ID`):**
   ```bash
   ~/.local/bin/astra resume <session_id> "<answer or follow-up correction>" --cd <repo_path>
   ```
5. **Read full untruncated output (when `message` exceeds 2,400 chars):**
   ```bash
   ~/.local/bin/astra view <session_id> --full
   ```

## Handling Astra's Return `status` (The Relay & Persistence Loop)

Every `astra` run prints structured fields (`status`, `session_id`, `message`):

- **`status: needs_context`** — Astra paused because it needs repo facts you already know or can look up. Answer it yourself immediately via `astra resume <session_id> "<repo facts>"` without interrupting the user.
- **`status: needs_input`** — Astra hit a genuine product/design decision for the human. Relay the question to the user in Antigravity (use `ask_question` for discrete multiple-choice forks, or plain chat text for open-ended/yes-no questions). Once the user replies, run `astra resume <session_id> "<user decision>"`.
- **`status: done`** — **Never trust "done" blindly.** Inspect `git diff` and run the repo's deterministic test suite yourself. If Astra stopped at 70%, forgot an adjacent seam, or broke a test, call `astra resume <session_id> "<exact failing test or missing seam>"` to push it to 100% completion before reporting back to the user.
- **Auth expired (`error: Codex is not authenticated`)** — Tell the user in one sentence to run `codex login` (or `codex login --device-auth`) in Antigravity's terminal (`Ctrl+\``).
