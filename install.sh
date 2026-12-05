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

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Install or update pstack from PeiSaiYong/agent-kit globally for AI coding tools
on laptops, remote servers, and cloud containers.

Options:
  --all           Install for all 4 tools (Antigravity, Claude Code, Codex, Cursor)
  --antigravity   Install for Antigravity
  --claude        Install for Claude Code
  --codex         Install for OpenAI Codex
  --cursor        Install for Cursor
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

install_antigravity() {
  echo "==> Installing for Antigravity..."
  if have agy; then
    agy plugin install "$KIT_DIR"
  else
    dst="$HOME/.gemini/config/plugins/pstack"
    rm -rf "$dst"
    mkdir -p "$dst"
    for item in plugin.json LICENSE README.md agents assets docs skills; do
      [ -e "$KIT_DIR/$item" ] && cp -R "$KIT_DIR/$item" "$dst/$item"
    done
    echo "  [ok] Installed to $dst (without agy CLI)"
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
}

install_codex() {
  echo "==> Installing for OpenAI Codex..."
  if have codex; then
    if codex plugin marketplace list 2>/dev/null | grep -q "agent-kit"; then
      codex plugin marketplace upgrade agent-kit || true
    else
      codex plugin marketplace add "https://github.com/$REPO_SLUG" || true
    fi
    if codex plugin add pstack@agent-kit; then
      return 0
    fi
    echo "  [fallback] codex plugin add unavailable; linking into $HOME/.codex/skills..."
  fi
  link_dir_entries "$KIT_DIR/skills" "$HOME/.codex/skills"
  echo "  [ok] Linked 60 skills into $HOME/.codex/skills"
}

install_cursor() {
  echo "==> Installing for Cursor..."
  link_dir_entries "$KIT_DIR/skills" "$HOME/.cursor/skills"
  link_dir_entries "$KIT_DIR/agents-cursor" "$HOME/.cursor/agents"
  echo "  [ok] Linked skills into $HOME/.cursor/skills and agents into $HOME/.cursor/agents"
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

[ "$DO_ANTIGRAVITY" -eq 1 ] && install_antigravity
[ "$DO_CLAUDE" -eq 1 ] && install_claude
[ "$DO_CODEX" -eq 1 ] && install_codex
[ "$DO_CURSOR" -eq 1 ] && install_cursor

echo ""
echo "Done! pstack is ready. Start with /poteto-mode or /poteto-help."
