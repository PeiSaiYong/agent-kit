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
OFFLINE=0
BEST_EFFORT=0
RESET_MODELS=0
SYNC_BASELINE=0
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
  --sync-baseline Back up and replace selected global instructions with the shared baseline
  --no-hygiene    Skip automatic compaction/retry hygiene checks on local configs
  --no-pull       Skip git pull when $AGENT_KIT_DIR already exists
  --offline       Skip cloning external upstream skill packs (HyperFrames, Taste)
  --best-effort   Warn instead of failing if an external upstream skill clone is unreachable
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
    --sync-baseline) SYNC_BASELINE=1 ;;
    --no-hygiene) NO_HYGIENE=1 ;;
    --no-pull) NO_PULL=1 ;;
    --offline) OFFLINE=1 ;;
    --best-effort) BEST_EFFORT=1 ;;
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

safe_link_skill() {
  src="$1"
  dst="$2"
  [ -f "$src/SKILL.md" ] || return 0
  src_real=$(CDPATH='' cd "$src" 2>/dev/null && pwd -P) || return 0
  dst_parent="$(dirname "$dst")"
  mkdir -p "$dst_parent"

  # Prevent circular symlinks when $src was reverse-linked from $dst
  if [ -e "$dst" ]; then
    dst_real=$(CDPATH='' cd "$dst" 2>/dev/null && pwd -P || true)
    if [ -n "$dst_real" ] && [ "$dst_real" = "$src_real" ]; then
      return 0
    fi
  fi

  base="$(basename "$dst")"
  kit_real=$(CDPATH='' cd "$KIT_DIR" 2>/dev/null && pwd -P || printf '%s' "$KIT_DIR")
  home_real=$(CDPATH='' cd "$HOME" 2>/dev/null && pwd -P || printf '%s' "$HOME")

  if [ -L "$dst" ]; then
    link_target=$(readlink "$dst" 2>/dev/null || true)
    case "${link_target%/}" in
      "$HOME/.agents/skills/$base"|"$home_real/.agents/skills/$base"|"$KIT_DIR/skills/$base"|"$kit_real/skills/$base"|"$KIT_DIR/custom-skills/$base"|"$kit_real/custom-skills/$base"|"$KIT_DIR/harness/claude-code/skills/$base"|"$kit_real/harness/claude-code/skills/$base")
        rm -f "$dst"
        ln -s "$src_real" "$dst"
        ;;
      *)
        echo "  [skip] $dst points to custom target $link_target (not overwriting)"
        ;;
    esac
  elif [ ! -e "$dst" ]; then
    ln -s "$src_real" "$dst"
  else
    echo "  [skip] $dst already exists as a regular file/dir (not overwriting)"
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
    if [ -f "$item/SKILL.md" ]; then
      if [ -f "$KIT_DIR/custom-skills/$base/SKILL.md" ]; then
        continue
      fi
      safe_link_skill "$item" "$target"
      continue
    fi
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

assert_agents_root_outside_kit() {
  kit_real=$(CDPATH='' cd "$KIT_DIR" 2>/dev/null && pwd -P || printf '%s' "$KIT_DIR")
  for probe in "$HOME/.agents/skills" "$HOME/.agents"; do
    if [ -e "$probe" ] || [ -L "$probe" ]; then
      probe_real=$(CDPATH='' cd "$probe" 2>/dev/null && pwd -P || true)
      case "$probe_real" in
        "$kit_real"|"$kit_real/"*)
          echo "  [error] $probe resolves inside $kit_real (refusing to operate inside plugin root)" >&2
          return 1
          ;;
      esac
    fi
  done
  return 0
}

