# pstack in Antigravity

pstack skills use Cursor names. In Antigravity, read this file once per session, then map each Cursor name in a skill with the tables below. `<pstack>` means the folder that holds `skills/` and `docs/` (`~/.gemini/config/plugins/pstack`). If a Cursor field has no row, drop it and say so. Never pass a field or value the tool schema rejects.

## Model-Agnostic Default

- Ignore hardcoded Cursor model slugs (`claude-*`, `grok-*`, `gpt-*`, `gemini-*`) inside upstream pstack skills.
- Default every role and subagent to `"inherit"` (omit `Model` on `invoke_subagent`) so subagents run on whatever model this session is already using, unless `~/.gemini/config/plugins/pstack/rules/pstack-models.md` or the user explicitly specifies otherwise.
- For `arena` cross-judging or `interrogate` review panels when all entries are `inherit`, run independent fresh subagents on the active session model rather than failing because a second vendor slug is unavailable.

## Tools

| Cursor | Antigravity |
| --- | --- |
| `Task` | `invoke_subagent` |
| `AskQuestion` | `ask_question` |
| Open a todolist, or copy steps into the todolist tool | `update_steps` (and `update_focus` for fine-grained phase status). |
| Run another pstack skill (`/name` or "the **name** skill") | `read_file` on `~/.gemini/config/plugins/pstack/skills/<name>/SKILL.md` and follow it. |
| `Grep`, `Glob` | `grep_search`, `find_by_name`, or `run_command` with `rg`. |

## Subagent fields

| Cursor | Antigravity |
| --- | --- |
| `subagent_type: generalPurpose` | `TypeName: "self"` |
| `poteto-agent`, `comment-sicko` | `TypeName: "poteto-agent"`, `TypeName: "comment-sicko"` |
| `readonly: true` | `TypeName: "research"` (or `TypeName: "self"` with an explicit "do not edit files" instruction when shell/MCP access is needed, and check `git status` afterward). |
| `readonly: false` | `TypeName: "self"` (keeps full write, shell, and MCP tools). |
| `environment: "cloud"` | `Workspace: "share"` (or `"branch"` for an isolated clone). Name the branch or commit the worker checks out in `Prompt`. |
| `environment: "local"` | `Workspace: "inherit"` (default). |
| `cloud_base_branch: <b>` | Instruct the worker in `Prompt` to check out `<b>` first. |
| `run_in_background: true` | Omit. `invoke_subagent` runs asynchronously in the background by default and wakes the parent when done. |
| `resume` | `send_message` with `Recipient: <conversationId>` of the existing subagent. |
| `file_attachments` | List the absolute file paths in `Prompt`. |

## Models

| Cursor | Antigravity |
| --- | --- |
| Cursor model slugs (`claude-*`, `grok-*`, `gpt-*`, `gemini-4-neon-*`, etc.) | Never pass Cursor slugs to `invoke_subagent`. Antigravity's `invoke_subagent` `Model` accepts only `"inherit"` (default), `"pro"`, `"flash"`, and `"flash_lite"`. Omit `Model` (or use `"inherit"`) unless a role rule explicitly selects `"pro"`, `"flash"`, or `"flash_lite"`, and note the mapping when relevant. |
| `auto` or `inherit-parent` | `Model: "inherit"` (or omit `Model`). |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | `~/.gemini/config/plugins/pstack/rules/pstack-models.md`. When present with `trigger: always_on`, Antigravity loads it into every session. If the file or a role line is missing, default to `"inherit"`. |
| `/swarm` fan-out (`skills/swarm/SKILL.md`) | Use `invoke_subagent` fan-out per `skills/swarm/SKILL.md` unless the user explicitly invoked Antigravity's native `/swarm` board coordinator. |

## setup-pstack

Antigravity loads plugin rules from `~/.gemini/config/plugins/pstack/rules/*.md` into each new session, so `setup-pstack` writes its rule there. Follow its steps with these changes:

- Detect. The valid `invoke_subagent` `Model` tiers are `inherit`, `pro`, `flash`, and `flash_lite`.
- Defaults. Map roles to `inherit` (or `pro` for heavy code/review roles and `flash` for routine mechanical/verification roles) based on the user's chosen budget (`large` -> `pro`/`inherit`, `medium` -> `inherit`, `small` -> `flash`).
- Write. Write `~/.gemini/config/plugins/pstack/rules/pstack-models.md` starting with frontmatter `---\ntrigger: always_on\n---`, followed by the comment lines, `# budget`, and one line per role. Overwrite the whole file.

## Paths

| Cursor | Antigravity |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.agents/skills/`, `~/.gemini/config/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `~/.gemini/config/plugins/pstack/`, `plugin.json` |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md`, `GEMINI.md`, or `.agents/rules/*.md`. Antigravity plugin rules live in `~/.gemini/config/plugins/pstack/rules/*.md`. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when that file exists locally; read the local copy rather than fetching it. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` (and `transcript_full.jsonl` for untruncated fields). |

## Cursor-only features

Antigravity has no Cursor Automations (`automations/benny`), Bugbot trigger API, Cursor Cloud Agent dashboard, or Cursor built-in PR tool. When a step needs one, write one line in your reply, `Skipped in Antigravity: <step>. <reason>.`, then continue to the next step.

| Cursor | Antigravity |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, `SendToUser` secret requests, `automations/benny` | Skip with the one-line note. |
| Bugbot | Triage existing Bugbot review threads on GitHub PRs via `gh` CLI or GitHub MCP; skip steps that start, wait for, or configure Bugbot when absent. |
| Cursor cloud agents | `environment: "cloud"` maps to `Workspace: "share"` or `"branch"` on `invoke_subagent`. Skip dashboard-only cloud agent steps. |
| A built-in PR tool | Use `gh` CLI (e.g., `gh pr create`, `gh pr view`) or GitHub MCP tools. That is not a skip, so write no skip line. |
