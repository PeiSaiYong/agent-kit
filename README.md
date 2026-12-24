# agent-kit

Universal, **model-agnostic**, cloud-ready distribution of **[pstack](https://github.com/cursor/plugins/tree/main/pstack)** (by Lauren Tan, MIT License) packaged for **Antigravity**, **Claude Code**, **OpenAI Codex**, **Cursor**, and any **remote/headless agent** - across laptops, remote servers, and cloud containers.

## Model-Agnostic by Default

Upstream `pstack` skills embed Cursor model slugs (`claude-opus-5-5-xhigh-fast`, `claude-fable-5-2-high`, `gemini-4-neon-xhigh`).
`agent-kit` neutralizes that automatically:

- **Every role inherits your active session model (`inherit-parent` / `inherit`)** across Antigravity, Claude Code, Codex, Cursor, and remote agents.
- **No `/setup-pstack` required** on new machines or containers - `install.sh` writes the model-agnostic role file for each detected tool (preserving any custom file you already created unless you pass `--reset-models`).
- **Zero-quality-loss context hygiene** - `install.sh` also ensures Claude Code has `autoCompactEnabled: true`, Codex has `model_auto_compact_token_limit = 200000` without oversized `model_context_window` overrides, and adds a 3-strike retry stop rule (leaving your chosen models, reasoning effort, and service tier untouched; opt out with `--no-hygiene`).

## One-Line Install (Cloud VMs, Containers, & Laptops)

Paste this into any cloud environment startup script (Codex Cloud, Cursor Cloud, Claude Code remote container, Codespaces, or a fresh laptop):

```sh
curl -fsSL https://raw.githubusercontent.com/PeiSaiYong/agent-kit/main/install.sh | sh
```

Install for all 4 tools explicitly (even before a CLI is present):

```sh
curl -fsSL https://raw.githubusercontent.com/PeiSaiYong/agent-kit/main/install.sh | sh -s -- --all
```

Or target specific tools (`--antigravity`, `--claude`, `--codex`, `--cursor`). Re-running updates `~/.agent-kit` and refreshes your plugins idempotently.

---

## Native Per-App Install Commands

### Antigravity
```sh
agy plugin install https://github.com/PeiSaiYong/agent-kit
```

### Claude Code
```sh
claude plugin marketplace add PeiSaiYong/agent-kit
claude plugin install pstack@agent-kit --scope user
```

### OpenAI Codex
```sh
codex plugin marketplace add https://github.com/PeiSaiYong/agent-kit
codex plugin add pstack@agent-kit
```

### Cursor
In Cursor chat:
```text
/add-plugin PeiSaiYong/agent-kit
```
Or run `./install.sh --cursor` to symlink all 90 bundled skills into `~/.cursor/skills/` and agents into `~/.cursor/agents/`.

---

## What's Inside

- **`skills/`** - All 60 `pstack` skills plus the 31 bundled custom skills (91 total in native plugin installs across Antigravity, Claude Code, Codex, and Cursor, including `/poteto-mode`, 22 playbooks, `/interrogate`, `/arena`, `/swarm`, `/no-comments`, `/setup-pstack`, `/poteto-help`, and all 24 `principle-*` skills).
- **`custom-skills/`** - 31 active shared engineering, frontend/UI, cloud, and grounding skills preserved across upstream `pstack` syncs and mirrored into `skills/` and `harness/claude-code/skills/` (including **`manage-skills`**, **`astra-orchestrator`**, **`delightchat`**, **`backend-production-seams`**, **`monthly-performance-reports`**, **`opencutaway`**, **`url2mcp`**, **`modern-web-guidance`**, **`attention-ui-architect`**, **`principal-architect`**, **`axi`**, **`colab-operator`**, **`liquid-glass`**, **`langfuse`**, **`graphify`**, **`reverse-engineer-anything`**, **`google-agents-cli-*`**, and **`autoresearch`**). Running `install.sh` additionally clones and links **`design-taste-frontend`** (`Leonxlnx/taste-skill`) and **`hyperframes`** (`heygen-com/hyperframes`, 9 skills) across all 4 harnesses via `external-skills.json`.
- **`scripts/ak-skill.mjs` (`~/.local/bin/ak-skill`)** - AXI-compliant URL skill manager (`add <url> --push`, `check`, `update --all --push`, `remove <name> --push`) paired with `custom-skills-lock.json` and `external-skills.json` so pasting any GitHub, `skills.sh`, or raw `SKILL.md` link into any app installs and pushes the skill globally across all remote agents.
- **`docs/harness/`** - 1-page model-agnostic translation adapters so Cursor-authored orchestration skills map cleanly to each client:
  - [`antigravity.md`](./docs/harness/antigravity.md)
  - [`claude-code.md`](./docs/harness/claude-code.md)
  - [`codex.md`](./docs/harness/codex.md)
  - [`generic.md`](./docs/harness/generic.md) (for remote, cloud, headless, or other agent harnesses)
- **`rules/pstack-models.md`** - bundled model-agnostic `always_on` rule (`inherit` for every role) loaded automatically by Antigravity.
- **`templates/shared-baseline.md`** seeds missing or empty Antigravity, Codex, and Claude Code globals. Use `--sync-baseline` to back up and replace them. The installer links the on-demand `backend-production-seams` and `monthly-performance-reports` runbooks into `~/.agents/skills` and each selected tool's skills directory.
- **`antigravity-themes/`** - Paired Dark and Light Antigravity App UI theme plugins (`editorial-ink`, `midnight-ocean`, and `lantern-valley`) with WCAG AA palettes, syntax tokens, and animated SVG wallpapers installed automatically into `~/.gemini/config/plugins/`.
- **Per-tool manifests & agents:**
  - `plugin.json` + `agents/` for Antigravity
  - `.claude-plugin/marketplace.json` + `harness/claude-code/` for Claude Code
  - `.agents/plugins/marketplace.json` + `.codex-plugin/plugin.json` for OpenAI Codex
  - `.cursor-plugin/plugin.json` + `agents-cursor/` for Cursor

## Syncing Upstream `pstack` Updates

```sh
node scripts/sync-upstream.mjs
```

Pulls the latest `pstack` from `cursor/plugins`, regenerates the universal and Claude Code skill trees, keeps manifests aligned, and preserves all multi-harness adapters.

## License

MIT - Upstream `pstack` skills and guide are copyright Lauren Tan / Cursor ([`cursor/plugins`](https://github.com/cursor/plugins/tree/main/pstack)).