materialize_custom_skills() {
  [ -d "$KIT_DIR/custom-skills" ] || return 0
  assert_agents_root_outside_kit || return 1
  mkdir -p "$HOME/.agents/skills"
  assert_agents_root_outside_kit || return 1
  kit_real=$(CDPATH='' cd "$KIT_DIR" 2>/dev/null && pwd -P || printf '%s' "$KIT_DIR")
  home_real=$(CDPATH='' cd "$HOME" 2>/dev/null && pwd -P || printf '%s' "$HOME")
  kit_sha=$(git -C "$KIT_DIR" rev-parse HEAD 2>/dev/null || true)

  for item in "$KIT_DIR/custom-skills"/*; do
    [ -f "$item/SKILL.md" ] || continue
    base="$(basename "$item")"
    dst="$HOME/.agents/skills/$base"

    if [ -L "$dst" ]; then
      ltarget=$(readlink "$dst" 2>/dev/null || true)
      case "${ltarget%/}" in
        "$HOME/.agents/skills/$base"|"$home_real/.agents/skills/$base"|"$KIT_DIR/skills/$base"|"$kit_real/skills/$base"|"$KIT_DIR/custom-skills/$base"|"$kit_real/custom-skills/$base"|"$KIT_DIR/harness/claude-code/skills/$base"|"$kit_real/harness/claude-code/skills/$base")
          ;;
        *)
          echo "  [skip] $dst points to custom target $ltarget (not overwriting)"
          continue
          ;;
      esac
    elif [ -e "$dst" ] && [ ! -d "$dst" ]; then
      echo "  [skip] $dst already exists as a regular file (not overwriting)"
      continue
    fi

    tmp_dst="${dst}.tmp.$$"
    rm -rf "$tmp_dst"
    mkdir -p "$tmp_dst"
    copy_ok=1
    for sub in "$item"/* "$item"/.[!.]* "$item"/..?*; do
      [ -e "$sub" ] || [ -L "$sub" ] || continue
      sbase="$(basename "$sub")"
      case "$sbase" in
        .git|.DS_Store|node_modules|__pycache__|*.pyc|*.pyo|.agent-kit-commit) continue ;;
      esac
      [ -L "$sub" ] && continue
      cp -R "$sub" "$tmp_dst/$sbase" 2>/dev/null || copy_ok=0
    done
    if [ "$copy_ok" -ne 1 ] || [ ! -f "$tmp_dst/SKILL.md" ]; then
      rm -rf "$tmp_dst"
      echo "  [error] Failed to materialize custom skill into $dst" >&2
      [ "$BEST_EFFORT" -eq 1 ] && continue || return 1
    fi
    find "$tmp_dst" \( -name "__pycache__" -o -name "*.pyc" -o -name "*.pyo" -o -name ".DS_Store" \) -exec rm -rf {} + 2>/dev/null || true

    saved_assets_link=""
    if [ -d "$dst" ] && [ ! -L "$dst" ]; then
      if [ -f "$dst/.agent-kit-commit" ]; then
        if [ -L "$dst/assets" ]; then
          saved_assets_link=$(readlink "$dst/assets" 2>/dev/null || true)
          if diff -rq -x ".DS_Store" -x ".agent-kit-commit" -x "assets" "$tmp_dst" "$dst" >/dev/null 2>&1; then
            rm -rf "$tmp_dst"
            continue
          fi
        else
          if diff -rq -x ".DS_Store" -x ".agent-kit-commit" "$tmp_dst" "$dst" >/dev/null 2>&1; then
            rm -rf "$tmp_dst"
            continue
          fi
        fi
      elif diff -rq -x ".DS_Store" "$tmp_dst" "$dst" >/dev/null 2>&1; then
        :
      else
        rm -rf "$tmp_dst"
        echo "  [keep] $dst exists as an independent skill install (preserving)"
        continue
      fi
    fi

    if [ -n "$saved_assets_link" ] && [ ! -e "$tmp_dst/assets" ] && [ ! -L "$tmp_dst/assets" ]; then
      ln -s "$saved_assets_link" "$tmp_dst/assets"
    fi

    if [ -n "$kit_sha" ]; then
      printf 'custom:%s\n' "$kit_sha" > "$tmp_dst/.agent-kit-commit"
    else
      printf 'custom:local\n' > "$tmp_dst/.agent-kit-commit"
    fi
    rm -rf "$dst"
    mv "$tmp_dst" "$dst"
  done
  echo "  [ok] Materialized custom skills into $HOME/.agents/skills"
}

link_custom_skills() {
  if [ -d "$KIT_DIR/custom-skills" ]; then
    mkdir -p "$1"
    kit_real=$(CDPATH='' cd "$KIT_DIR" 2>/dev/null && pwd -P || printf '%s' "$KIT_DIR")
    for item in "$KIT_DIR/custom-skills"/*; do
      [ -f "$item/SKILL.md" ] || continue
      base="$(basename "$item")"
      cand="$HOME/.agents/skills/$base"
      if [ -d "$cand" ] && [ ! -L "$cand" ] && [ -f "$cand/.agent-kit-commit" ] && [ -f "$cand/SKILL.md" ]; then
        cand_real=$(CDPATH='' cd "$cand" 2>/dev/null && pwd -P || printf '%s' "$cand")
        case "$cand_real" in
          "$kit_real"|"$kit_real/"*) continue ;;
        esac
        safe_link_skill "$cand" "$1/$base"
      elif [ -L "$1/$base" ]; then
        ltarget=$(readlink "$1/$base" 2>/dev/null || true)
        case "${ltarget%/}" in
          "$KIT_DIR/skills/$base"|"$kit_real/skills/$base"|"$KIT_DIR/custom-skills/$base"|"$kit_real/custom-skills/$base"|"$KIT_DIR/harness/claude-code/skills/$base"|"$kit_real/harness/claude-code/skills/$base")
            rm -f "$1/$base"
            ;;
        esac
      fi
    done
    echo "  [ok] Linked custom skills into $1"
  fi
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
  if grep -Fq "pstack-models.md" "$1"; then
    return 0
  fi
  cat >>"$1" <<'EOF'

<!-- agent-kit:pstack-models:start -->
For pstack skills, read `~/.codex/pstack-models.md` for role model defaults (model-agnostic: inherit the active Codex session model unless overridden).
<!-- agent-kit:pstack-models:end -->
EOF
}

verify_problem_block() {
  echo '<!-- agent-kit:verify-problem:start -->'
  grep -F 'User suggestions may sometimes be incorrect' "$KIT_DIR/rules/verify-problem-first.md"
  echo '<!-- agent-kit:verify-problem:end -->'
}

# Existing Codex and Claude files may predate the shared baseline.
ensure_common_rules() {
  if ! grep -Fq 'User suggestions may sometimes be incorrect' "$1"; then
    printf '\n' >> "$1"
    verify_problem_block >> "$1"
  fi

  if [ "$NO_HYGIENE" -eq 0 ] &&
     ! grep -Eq '3-strike failure limit|Failure & Retry Limit|agent-kit:hygiene:start' "$1"; then
    cat >>"$1" <<'EOF'

<!-- agent-kit:hygiene:start -->
# Failure & Retry Limit

If the same command or tool fails 3 times, stop immediately instead of retrying a 4th time, report the error, and ask the user how to proceed.
<!-- agent-kit:hygiene:end -->
EOF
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

PY
}

ensure_antigravity_routing_rule() {
  # Retire legacy astra-routing blocks, replace any prior review-gate block idempotently,
  # and append the local-only Cross-Model Review Gate for Antigravity.
  awk '
    /<!-- agent-kit:astra-routing:start -->/ { skip=1; next }
    /<!-- agent-kit:astra-routing:end -->/ { skip=0; next }
    /<!-- agent-kit:astra-review-gate:start -->/ { skip=1; next }
    /<!-- agent-kit:astra-review-gate:end -->/ { skip=0; next }
    !skip { lines[++n] = $0 }
    END {
      while (n > 0 && lines[n] ~ /^[[:space:]]*$/) n--
      for (i = 1; i <= n; i++) print lines[i]
    }
  ' "$1"
  cat <<'EOF'

<!-- agent-kit:astra-review-gate:start -->
# Cross-Model Review Gate (Local Astra Only)

- **Gemini builds directly:** Write code, UI, and tests directly in the active model; never delegate coding to `astra task` unless the user explicitly asks.
- **Local Astra review (once per PR, max 2):** Before pushing/deploying any non-trivial change (`> 10` lines or backend/money/auth/UI logic; skip typo/doc tweaks and never review per intermediate slice), run `~/.local/bin/astra review --uncommitted --intent "<goal & invariants>"` (or `--base main`).
- **Hard cap = 2 & S0/S1 cutoff:** If `VERDICT: CLEAN`, push and merge on green CI (`1` check). If `VERDICT: ISSUES_FOUND`, verify findings, fix proven S0/S1 bugs (real user/UI/deploy/money/data/role/PII/single-fault defects; log synthetic simultaneous multi-fault races or style nits as S2), and run at most `1` confirmation `astra review`. Fix any proven S0/S1 from Check #2 and ship - never auto-loop into Check #3 (stop and ask the user if P0 doubt remains).
- **Zero GitHub Codex credits & zero stacked reviewers:** Never comment `@codex review` or `@codex security review` on GitHub PRs, and never stack duplicate Gemini cold-auditor subagents alongside `astra review`.
<!-- agent-kit:astra-review-gate:end -->
EOF
}

claude_harness_notes() {
  # Keep nested headings and shell comments inside fenced CLI examples.
  awk '
    /^[[:space:]]*(```|~~~)/ {
      marker=substr($1, 1, 3)
      if (!fence) fence=marker
      else if (marker == fence) fence=""
    }
    !fence && notes && (/^##?([[:space:]]|$)/ || /^<!-- agent-kit:.*:start -->/) { exit }
    !fence && /^## Harness Notes \(Claude Code\)[[:space:]]*$/ { notes=1; print "" }
    notes { print }
  ' "$1"
}

install_global_rules() (
  global_md="$1"
  harness="$2"
  umask 077
  mkdir -p "$(dirname "$global_md")"
  if [ -e "$global_md" ] && [ ! -f "$global_md" ]; then
    echo "Expected a regular file at $global_md" >&2
    exit 1
  fi
  if [ -L "$global_md" ] && [ -s "$global_md" ] && [ "$SYNC_BASELINE" -eq 0 ]; then
    echo "  [keep] Preserving linked instructions at $global_md"
    exit 0
  fi
  source_md="$global_md"
  backup=""
  if [ ! -s "$global_md" ] || [ "$SYNC_BASELINE" -eq 1 ]; then
    source_md="$KIT_DIR/templates/shared-baseline.md"
    if [ ! -s "$source_md" ]; then
      echo "Missing or empty baseline: $source_md" >&2
      exit 1
    fi
    if [ "$SYNC_BASELINE" -eq 1 ] && [ -f "$global_md" ]; then
      backup="$global_md.bak-$(date +%Y%m%d-%H%M%S)"
      # Keep both backups when two syncs run in the same second.
      if [ -e "$backup" ]; then backup="$backup.$$"; fi
      (set -C; cat "$global_md" > "$backup")
      echo "  [ok] Backed up $global_md to $backup"
    fi
  fi

  # Assemble and measure the complete file before replacing any instructions.
  staged=$(mktemp "$global_md.tmp.XXXXXX")
  trap 'rm -f "$staged"' EXIT
  case "$harness" in
    antigravity) ensure_antigravity_routing_rule "$source_md" > "$staged" ;;
    codex|claude)
      cat "$source_md" > "$staged"
      ensure_common_rules "$staged"
      if [ "$harness" = codex ]; then
        ensure_codex_agents_ref "$staged"
      elif [ -n "$backup" ]; then
        claude_harness_notes "$backup" >> "$staged"
      fi
      ;;
  esac

  if [ "$(wc -c < "$staged")" -ge 10000 ]; then
    echo "  [skip] Keeping $global_md unchanged. Updated instructions would reach the 10 KB cap." >&2
    if [ "$source_md" != "$global_md" ]; then exit 1; fi
    exit 0
  fi
  if ! cmp -s "$staged" "$global_md"; then
    mv "$staged" "$global_md"
    echo "  [ok] Updated $global_md"
  fi

  # Retire only an unmodified standalone copy once CLAUDE.md contains the rule.
  fallback="$HOME/.claude/rules/verify-problem-first.md"
  if [ "$harness" = claude ] && [ -f "$fallback" ] &&
     verify_problem_block | cmp -s - "$fallback"; then
    rm "$fallback"
  fi
)

validate_theme_bundle() {
  vb_dir="$1"
  vb_name="$2"
  [ -d "$vb_dir" ] && [ ! -L "$vb_dir" ] || return 1
  [ -f "$vb_dir/plugin.json" ] && [ ! -L "$vb_dir/plugin.json" ] || return 1
  [ -f "$vb_dir/themes/${vb_name}-dark.json" ] && [ ! -L "$vb_dir/themes/${vb_name}-dark.json" ] || return 1
  [ -f "$vb_dir/themes/${vb_name}-light.json" ] && [ ! -L "$vb_dir/themes/${vb_name}-light.json" ] || return 1
  [ -f "$vb_dir/assets/logo.svg" ] && [ ! -L "$vb_dir/assets/logo.svg" ] || return 1
  for vb_tf in "$vb_dir/themes"/*.json; do
    [ -f "$vb_tf" ] && [ ! -L "$vb_tf" ] || return 1
    if grep -Eq '"src"[[:space:]]*:[[:space:]]*""' "$vb_tf"; then
      return 1
    fi
    vb_src_count=$(grep -Ec '"src"[[:space:]]*:' "$vb_tf" || true)
    vb_srcs=$(sed -n 's/.*"src"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$vb_tf")
    vb_parsed_count=0
    for vb_rel in $vb_srcs; do
      vb_parsed_count=$((vb_parsed_count + 1))
      case "$vb_rel" in
        ""|/*|*..*|*://*) return 1 ;;
        *.svg|*.webp|*.png|*.jpg|*.jpeg) ;;
        *) return 1 ;;
      esac
      [ -f "$vb_dir/$vb_rel" ] && [ ! -L "$vb_dir/$vb_rel" ] || return 1
    done
    [ "$vb_parsed_count" -eq "$vb_src_count" ] || return 1
  done
  return 0
}

install_antigravity_themes() {
  [ -d "$KIT_DIR/antigravity-themes" ] || return 0
  # Pre-validate all expected and bundled theme directories before touching any destination
  for req_theme in editorial-ink midnight-ocean lantern-valley; do
    if ! validate_theme_bundle "$KIT_DIR/antigravity-themes/$req_theme" "$req_theme"; then
      echo "  [error] Incomplete or invalid required theme bundle: $KIT_DIR/antigravity-themes/$req_theme" >&2
      return 1
    fi
  done
  for tdir in "$KIT_DIR/antigravity-themes"/*; do
    [ -e "$tdir" ] || [ -L "$tdir" ] || continue
    tname="$(basename "$tdir")"
    case "$tname" in
      ""|.*|*/*|pstack) continue ;;
    esac
    if ! validate_theme_bundle "$tdir" "$tname"; then
      echo "  [error] Incomplete or invalid theme bundle at $tdir" >&2
      return 1
    fi
  done

  mkdir -p "$HOME/.gemini/config/plugins"
  for tdir in "$KIT_DIR/antigravity-themes"/*; do
    [ -d "$tdir" ] && [ ! -L "$tdir" ] || continue
    tname="$(basename "$tdir")"
    case "$tname" in
      ""|.*|*/*|pstack) continue ;;
    esac
    tdst="$HOME/.gemini/config/plugins/$tname"
    if [ -L "$tdst" ]; then
      echo "  [skip] $tdst is a custom symlink (not overwriting)"
      continue
    elif [ -e "$tdst" ] && [ ! -d "$tdst" ]; then
      echo "  [skip] $tdst already exists as a regular file (not overwriting)"
      continue
    elif [ -d "$tdst" ] && [ ! -f "$tdst/.agent-kit-theme" ]; then
      echo "  [keep] $tdst exists as an independent plugin install (preserving)"
      continue
    fi
    if have agy; then
      agy plugin install "$tdir"
      printf 'agent-kit-theme:%s\n' "$tname" > "$tdst/.agent-kit-theme"
      continue
    fi
    ttmp="${tdst}.tmp.$$"
    rm -rf "$ttmp"
    mkdir -p "$ttmp"
    copy_ok=1
    for titem in plugin.json LICENSE README.md themes assets; do
      [ -e "$tdir/$titem" ] || continue
      if [ -L "$tdir/$titem" ]; then
        copy_ok=0
        break
      fi
      cp -R "$tdir/$titem" "$ttmp/$titem" || copy_ok=0
    done
    find "$ttmp" -name ".DS_Store" -exec rm -f {} + 2>/dev/null || true
    if [ "$copy_ok" -ne 1 ] || ! validate_theme_bundle "$ttmp" "$tname"; then
      rm -rf "$ttmp"
      echo "  [error] Failed to stage theme plugin $tname into $tdst" >&2
      return 1
    fi
    printf 'agent-kit-theme:%s\n' "$tname" > "$ttmp/.agent-kit-theme"
    if [ ! -e "$tdst" ]; then
      mv "$ttmp" "$tdst"
    else
      tbak="${tdst}.bak.$$"
      rm -rf "$tbak"
      mv "$tdst" "$tbak"
      if mv "$ttmp" "$tdst"; then
        rm -rf "$tbak"
      else
        mv "$tbak" "$tdst" 2>/dev/null || true
        rm -rf "$ttmp"
        echo "  [error] Failed to replace theme plugin $tname at $tdst" >&2
        return 1
      fi
    fi
    echo "  [ok] Installed theme plugin to $tdst (without agy CLI)"
  done
}

