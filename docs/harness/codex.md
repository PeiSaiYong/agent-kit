# pstack in OpenAI Codex

pstack skills use Cursor names. In Codex, read this file once per session, then map each Cursor name in a skill with the tables below. `<pstack>` means the folder that holds `skills/` and `docs/` (`~/.agent-kit` or the installed Codex plugin root). If a Cursor field has no row, drop it and say so. Never pass a field or value a tool rejects.

## Model-Agnostic Default

- Ignore hardcoded Cursor model slugs (`claude-*`, `grok-*`, `gpt-*`, `gemini-*`) inside upstream pstack skills.
- Default every role and worker to `inherit-parent` (omit any model override) so workers run on whatever model the active Codex session is already using, unless `~/.codex/pstack-models.md` or the user explicitly specifies otherwise.
- For `arena` cross-judging or `interrogate` review panels when all entries are `inherit-parent`, run independent fresh workers on the active session model rather than failing because a second vendor slug is unavailable.

## Tools

| Cursor | OpenAI Codex |
| --- | --- |
| `Task` | Use Codex's subagent tool when available. When running single-agent, execute independent slices sequentially in isolated git worktrees and note single-agent execution. |
| `AskQuestion` | Ask directly in chat. In non-interactive `codex exec` mode, choose the reversible default and state what you chose and why. |
| Open a todolist, or copy steps into the todolist tool | Use `update_plan` if available; otherwise keep a Markdown checklist in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Read `<pstack>/skills/<name>/SKILL.md` (e.g., `~/.codex/skills/<name>/SKILL.md` or `~/.agent-kit/skills/<name>/SKILL.md`) and follow it. |
| `Grep`, `Glob` | Run shell `rg` and `rg --files`. |

## Subagent fields

| Cursor | OpenAI Codex |
| --- | --- |
| `subagent_type: generalPurpose` | Default worker agent. |
| `poteto-agent`, `comment-sicko` | Include the instructions from `<pstack>/harness/claude-code/agents/<name>.md` and the absolute path to `skills/poteto-mode/SKILL.md` in the worker prompt. |
| `readonly: true` | Instruct the worker not to edit files and check `git status` afterward. |
| `readonly: false` | Standard writable workspace worker. |
| `environment: "cloud"` | Use an isolated git worktree (`git worktree add` or `codex --worktree`). |
| `environment: "local"` | Work in the current workspace. |
| `cloud_base_branch: <b>` | Check out `<b>` in the worktree first. |
| `run_in_background: true` | Omit if not supported by the active subagent API. |
| `resume` | Start a fresh worker and include the prior worker's report and branch/worktree path. |
| `file_attachments` | List absolute file paths in the prompt. |

## Models

| Cursor | OpenAI Codex |
| --- | --- |
| Cursor model slugs (`claude-*`, `grok-*`, `gpt-*`, `gemini-4-neon-*`) | Never pass Cursor slugs to Codex tools. Default to the active Codex session model (`inherit-parent`), or use OpenAI models configured in `~/.codex/config.toml`. |
| `auto` or `inherit-parent` | Omit model override so workers inherit the active session model. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | `~/.codex/pstack-models.md` (referenced from `~/.codex/AGENTS.md`). If missing, fall back to the active session model. |

## setup-pstack

Follow `setup-pstack` with these changes for Codex:

- Detect. Use the OpenAI models enabled in your Codex account / `~/.codex/config.toml` (plus `inherit-parent`).
- Write. Write `~/.codex/pstack-models.md` (no Cursor `.mdc` frontmatter) and add a one-line reference in `~/.codex/AGENTS.md` if not already present.

## Paths

| Cursor | OpenAI Codex |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.agents/skills/`, `~/.codex/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `~/.codex/plugins/` or `~/.agent-kit/`, `.codex-plugin/plugin.json` |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md` (project root or `~/.codex/AGENTS.md`). |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when present locally; read the local file instead of fetching it. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.codex/sessions/`. |

## Cursor-only features

Codex has no Cursor Automations (`automations/benny`), Bugbot trigger API, Cursor Cloud Agent dashboard, or built-in PR tool. When a step needs one, write one line: `Skipped in Codex: <step>. <reason>.`, then continue.

| Cursor | OpenAI Codex |
| --- | --- |
| Cursor Automations (`automations/benny`, routines, webhooks, `SendToUser`) | Skip with the one-line note. |
| Bugbot | Triage existing GitHub PR review threads via `gh`; skip Bugbot trigger/wait steps when absent. |
| Cursor cloud agents | Map `environment: "cloud"` to a git worktree; skip dashboard-only cloud agent steps. |
| A built-in PR tool | Use `gh` CLI (`gh pr create`, `gh pr view`, `gh pr checks`). |
