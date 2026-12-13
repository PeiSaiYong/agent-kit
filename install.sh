#!/bin/sh
set -eu

REPO_URL="${AGENT_KIT_REPO:-https://github.com/PeiSaiYong/agent-kit.git}"
REPO_SLUG="${AGENT_KIT_SLUG:-PeiSaiYong/agent-kit}"
KIT_DIR="${AGENT_KIT_DIR:-$HOME/.agent-kit}"

DO_ANTIGRAVITY=0
DO_CLAUDE=0
DO_CODEX=0
DO_CURSOR=0
EXPLICIT_TARGET=0
NO_PULL=0
RESET_MODELS=0
NO_HYGIENE=0

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Install or update model-agnostic pstack from PeiSaiYong/agent-kit globally for
AI coding tools on laptops, remote servers, and cloud containers.

Options:
  --all           Install for all 4 tools (Antigravity, Claude Code, Codex, Cursor)
  --antigravity   Install for Antigravity
  --claude        Install for Claude Code
  --codex         Install for OpenAI Codex
  --cursor        Install for Cursor
  --reset-models  Overwrite existing pstack-models rules with model-agnostic defaults
  --no-hygiene    Skip automatic compaction/retry hygiene checks on local configs
  --no-pull       Skip git pull when $AGENT_KIT_DIR already exists
  --dir <path>    Override local checkout directory (default: ~/.agent-kit)
  -h, --help      Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --all)
      DO_ANTIGRAVITY=1
      DO_CLAUDE=1
      DO_CODEX=1
      DO_CURSOR=1
      EXPLICIT_TARGET=1
      ;;
    --antigravity) DO_ANTIGRAVITY=1; EXPLICIT_TARGET=1 ;;
    --claude) DO_CLAUDE=1; EXPLICIT_TARGET=1 ;;
    --codex) DO_CODEX=1; EXPLICIT_TARGET=1 ;;
    --cursor) DO_CURSOR=1; EXPLICIT_TARGET=1 ;;
    --reset-models) RESET_MODELS=1 ;;
    --no-hygiene) NO_HYGIENE=1 ;;
    --no-pull) NO_PULL=1 ;;
    --dir)
      shift
      KIT_DIR="$1"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

have() {
  command -v "$1" >/dev/null 2>&1
}

sync_repo() {
  if [ -d "$KIT_DIR/.git" ]; then
    if [ "$NO_PULL" -eq 0 ]; then
      echo "Updating $KIT_DIR..."
      git -C "$KIT_DIR" pull --ff-only origin main || echo "Warning: git pull skipped (offline or local changes)."
    fi
  else
    echo "Cloning $REPO_URL into $KIT_DIR..."
    git clone --depth 1 "$REPO_URL" "$KIT_DIR"
  fi
}