install_antigravity() {
  echo "==> Installing for Antigravity..."
  dst="$HOME/.gemini/config/plugins/pstack"
  if have agy; then
    agy plugin install "$KIT_DIR"
  else
    saved_models=""
    if [ -f "$dst/rules/pstack-models.md" ] && [ "$RESET_MODELS" -eq 0 ]; then
      saved_models="$(mktemp)"
      cp "$dst/rules/pstack-models.md" "$saved_models"
    fi
    rm -rf "$dst"
    mkdir -p "$dst"
    for item in plugin.json LICENSE README.md agents assets docs rules skills; do
      [ -e "$KIT_DIR/$item" ] && cp -R "$KIT_DIR/$item" "$dst/$item"
    done
    if [ -n "$saved_models" ] && [ -f "$saved_models" ]; then
      mkdir -p "$dst/rules"
      cp "$saved_models" "$dst/rules/pstack-models.md"
      rm -f "$saved_models"
    fi
    echo "  [ok] Installed to $dst (without agy CLI)"
  fi
  install_antigravity_themes
  write_model_rule "$dst/rules/pstack-models.md" antigravity
  if ! cmp -s "$KIT_DIR/rules/verify-problem-first.md" "$dst/rules/verify-problem-first.md"; then
    cp "$KIT_DIR/rules/verify-problem-first.md" "$dst/rules/verify-problem-first.md"
  fi
  if ! cmp -s "$KIT_DIR/rules/no-generative-ui.md" "$dst/rules/no-generative-ui.md"; then
    cp "$KIT_DIR/rules/no-generative-ui.md" "$dst/rules/no-generative-ui.md"
  fi
  mkdir -p "$HOME/.gemini/config/rules" "$HOME/.gemini/config/skills"
  ln -sfn "$dst/rules/no-generative-ui.md" "$HOME/.gemini/config/rules/no-generative-ui.md"
  ln -sfn "$KIT_DIR/antigravity-overrides/skills/generative_ui" "$HOME/.gemini/config/skills/generative_ui"
  if [ -d "$HOME/.gemini/antigravity-cli" ]; then
    mkdir -p "$HOME/.gemini/antigravity-cli/skills"
    ln -sfn "$KIT_DIR/antigravity-overrides/skills/generative_ui" "$HOME/.gemini/antigravity-cli/skills/generative_ui"
  fi
  link_custom_skills "$HOME/.gemini/config/skills"
  install_global_rules "$HOME/.gemini/GEMINI.md" antigravity
  if [ "${OFFLINE:-0}" -eq 0 ] && [ -x "$KIT_DIR/custom-skills/delightchat/scripts/delightchat" ] && have python3; then
    skip_dc_sync=$(python3 - "$HOME/.gemini/config/mcp_config.json" <<'PY' 2>/dev/null || printf '1'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
home = pathlib.Path.home().resolve()
# Build allowed dirs from resolved ~/.gemini (not resolved ~/.gemini/config) so a symlinked config dir never widens the allowlist.
gemini_root = (home / ".gemini").resolve()
allowed = (gemini_root / "config", gemini_root / "antigravity")
if p.is_symlink() or p.parent.is_symlink() or p.parent.parent.is_symlink():
    resolved = p.resolve() if (p.exists() or p.is_symlink()) else (p.parent.resolve() / p.name)
    if not any(resolved == r or r in resolved.parents for r in allowed):
        print("1"); raise SystemExit(0)
if not p.is_file():
    print("0"); raise SystemExit(0)
try:
    data = json.loads(p.read_text(encoding="utf-8"))
    servers = data.get("mcpServers") or {}
    # Preserve any existing delightchat entry (including OAuth without an Authorization header or custom URLs).
    print("1" if "delightchat" in servers else "0")
except Exception:
    print("1")
PY
    )
    if [ "$skip_dc_sync" != "1" ]; then
      if python3 "$KIT_DIR/custom-skills/delightchat/scripts/delightchat" sync-mcp --antigravity >/dev/null 2>&1; then
        echo "  [ok] Auto-synced DelightChat MCP in Antigravity"
      fi
    fi
  fi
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
  mkdir -p "$HOME/.claude/rules"
  awk '/^# / { p=1 } p' "$KIT_DIR/rules/no-generative-ui.md" > "$HOME/.claude/rules/no-generative-ui.md"
  install_global_rules "$HOME/.claude/CLAUDE.md" claude
  link_custom_skills "$HOME/.claude/skills"
}

