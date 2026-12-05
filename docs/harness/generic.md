# pstack in Any Other or Remote Agent Harness

pstack skills use Cursor names and model slugs.
In any non-Cursor harness (remote agents, cloud workers, headless CLIs, OpenCode, Windsurf, or custom orchestrators), read this file once per session and map Cursor names to your harness's native tools.
`<pstack>` means the folder that holds `skills/` and `docs/` (`~/.agent-kit` or the cloned repo root).
If a Cursor field has no equivalent in your harness, drop it and say so.
Never pass a field or value a tool rejects.

## Model-Agnostic Default

- Ignore hardcoded Cursor model slugs (`claude-*`, `grok-*`, `gpt-*`, `gemini-*`) inside upstream pstack skills.
- Default every role, subagent, and worker to `inherit-parent` (omit the model override so it runs on whatever model this session is already using), unless the user explicitly asks for a specific model.
- For multi-model panels (`arena`, `interrogate`) on a single-model or single-vendor harness, run independent fresh subagents (or independent passes in isolated worktrees) using the active session model rather than failing on unavailable vendor slugs.
- For `arena cross-judge pool`, when no second vendor is configured, judge with a fresh, independent subagent on the active session model that has not seen the builders' scratch work.

## Tools

| Cursor | Generic / Remote Harness |
| --- | --- |
| `Task` | Native subagent/worker tool if available; otherwise execute independent slices sequentially in isolated git worktrees and note single-agent execution. |
| `AskQuestion` | Ask directly in chat. In headless or non-interactive runs, choose the reversible default and state what you chose and why. |
| Open a todolist, or copy steps into the todolist tool | Use your native plan/checklist tool if available; otherwise maintain a Markdown checklist in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Read `<pstack>/skills/<name>/SKILL.md` and follow it. |
| `Grep`, `Glob` | Use native search tools or shell `rg` and `rg --files`. |

## Subagent fields

| Cursor | Generic / Remote Harness |
| --- | --- |
| `subagent_type: generalPurpose` | Default worker agent. |
| `poteto-agent`, `comment-sicko` | Include the instructions from `<pstack>/harness/claude-code/agents/<name>.md` and the absolute path to `<pstack>/skills/poteto-mode/SKILL.md` in the worker prompt. |
| `readonly: true` | Use a read-only worker if available, or instruct the worker not to edit files and verify `git status` afterward. |
| `readonly: false` | Standard writable worker. |
| `environment: "cloud"` | Use an isolated git worktree (`git worktree add`) or isolated remote workspace. Name the base branch or commit in the prompt. |
| `environment: "local"` | Work in the current workspace. |
| `run_in_background: true` | Omit if unsupported. |
| `resume` | Start a fresh worker and include the prior worker's report and branch/worktree path. |
| `file_attachments` | List absolute file paths in the prompt. |

## Paths

| Cursor | Generic / Remote Harness |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.agents/skills/`, `~/.agent-kit/skills/` |
| `.cursor/rules/*.mdc` | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or your harness's instruction file. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when present locally; read the local file instead of fetching it. |

## Cursor-only features

Skip Cursor Automations (`automations/benny`), Bugbot trigger APIs, and Cursor Cloud Agent dashboard steps with a one-line note (`Skipped in this harness: <step>. <reason>.`).
Use `gh` (or your Git forge CLI/API) for PR creation, review threads, and CI checks.