link_dir_entries() {
  src_dir="$1"
  dst_dir="$2"
  mkdir -p "$dst_dir"
  for item in "$src_dir"/*; do
    [ -e "$item" ] || continue
    base="$(basename "$item")"
    target="$dst_dir/$base"
    if [ -L "$target" ]; then
      rm -f "$target"
      ln -s "$item" "$target"
    elif [ ! -e "$target" ]; then
      ln -s "$item" "$target"
    else
      echo "  [skip] $target already exists as a regular file/dir (not overwriting)"
    fi
  done
}

write_model_rule() {
  dest="$1"
  mode="$2"
  if [ -f "$dest" ] && [ "$RESET_MODELS" -eq 0 ]; then
    echo "  [keep] $dest already exists (use --reset-models to reset to inherit-parent)"
    return 0
  fi
  mkdir -p "$(dirname "$dest")"
  case "$mode" in
    antigravity)
      cat >"$dest" <<'EOF'
---
trigger: always_on
description: Model-agnostic pstack defaults (every role inherits the active session model)
---
# pstack model configuration (model-agnostic default from agent-kit).
# Every role inherits the parent session's selected model unless you explicitly override it.
# Re-run /setup-pstack at any time to customize individual roles.
# defaults: 3
# budget: large (xhigh)
feature, refactoring: inherit
bug-fix: inherit
perf-issue: inherit
hillclimb: inherit
judgment and prose: inherit
arena runners: inherit, inherit
arena cross-judge pool: inherit
swarm workers: inherit
interrogate reviewers: inherit, inherit
EOF
      ;;
    cursor)
      cat >"$dest" <<'EOF'
---
description: Model-agnostic pstack defaults (every role inherits the active session model)
alwaysApply: true
---
# pstack model configuration (model-agnostic default from agent-kit).
# Every role inherits the parent session's selected model unless you explicitly override it.
# Re-run /setup-pstack at any time to customize individual roles.
# defaults: 3
# budget: large (xhigh)
feature, refactoring: inherit-parent
bug-fix: inherit-parent
perf-issue: inherit-parent
hillclimb: inherit-parent
judgment and prose: inherit-parent
arena runners: inherit-parent, inherit-parent
arena cross-judge pool: inherit-parent
swarm workers: inherit-parent
interrogate reviewers: inherit-parent, inherit-parent
EOF
      ;;
    claude|codex)
      cat >"$dest" <<'EOF'
# pstack model configuration (model-agnostic default from agent-kit).
# Every role inherits the parent session's selected model unless you explicitly override it.
# Re-run /setup-pstack at any time to customize individual roles.
# defaults: 3
# budget: large (xhigh)
feature, refactoring: inherit-parent
bug-fix: inherit-parent
perf-issue: inherit-parent
hillclimb: inherit-parent
judgment and prose: inherit-parent
arena runners: inherit-parent, inherit-parent
arena cross-judge pool: inherit-parent
swarm workers: inherit-parent
interrogate reviewers: inherit-parent, inherit-parent
EOF
      ;;
  esac
  echo "  [ok] Wrote model-agnostic rule: $dest"
}

ensure_codex_agents_ref() {
  agents_md="$HOME/.codex/AGENTS.md"
  mkdir -p "$HOME/.codex"
  if [ -f "$agents_md" ] && grep -q "pstack-models.md" "$agents_md"; then
    return 0
  fi
  cat >>"$agents_md" <<'EOF'

<!-- agent-kit:pstack-models:start -->
For pstack skills, read `~/.codex/pstack-models.md` for role model defaults (model-agnostic: inherit the active Codex session model unless overridden).
<!-- agent-kit:pstack-models:end -->
EOF
  echo "  [ok] Added pstack-models.md pointer to $agents_md"
}

ensure_verify_problem_rule() {
  verify_file="$1"
  fallback="${2:-}"
  # Claude can load a standalone rule until the user creates CLAUDE.md.
  if [ -n "$fallback" ] && [ ! -f "$verify_file" ]; then
    verify_file="$fallback"
  fi

  phrase='User suggestions may sometimes be incorrect'
  rule_line=$(grep -F "$phrase" "$KIT_DIR/rules/verify-problem-first.md")
  verify_block="<!-- agent-kit:verify-problem:start -->
$rule_line
<!-- agent-kit:verify-problem:end -->"
  if [ ! -f "$verify_file" ] || ! grep -Fq "$phrase" "$verify_file"; then
    if [ -s "$verify_file" ]; then printf '\n' >> "$verify_file"; fi
    printf '%s\n' "$verify_block" >> "$verify_file"
    echo "  [ok] Added problem verification rule to $verify_file"
  fi

  # Retire only an unmodified standalone copy once CLAUDE.md contains the rule.
  if [ "$verify_file" != "$fallback" ] && [ -f "$fallback" ] &&
     printf '%s\n' "$verify_block" | cmp -s - "$fallback"; then
    rm "$fallback"
  fi
}

apply_hygiene() {
  if [ "$NO_HYGIENE" -eq 1 ]; then
    return 0
  fi
  if ! have python3; then
    echo "  [skip] python3 not found; skipping automatic config hygiene"
    return 0
  fi
  echo "==> Applying zero-quality-loss context hygiene..."
  DO_CLAUDE="$DO_CLAUDE" DO_CODEX="$DO_CODEX" python3 - <<'PY'
import datetime, json, os, re, shutil

home = os.path.expanduser("~")
ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")

def backup(path):
    bak = f"{path}.bak-agent-kit-{ts}"
    shutil.copy2(path, bak)
    return bak

# 1. Claude Code: ensure autoCompactEnabled is true (never touches model/effort)
if os.environ.get("DO_CLAUDE") == "1":
    cc_settings = os.path.join(home, ".claude", "settings.json")
    if os.path.isfile(cc_settings):
        try:
            with open(cc_settings, "r", encoding="utf-8") as f:
                data = json.load(f)
            if data.get("autoCompactEnabled") is not True:
                bak = backup(cc_settings)
                data["autoCompactEnabled"] = True
                with open(cc_settings, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2)
                    f.write("\n")
                print(f"  [ok] Enabled autoCompactEnabled=true in {cc_settings} (backup: {bak})")
            else:
                print(f"  [ok] Claude Code autoCompactEnabled already true")
        except Exception as e:
            print(f"  [warn] Could not update {cc_settings}: {e}")

    cc_md = os.path.join(home, ".claude", "CLAUDE.md")
    if os.path.isfile(cc_md):
        text = open(cc_md, "r", encoding="utf-8").read()
        if "Failure & Retry Limit" not in text and "agent-kit:hygiene:start" not in text:
            with open(cc_md, "a", encoding="utf-8") as f:
                f.write(
                    "\n<!-- agent-kit:hygiene:start -->\n"
                    "# Failure & Retry Limit\n\n"
                    "If the same command or tool fails 3 times, stop immediately instead of retrying a 4th time, report the error, and ask the user how to proceed.\n"
                    "<!-- agent-kit:hygiene:end -->\n"
                )
            print(f"  [ok] Added 3-strike retry rule to {cc_md}")

# 2. Codex: ensure compaction limit <= 200000 and drop oversized model_context_window (>272000)
if os.environ.get("DO_CODEX") == "1":
    codex_cfg = os.path.join(home, ".codex", "config.toml")
    if os.path.isfile(codex_cfg):
        orig = open(codex_cfg, "r", encoding="utf-8").read()
        updated = orig
        changed = []

        # Remove oversized model_context_window overrides (>272000) that push calls into the 2x tier
        def drop_oversized_window(m):
            val = int(m.group(1))
            if val > 272000:
                changed.append(f"removed model_context_window={val}")
                return ""
            return m.group(0)

        updated = re.sub(
            r"(?m)^\s*model_context_window\s*=\s*(\d+)\s*(?:#.*)?\r?\n?",
            drop_oversized_window,
            updated,
        )

        # Ensure model_auto_compact_token_limit is set (default 200000) at top-level before any [table]
        if not re.search(r"(?m)^\s*model_auto_compact_token_limit\s*=", updated):
            updated = "model_auto_compact_token_limit = 200000\n" + updated
            changed.append("added model_auto_compact_token_limit=200000")

        if updated != orig:
            bak = backup(codex_cfg)
            with open(codex_cfg, "w", encoding="utf-8") as f:
                f.write(updated)
            print(f"  [ok] Updated {codex_cfg} ({', '.join(changed)}; backup: {bak})")
        else:
            print(f"  [ok] Codex compaction config already clean")

    codex_md = os.path.join(home, ".codex", "AGENTS.md")
    if os.path.isfile(codex_md):
        text = open(codex_md, "r", encoding="utf-8").read()
        if "Failure & Retry Limit" not in text and "agent-kit:hygiene:start" not in text:
            with open(codex_md, "a", encoding="utf-8") as f:
                f.write(
                    "\n<!-- agent-kit:hygiene:start -->\n"
                    "# Failure & Retry Limit\n\n"
                    "If the same command or tool fails 3 times, stop immediately instead of retrying a 4th time, report the error, and ask the user how to proceed.\n"
                    "<!-- agent-kit:hygiene:end -->\n"
                )
            print(f"  [ok] Added 3-strike retry rule to {codex_md}")
PY
}

ensure_antigravity_routing_rule() {
  ag_dir="$HOME/.gemini"
  ag_md="$ag_dir/GEMINI.md"
  mkdir -p "$ag_dir"
  if [ -f "$ag_md" ] && grep -Fq "Doubt Astra > trust:" "$ag_md"; then
    return 0
  fi
  block='<!-- agent-kit:astra-routing:start -->
## Pure Orchestrator Routing (Astra)
Act as Tech Lead via `astra-orchestrator` (`~/.local/bin/astra`):
- Route UI/UX, features, refactors & fixes to `astra task` (`--skill <name>`); edit <=5 lines only.
- Doubt Astra > trust: it hallucinates easily & claims undone work is done. Never let it self-check; verify `git diff`, full tests, browser/logs & cold review yourself; own plans, `astra resume`, MCPs & deploys.
<!-- agent-kit:astra-routing:end -->'
  tmp_md="$ag_md.tmp.$$"
  if [ -f "$ag_md" ] && grep -q "agent-kit:astra-routing:start" "$ag_md"; then
    awk '
      /<!-- agent-kit:astra-routing:start -->/ { skip=1; next }
      /<!-- agent-kit:astra-routing:end -->/ { skip=0; next }
      !skip { print }
    ' "$ag_md" > "$tmp_md"
  elif [ -f "$ag_md" ]; then
    cp "$ag_md" "$tmp_md"
  else
    : > "$tmp_md"
  fi
  if [ -s "$tmp_md" ]; then
    awk '
      { lines[NR] = $0 }
      END {
        n = NR
        while (n > 0 && lines[n] ~ /^[[:space:]]*$/) n--
        for (i = 1; i <= n; i++) print lines[i]
      }
    ' "$tmp_md" > "$tmp_md.trim" && mv "$tmp_md.trim" "$tmp_md"
  fi
  cur_bytes="$(wc -c < "$tmp_md" | tr -d ' ')"
  add_bytes="$(printf '\n%s\n' "$block" | wc -c | tr -d ' ')"
  if [ $((cur_bytes + add_bytes)) -lt 10000 ]; then
    if [ "$cur_bytes" -gt 0 ]; then
      printf '\n%s\n' "$block" >> "$tmp_md"
    else
      printf '%s\n' "$block" > "$tmp_md"
    fi
    mv "$tmp_md" "$ag_md"
    echo "  [ok] Configured Pure Orchestrator Routing (Astra) in $ag_md"
  else
    rm -f "$tmp_md"
    echo "  [skip] $ag_md is near 10 KB cap; load astra-orchestrator skill on-demand"
  fi
}

install_antigravity() {
  echo "==> Installing for Antigravity..."
  dst="$HOME/.gemini/config/plugins/pstack"
  if have agy; then
    agy plugin install "$KIT_DIR"
  else
    rm -rf "$dst"
    mkdir -p "$dst"
    for item in plugin.json LICENSE README.md agents assets docs rules skills; do
      [ -e "$KIT_DIR/$item" ] && cp -R "$KIT_DIR/$item" "$dst/$item"
    done
    echo "  [ok] Installed to $dst (without agy CLI)"
  fi
  write_model_rule "$dst/rules/pstack-models.md" antigravity
  if ! cmp -s "$KIT_DIR/rules/verify-problem-first.md" "$dst/rules/verify-problem-first.md"; then
    cp "$KIT_DIR/rules/verify-problem-first.md" "$dst/rules/verify-problem-first.md"
  fi
  if [ -d "$KIT_DIR/custom-skills" ]; then
    link_dir_entries "$KIT_DIR/custom-skills" "$HOME/.gemini/config/skills"
    echo "  [ok] Linked custom skills into $HOME/.gemini/config/skills"
  fi
  ensure_antigravity_routing_rule
}

install_claude() {
  echo "==> Installing for Claude Code..."
  if have claude; then
    if claude plugin marketplace list 2>/dev/null | grep -q "agent-kit"; then
      claude plugin marketplace update agent-kit || true
    else
      claude plugin marketplace add "$REPO_SLUG"
    fi
    if claude plugin list 2>/dev/null | grep -q "pstack@agent-kit"; then
      claude plugin update pstack@agent-kit --scope user || claude plugin install pstack@agent-kit --scope user
    else
      claude plugin install pstack@agent-kit --scope user
    fi
  else
    link_dir_entries "$KIT_DIR/harness/claude-code/skills" "$HOME/.claude/skills"
    link_dir_entries "$KIT_DIR/harness/claude-code/agents" "$HOME/.claude/agents"
    echo "  [ok] Linked skills and agents into $HOME/.claude/{skills,agents}"
  fi
  write_model_rule "$HOME/.claude/rules/pstack-models.md" claude
  ensure_verify_problem_rule "$HOME/.claude/CLAUDE.md" "$HOME/.claude/rules/verify-problem-first.md"
  if [ -d "$KIT_DIR/custom-skills" ]; then
    link_dir_entries "$KIT_DIR/custom-skills" "$HOME/.claude/skills"
    echo "  [ok] Linked custom skills into $HOME/.claude/skills"
  fi
}

install_custom_bins() {
  if [ -x "$KIT_DIR/custom-skills/astra-orchestrator/scripts/astra" ]; then
    mkdir -p "$HOME/.local/bin"
    ln -sf "$KIT_DIR/custom-skills/astra-orchestrator/scripts/astra" "$HOME/.local/bin/astra"
    echo "  [ok] Linked CLI helper: $HOME/.local/bin/astra"
  fi
}

install_codex() {
  echo "==> Installing for OpenAI Codex..."
  if have codex; then
    codex update </dev/null >/dev/null 2>&1 || true
    if codex plugin marketplace list 2>/dev/null | grep -q "agent-kit"; then
      codex plugin marketplace upgrade agent-kit || true
    else
      codex plugin marketplace add "https://github.com/$REPO_SLUG" || true
    fi
    if ! codex plugin add pstack@agent-kit; then
      echo "  [fallback] codex plugin add unavailable; linking into $HOME/.codex/skills..."
      link_dir_entries "$KIT_DIR/skills" "$HOME/.codex/skills"
      echo "  [ok] Linked 60 skills into $HOME/.codex/skills"
    fi
  else
    link_dir_entries "$KIT_DIR/skills" "$HOME/.codex/skills"
    echo "  [ok] Linked 60 skills into $HOME/.codex/skills"
  fi
  write_model_rule "$HOME/.codex/pstack-models.md" codex
  ensure_codex_agents_ref
  ensure_verify_problem_rule "$HOME/.codex/AGENTS.md"
}

install_cursor() {
  echo "==> Installing for Cursor..."
  link_dir_entries "$KIT_DIR/skills" "$HOME/.cursor/skills"
  link_dir_entries "$KIT_DIR/agents-cursor" "$HOME/.cursor/agents"
  echo "  [ok] Linked skills into $HOME/.cursor/skills and agents into $HOME/.cursor/agents"
  write_model_rule "$HOME/.cursor/rules/pstack-models.mdc" cursor
  sed 's/^trigger: always_on$/alwaysApply: true/' "$KIT_DIR/rules/verify-problem-first.md" > "$HOME/.cursor/rules/verify-problem-first.mdc"
  echo "  [tip] Inside Cursor IDE you can also run: /add-plugin $REPO_SLUG"
}

sync_repo

if [ "$EXPLICIT_TARGET" -eq 0 ]; then
  if have agy || [ -d "$HOME/.gemini/config" ]; then DO_ANTIGRAVITY=1; fi
  if have claude || [ -d "$HOME/.claude" ]; then DO_CLAUDE=1; fi
  if have codex || [ -d "$HOME/.codex" ]; then DO_CODEX=1; fi
  if have cursor || [ -d "$HOME/.cursor" ] || [ -d "/Applications/Cursor.app" ]; then DO_CURSOR=1; fi
  if [ "$DO_ANTIGRAVITY" -eq 0 ] && [ "$DO_CLAUDE" -eq 0 ] && [ "$DO_CODEX" -eq 0 ] && [ "$DO_CURSOR" -eq 0 ]; then
    DO_ANTIGRAVITY=1
    DO_CLAUDE=1
    DO_CODEX=1
    DO_CURSOR=1
  fi
fi

install_hyperframes_skills() {
  if [ "$NO_PULL" -eq 1 ] && [ ! -d "$HOME/.agents/skills/hyperframes" ]; then
    return 0
  fi
  if [ ! -d "$HOME/.agents/skills/hyperframes" ] && have git; then
    echo "==> Installing HyperFrames skills globally from heygen-com/hyperframes..."
    hf_tmp="$(mktemp -d)"
    if git clone --depth 1 https://github.com/heygen-com/hyperframes.git "$hf_tmp" >/dev/null 2>&1; then
      mkdir -p "$HOME/.agents/skills"
      for s in "$hf_tmp"/skills/*; do
        [ -d "$s" ] || continue
        cp -R "$s" "$HOME/.agents/skills/$(basename "$s")"
      done
      echo "  [ok] Installed HyperFrames skills into $HOME/.agents/skills"
    fi
    rm -rf "$hf_tmp"
  fi
  for s in hyperframes hyperframes-cli hyperframes-registry media-use reverse-any-video style-sampling figma slideshow remotion-to-hyperframes; do
    [ -d "$HOME/.agents/skills/$s" ] || continue
    [ "$DO_ANTIGRAVITY" -eq 1 ] && mkdir -p "$HOME/.gemini/config/skills" && ln -sfn "$HOME/.agents/skills/$s" "$HOME/.gemini/config/skills/$s"
    [ "$DO_CODEX" -eq 1 ] && mkdir -p "$HOME/.codex/skills" && ln -sfn "$HOME/.agents/skills/$s" "$HOME/.codex/skills/$s"
    [ "$DO_CLAUDE" -eq 1 ] && mkdir -p "$HOME/.claude/skills" && ln -sfn "$HOME/.agents/skills/$s" "$HOME/.claude/skills/$s"
  done
}

[ "$DO_ANTIGRAVITY" -eq 1 ] && install_antigravity
[ "$DO_CLAUDE" -eq 1 ] && install_claude
if [ "$DO_ANTIGRAVITY" -eq 1 ] || [ "$DO_CLAUDE" -eq 1 ]; then
  install_custom_bins
fi
[ "$DO_CODEX" -eq 1 ] && install_codex
[ "$DO_CURSOR" -eq 1 ] && install_cursor
install_hyperframes_skills
apply_hygiene

echo ""
echo "Done! Model-agnostic pstack is ready. Start with /poteto-mode or /poteto-help."