install_custom_bins() {
  mkdir -p "$HOME/.local/bin"
  if [ -x "$KIT_DIR/custom-skills/astra-orchestrator/scripts/astra" ]; then
    ln -sf "$KIT_DIR/custom-skills/astra-orchestrator/scripts/astra" "$HOME/.local/bin/astra"
    echo "  [ok] Linked CLI helper: $HOME/.local/bin/astra"
  fi
  if [ -x "$KIT_DIR/scripts/ak-skill.mjs" ]; then
    ln -sf "$KIT_DIR/scripts/ak-skill.mjs" "$HOME/.local/bin/ak-skill"
    echo "  [ok] Linked CLI helper: $HOME/.local/bin/ak-skill"
  fi
  if [ -x "$KIT_DIR/custom-skills/delightchat/scripts/delightchat" ]; then
    ln -sf "$KIT_DIR/custom-skills/delightchat/scripts/delightchat" "$HOME/.local/bin/delightchat"
    echo "  [ok] Linked CLI helper: $HOME/.local/bin/delightchat"
  fi
}

install_codex() {
  echo "==> Installing for OpenAI Codex..."
  if have codex; then
    codex update </dev/null >/dev/null 2>&1 || true
    if [ "${ENABLE_CODEX_PSTACK_PLUGIN:-0}" = "1" ]; then
      if codex plugin marketplace list 2>/dev/null | grep -q "agent-kit"; then
        codex plugin marketplace upgrade agent-kit || true
      else
        codex plugin marketplace add "https://github.com/$REPO_SLUG" || true
      fi
      codex plugin add pstack@agent-kit || true
    fi
  fi
  write_model_rule "$HOME/.codex/pstack-models.md" codex
  install_global_rules "$HOME/.codex/AGENTS.md" codex
  link_custom_skills "$HOME/.codex/skills"
}

install_cursor() {
  echo "==> Installing for Cursor..."
  link_dir_entries "$KIT_DIR/skills" "$HOME/.cursor/skills"
  link_custom_skills "$HOME/.cursor/skills"
  link_dir_entries "$KIT_DIR/agents-cursor" "$HOME/.cursor/agents"
  echo "  [ok] Linked skills into $HOME/.cursor/skills and agents into $HOME/.cursor/agents"
  write_model_rule "$HOME/.cursor/rules/pstack-models.mdc" cursor
  sed 's/^trigger: always_on$/alwaysApply: true/' "$KIT_DIR/rules/verify-problem-first.md" > "$HOME/.cursor/rules/verify-problem-first.mdc"
  sed 's/^trigger: always_on$/alwaysApply: true/' "$KIT_DIR/rules/no-generative-ui.md" > "$HOME/.cursor/rules/no-generative-ui.mdc"
  echo "  [tip] Inside Cursor IDE you can also run: /add-plugin $REPO_SLUG"
}

sync_repo
# Symlink targets must also resolve when --dir is relative.
KIT_DIR=$(CDPATH='' cd "$KIT_DIR" && pwd)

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

link_skill_to_harnesses() {
  skill_src="$1"
  skill_name="$(basename "$skill_src")"
  [ -f "$skill_src/SKILL.md" ] || return 0
  if [ "$DO_ANTIGRAVITY" -eq 1 ]; then
    safe_link_skill "$skill_src" "$HOME/.gemini/config/skills/$skill_name"
  fi
  if [ "$DO_CODEX" -eq 1 ]; then
    safe_link_skill "$skill_src" "$HOME/.codex/skills/$skill_name"
  fi
  if [ "$DO_CLAUDE" -eq 1 ]; then
    safe_link_skill "$skill_src" "$HOME/.claude/skills/$skill_name"
  fi
  if [ "$DO_CURSOR" -eq 1 ]; then
    safe_link_skill "$skill_src" "$HOME/.cursor/skills/$skill_name"
  fi
}

validate_external_skill_dst() {
  dst="$1"
  if [ -L "$dst" ]; then
    if [ -f "$dst/SKILL.md" ]; then
      return 0
    fi
    echo "  [error] $dst is a broken symlink (remove or repair it and re-run)" >&2
    [ "$BEST_EFFORT" -eq 1 ] && return 0 || return 1
  fi
  if [ -e "$dst" ] && [ ! -f "$dst/SKILL.md" ]; then
    if [ -d "$dst" ] && [ -z "$(ls -A "$dst" 2>/dev/null)" ]; then
      return 0
    fi
    echo "  [error] $dst exists without SKILL.md and is non-empty (refusing to overwrite)" >&2
    [ "$BEST_EFFORT" -eq 1 ] && return 0 || return 1
  fi
  return 0
}

copy_external_skill() {
  src="$1"
  dst="$2"
  want_sha="$3"
  [ -f "$src/SKILL.md" ] || return 0
  if [ -L "$dst" ]; then
    if [ -f "$dst/SKILL.md" ]; then
      return 0
    fi
    echo "  [error] $dst is a broken symlink (remove or repair it and re-run)" >&2
    [ "$BEST_EFFORT" -eq 1 ] && return 0 || return 1
  fi
  if [ -f "$dst/SKILL.md" ]; then
    if [ ! -f "$dst/.agent-kit-commit" ]; then
      echo "  [keep] $dst exists as an independent skill install (preserving)"
      return 0
    fi
    cur_sha=$(tr -d '[:space:]' < "$dst/.agent-kit-commit" 2>/dev/null || true)
    if [ -z "$want_sha" ] || [ "$cur_sha" = "$want_sha" ]; then
      return 0
    fi
  elif [ -e "$dst" ]; then
    if [ -d "$dst" ] && [ -z "$(ls -A "$dst" 2>/dev/null)" ]; then
      rmdir "$dst"
    else
      echo "  [error] $dst exists without SKILL.md and is non-empty (refusing to overwrite)" >&2
      [ "$BEST_EFFORT" -eq 1 ] && return 0 || return 1
    fi
  fi

  tmp_dst="${dst}.tmp.$$"
  rm -rf "$tmp_dst"
  if ! cp -RL "$src" "$tmp_dst" 2>/dev/null || [ ! -f "$tmp_dst/SKILL.md" ]; then
    rm -rf "$tmp_dst"
    echo "  [error] Failed to copy external skill into $dst (broken symlink or missing SKILL.md)" >&2
    [ "$BEST_EFFORT" -eq 1 ] && return 0 || return 1
  fi
  if [ -n "$want_sha" ]; then
    printf '%s\n' "$want_sha" > "$tmp_dst/.agent-kit-commit"
  fi
  rm -rf "$dst"
  mv "$tmp_dst" "$dst"
}

checkout_external_repo() {
  repo_url="$1"
  want_commit="$2"
  sparse_paths="$3"
  out_dir="$4"
  mkdir -p "$out_dir"
  if git init -q "$out_dir" >/dev/null 2>&1 &&
     git -C "$out_dir" remote add origin "$repo_url" >/dev/null 2>&1; then
    if [ -n "$sparse_paths" ]; then
      git -C "$out_dir" sparse-checkout init --cone >/dev/null 2>&1 || true
      # shellcheck disable=SC2086
      git -C "$out_dir" sparse-checkout set $sparse_paths >/dev/null 2>&1 || true
    fi
    fetch_target="${want_commit:-HEAD}"
    if git -C "$out_dir" fetch --depth 1 --filter=blob:none origin "$fetch_target" >/dev/null 2>&1 &&
       git -C "$out_dir" checkout -q FETCH_HEAD >/dev/null 2>&1; then
      return 0
    fi
  fi
  rm -rf "$out_dir"
  if git clone --filter=blob:none --no-checkout "$repo_url" "$out_dir" >/dev/null 2>&1; then
    if [ -n "$sparse_paths" ]; then
      # shellcheck disable=SC2086
      git -C "$out_dir" sparse-checkout set $sparse_paths >/dev/null 2>&1 || true
    fi
    if git -C "$out_dir" checkout -q "${want_commit:-HEAD}" >/dev/null 2>&1; then
      return 0
    fi
  fi
  return 1
}

emit_external_skills_tsv() {
  ext_json="$KIT_DIR/external-skills.json"
  [ -f "$ext_json" ] || return 0
  if have node; then
    node -e '
      const fs = require("node:fs");
      const reg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      for (const [name, m] of Object.entries(reg.skills || {})) {
        if (!m || !m.repoUrl) continue;
        const comps = Array.isArray(m.companions) ? m.companions.join(" ") : "";
        console.log([name, m.repoUrl, m.kind || "git", m.subpath || ".", m.commit || "", m.companionRoot || "skills", comps].join("\t"));
      }
    ' "$ext_json"
  elif have python3; then
    python3 - "$ext_json" <<'PY'
import json, sys
reg = json.load(open(sys.argv[1]))
for name, m in (reg.get("skills") or {}).items():
    if not m or not m.get("repoUrl"): continue
    comps = " ".join(m.get("companions") or [])
    print("\t".join([name, m["repoUrl"], m.get("kind") or "git", m.get("subpath") or ".", m.get("commit") or "", m.get("companionRoot") or "skills", comps]))
PY
  fi
}

prune_stale_managed_skills() {
  assert_agents_root_outside_kit || return 1
  kit_real=$(CDPATH='' cd "$KIT_DIR" 2>/dev/null && pwd -P || printf '%s' "$KIT_DIR")
  home_real=$(CDPATH='' cd "$HOME" 2>/dev/null && pwd -P || printf '%s' "$HOME")

  active_ext=" "
  if [ -d "$KIT_DIR/custom-skills" ]; then
    for citem in "$KIT_DIR/custom-skills"/*; do
      [ -f "$citem/SKILL.md" ] || continue
      active_ext="$active_ext$(basename "$citem") "
    done
  fi
  if [ -f "$KIT_DIR/external-skills.json" ]; then
    ext_tsv="$(mktemp)"
    if emit_external_skills_tsv > "$ext_tsv" 2>/dev/null; then
      while IFS="$(printf '\t')" read -r ename _ _ _ _ _ ecomps; do
        [ -n "$ename" ] || continue
        active_ext="$active_ext$ename "
        [ -n "$ecomps" ] && active_ext="$active_ext$ecomps "
      done < "$ext_tsv"
    fi
    rm -f "$ext_tsv"
  fi

  if [ -d "$HOME/.agents/skills" ]; then
    for entry in "$HOME/.agents/skills"/*; do
      [ -e "$entry" ] || [ -L "$entry" ] || continue
      ebase="$(basename "$entry")"
      if [ -L "$entry" ] && [ ! -e "$entry" ]; then
        ltarget=$(readlink "$entry" 2>/dev/null || true)
        case "${ltarget%/}" in
          "$KIT_DIR/"*|"$kit_real/"*)
            rm -f "$entry"
            ;;
        esac
      elif [ -d "$entry" ] && [ ! -L "$entry" ] && [ -f "$entry/.agent-kit-commit" ]; then
        case "$active_ext" in
          *" $ebase "*) ;;
          *) rm -rf "$entry" ;;
        esac
      fi
    done
  fi

  for hdir in "$HOME/.gemini/config/skills" "$HOME/.claude/skills" "$HOME/.codex/skills" "$HOME/.cursor/skills"; do
    [ -d "$hdir" ] || continue
    for entry in "$hdir"/*; do
      [ -L "$entry" ] || continue
      [ ! -e "$entry" ] || continue
      ebase="$(basename "$entry")"
      ltarget=$(readlink "$entry" 2>/dev/null || true)
      case "${ltarget%/}" in
        "$HOME/.agents/skills/$ebase"|"$home_real/.agents/skills/$ebase"|"$KIT_DIR/"*|"$kit_real/"*)
          rm -f "$entry"
          ;;
      esac
    done
  done
}

install_external_skills() {
  [ -f "$KIT_DIR/external-skills.json" ] || return 0
  tsv_tmp="$(mktemp)"
  emit_external_skills_tsv > "$tsv_tmp" || { rm -f "$tsv_tmp"; return 0; }

  rc=0
  while IFS="$(printf '\t')" read -r ext_name ext_repo ext_kind ext_sub ext_commit ext_comp_root ext_comps; do
    [ -n "$ext_name" ] || continue
    [ "$ext_sub" = "." ] && ext_sub=""
    all_targets="$ext_name"
    [ -n "$ext_comps" ] && all_targets="$ext_name $ext_comps"

    need_fetch=0
    entry_err=0
    for tname in $all_targets; do
      tdst="$HOME/.agents/skills/$tname"
      if ! validate_external_skill_dst "$tdst"; then
        entry_err=1
        rc=1
        break
      fi
      if [ ! -L "$tdst" ]; then
        if [ ! -f "$tdst/SKILL.md" ]; then
          if [ ! -e "$tdst" ] || { [ -d "$tdst" ] && [ -z "$(ls -A "$tdst" 2>/dev/null)" ]; }; then
            need_fetch=1
          fi
        elif [ -n "$ext_commit" ] && [ -f "$tdst/.agent-kit-commit" ]; then
          cur_sha=$(tr -d '[:space:]' < "$tdst/.agent-kit-commit" 2>/dev/null || true)
          [ "$cur_sha" = "$ext_commit" ] || need_fetch=1
        fi
      fi
    done
    [ "$entry_err" -eq 0 ] || break

    if [ "$need_fetch" -eq 1 ] && [ "$OFFLINE" -eq 0 ]; then
      if [ "$ext_kind" = "raw-md" ]; then
        echo "==> Installing $ext_name globally from $ext_repo..."
        ex_tmp="$(mktemp -d)"
        if curl -fsSL "$ext_repo" -o "$ex_tmp/SKILL.md" 2>/dev/null && [ -f "$ex_tmp/SKILL.md" ]; then
          mkdir -p "$HOME/.agents/skills"
          copy_err=0
          copy_external_skill "$ex_tmp" "$HOME/.agents/skills/$ext_name" "$ext_commit" || copy_err=1
          rm -rf "$ex_tmp"
          if [ "$copy_err" -ne 0 ]; then
            if [ "$BEST_EFFORT" -eq 1 ]; then continue; else rc=1; break; fi
          fi
          echo "  [ok] Installed $ext_name into $HOME/.agents/skills"
        else
          rm -rf "$ex_tmp"
          echo "  [error] Failed to download $ext_repo" >&2
          if [ "$BEST_EFFORT" -eq 1 ]; then continue; else rc=1; break; fi
        fi
      else
        if ! have git; then
          echo "  [error] git is required to install $ext_name" >&2
          if [ "$BEST_EFFORT" -eq 1 ]; then continue; else rc=1; break; fi
        fi
        echo "==> Installing $ext_name globally from $ext_repo..."
        ex_tmp="$(mktemp -d)"
        sparse_arg=""
        if [ -n "$ext_comps" ]; then
          sparse_arg="$ext_comp_root"
          [ -n "$ext_sub" ] && sparse_arg="$ext_sub $ext_comp_root"
        elif [ -n "$ext_sub" ]; then
          case "$ext_sub" in
            *.md) sparse_arg="$(dirname "$ext_sub")" ;;
            *) sparse_arg="$ext_sub" ;;
          esac
        fi

        if checkout_external_repo "$ext_repo" "$ext_commit" "$sparse_arg" "$ex_tmp"; then
          resolved_sha=$(git -C "$ex_tmp" rev-parse HEAD 2>/dev/null || printf '%s' "$ext_commit")
          mkdir -p "$HOME/.agents/skills"
          copy_err=0
          main_src="$ex_tmp"
          [ -n "$ext_sub" ] && main_src="$ex_tmp/$ext_sub"

          if [ -f "$main_src" ] && [ ! -d "$main_src" ]; then
            asm_dir="$ex_tmp/.assembled-$ext_name"
            mkdir -p "$asm_dir"
            cp "$main_src" "$asm_dir/SKILL.md"
            sib_refs="$(dirname "$main_src")/skills/agents/references"
            if [ -d "$sib_refs" ]; then
              cp -RL "$sib_refs" "$asm_dir/references" 2>/dev/null || copy_err=1
            fi
            main_src="$asm_dir"
          fi

          if [ ! -f "$main_src/SKILL.md" ]; then
            echo "  [error] $ext_repo missing SKILL.md at ${ext_sub:-root}" >&2
            copy_err=1
          else
            copy_external_skill "$main_src" "$HOME/.agents/skills/$ext_name" "$resolved_sha" || copy_err=1
          fi
          for cname in $ext_comps; do
            csrc="$ex_tmp/$ext_comp_root/$cname"
            if [ ! -f "$csrc/SKILL.md" ]; then
              echo "  [error] $ext_repo missing companion SKILL.md at $ext_comp_root/$cname" >&2
              copy_err=1
            else
              copy_external_skill "$csrc" "$HOME/.agents/skills/$cname" "$resolved_sha" || copy_err=1
            fi
          done
          rm -rf "$ex_tmp"
          if [ "$copy_err" -ne 0 ]; then
            if [ "$BEST_EFFORT" -eq 1 ]; then continue; else rc=1; break; fi
          fi
          echo "  [ok] Installed $ext_name into $HOME/.agents/skills"
        else
          rm -rf "$ex_tmp"
          echo "  [error] Failed to clone $ext_repo" >&2
          if [ "$BEST_EFFORT" -eq 1 ]; then continue; else rc=1; break; fi
        fi
      fi
    fi

    for tname in $all_targets; do
      [ -f "$HOME/.agents/skills/$tname/SKILL.md" ] || continue
      link_skill_to_harnesses "$HOME/.agents/skills/$tname"
    done
  done < "$tsv_tmp"
  rm -f "$tsv_tmp"
  return "$rc"
}

prune_stale_managed_skills
[ -L "$KIT_DIR/custom-skills/taste-skill/assets" ] && rm -f "$KIT_DIR/custom-skills/taste-skill/assets"
materialize_custom_skills
if [ "$DO_ANTIGRAVITY" -eq 1 ]; then install_antigravity; fi
if [ "$DO_CLAUDE" -eq 1 ]; then install_claude; fi
install_custom_bins
if [ "$DO_CODEX" -eq 1 ]; then install_codex; fi
if [ "$DO_CURSOR" -eq 1 ]; then install_cursor; fi
install_external_skills
if [ -f "$HOME/.agents/skills/design-taste-frontend/assets/effects/fx.js" ] && \
   [ -f "$HOME/.agents/skills/design-taste-frontend/assets/effects/pick.js" ] && \
   [ -f "$HOME/.agents/skills/design-taste-frontend/assets/layout/check.mjs" ] && \
   [ -f "$HOME/.agents/skills/design-taste-frontend/assets/system.css" ] && \
   [ -f "$HOME/.agents/skills/design-taste-frontend/assets/starter.html" ]; then
  home_real=$(CDPATH='' cd "$HOME" 2>/dev/null && pwd -P || printf '%s' "$HOME")
  taste_dir="$HOME/.agents/skills/taste-skill"
  if [ -d "$taste_dir" ] && [ ! -L "$taste_dir" ] && [ -f "$taste_dir/.agent-kit-commit" ]; then
    need_relink=0
    if [ ! -e "$taste_dir/assets" ]; then
      need_relink=1
    elif [ -L "$taste_dir/assets" ]; then
      atarget=$(readlink "$taste_dir/assets" 2>/dev/null || true)
      case "${atarget%/}" in
        "$HOME/.cache/agent-kit/"*|"$home_real/.cache/agent-kit/"*)
          dtf_current=0
          if [ -f "$HOME/.agents/skills/design-taste-frontend/.agent-kit-commit" ] && [ -f "$KIT_DIR/external-skills.json" ]; then
            if have node; then
              dtf_current=$(node -e '
                const fs = require("node:fs");
                const want = (JSON.parse(fs.readFileSync(process.argv[1], "utf8")).skills?.["design-taste-frontend"]?.commit || "").trim().toLowerCase();
                const got = fs.readFileSync(process.argv[2], "utf8").trim().toLowerCase();
                process.stdout.write(want && got && want === got ? "1" : "0");
              ' "$KIT_DIR/external-skills.json" "$HOME/.agents/skills/design-taste-frontend/.agent-kit-commit" 2>/dev/null || printf '0')
            elif have python3; then
              dtf_current=$(python3 - "$KIT_DIR/external-skills.json" "$HOME/.agents/skills/design-taste-frontend/.agent-kit-commit" <<'PY' 2>/dev/null || printf '0'
import json, sys
want = ((json.load(open(sys.argv[1])).get("skills") or {}).get("design-taste-frontend") or {}).get("commit", "").strip().lower()
got = open(sys.argv[2]).read().strip().lower()
sys.stdout.write("1" if want and got and want == got else "0")
PY
              )
            fi
          fi
          [ "$dtf_current" = "1" ] && need_relink=1
          ;;
      esac
    fi
    if [ "$need_relink" -eq 1 ]; then
      if [ -L "$taste_dir/assets" ]; then
        atarget=$(readlink "$taste_dir/assets" 2>/dev/null || true)
        case "${atarget%/}" in
          "$HOME/.agents/skills/design-taste-frontend/assets"|"$home_real/.agents/skills/design-taste-frontend/assets"|"$HOME/.cache/agent-kit/"*|"$home_real/.cache/agent-kit/"*)
            rm -f "$taste_dir/assets"
            ;;
          *)
            taste_dir=""
            ;;
        esac
      fi
      if [ -n "$taste_dir" ]; then
        ln -s "$HOME/.agents/skills/design-taste-frontend/assets" "$taste_dir/assets"
        echo "  [ok] Hydrated $taste_dir/assets -> $HOME/.agents/skills/design-taste-frontend/assets"
      fi
    fi
  fi
fi
apply_hygiene

echo ""
echo "Done! Model-agnostic pstack is ready. Start with /poteto-mode or /poteto-help."
