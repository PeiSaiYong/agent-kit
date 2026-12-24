---
name: delightchat
description: >-
  Read and manage DelightChat support tickets, WhatsApp/Instagram/Live Chat conversations,
  attachments, tags, internal notes, broadcasts, segments, templates, and automations.
  Always prefer native DelightChat MCP tools first when connected; fall back automatically
  to the delightchat CLI (~/.local/bin/delightchat) whenever MCP is unavailable, disconnected, or fails.
---

# DelightChat (MCP-First, API-CLI Fallback)

Use this skill whenever the user asks about DelightChat tickets, WhatsApp/Instagram/Live Chat messages, customer attachments, internal notes, tags, broadcasts, customer segments, message templates, or automations.

## 1. MCP-First, API-CLI-Fallback Protocol

1. **Try native MCP first:** If DelightChat MCP tools (`delightchat` / `mcp__delightchat__*`) are connected and working in the current session, use them directly.
2. **Fall back to the CLI when MCP is missing or fails:** If MCP is not configured on this machine/model, requires OAuth login, or returns a connection/auth error, resolve the CLI binary and use it directly:

```sh
DELIGHTCHAT_BIN="${DELIGHTCHAT_BIN:-$HOME/.local/bin/delightchat}"
[ -x "$DELIGHTCHAT_BIN" ] || DELIGHTCHAT_BIN="<this-skill-dir>/scripts/delightchat"
```

3. **Do not overwrite existing MCP configs:** Leave Claude Code, Codex, and Cursor MCP configurations untouched when using the CLI fallback.
4. **Zero secrets in chat or Git:** Never print, log, or commit the API key.

## 2. How the CLI Finds Credentials

`delightchat` uses Python 3 standard library only (no `pip`/`npm` install needed) and talks directly to `https://app.delightchat.io/mcp` (override via `DELIGHTCHAT_MCP_URL`):

1. `DELIGHTCHAT_API_KEY` environment variable (use this in headless cloud containers like Codex Cloud or Antigravity Remote Agents).
2. Google Cloud Secret Manager (`nesuto-kitchen/delightchat-api-key` via `gcloud secrets versions access latest`), cached locally with `0600` permissions at `~/.cache/delightchat-cli/token.json` for 15 minutes and refreshed once automatically on HTTP `401`.
   - Override project/secret via `DELIGHTCHAT_GCP_PROJECT` and `DELIGHTCHAT_GCP_SECRET`.

## 3. Common Commands (TOON Output by Default; Add `--json` for JSON)

- `delightchat` - Home view with live unassigned/assigned/tagged ticket counts and next-step commands.
- `delightchat whoami` - Verify account, scopes, key expiry, and rate limits.
- `delightchat counts [--full]` - Live counts (`--full` includes zero-count channels, agents, and tags).
- `delightchat tickets [--status open,assigned] [--needs-reply] [--days 1-30] [--start YYYY-MM-DD --end YYYY-MM-DD] [--channel-ids 1,2] [--assignee-id N] [--tag-id N] [--timezone Asia/Singapore] [--cursor STR] [--fields f1,f2] [--full]` - List tickets (newest activity first, up to 50 per page).
- `delightchat ticket <ticket_or_ref>` - Fetch one ticket by number (`123`) or ref (`R456`).
- `delightchat messages <ticket_or_ref>... [--limit 1-20] [--full]` - Read newest messages and 15-minute attachment links for up to 20 tickets.
- `delightchat search "<query>" [--limit 1-200] [--full]` - Search message text across conversations.
- `delightchat note <ticket_or_ref> --text "<note>" [--idempotency-key STR]` - Add an internal team note (auto-generates a UUID4 `idempotency_key` if omitted).
- `delightchat tools` - List all 44 DelightChat operations.
- `delightchat schema <tool_name>` - Inspect the full description and JSON Schema for one tool.
- `delightchat call <tool_name> ['<json_object>'] [--arg KEY=VAL]... [--full]` - Call any of the 44 tools (for example `list_channels`, `list_agents`, `list_tags`, `add_tags`, `assign_ticket`, `set_ticket_status`, `get_new_activity`, `list_broadcasts`, `list_automations`).
- `delightchat sync-mcp [--antigravity]` - Opt-in helper for fresh Macs to register `https://app.delightchat.io/mcp` with the cloud API key in Antigravity only (leaves Claude Code, Codex, and Cursor untouched).

## 4. Safety Invariants

- **Never sends customer messages:** DelightChat MCP and this CLI cannot send or draft outbound replies to customers; `note` writes internal team notes only.
- **Attachment links are secrets:** Message `download_url` links expire after 15 minutes and allow anyone with the URL to download the file; never share or log them publicly.
- **Marketing writes stop at drafts:** Broadcast creation creates drafts only, and automation creation creates disabled automations only; hand off `dashboard_url` for human review.
- **Retry marketing writes safely:** Always keep and reuse the exact same `idempotency_key` UUID and raw arguments when polling or retrying `accepted_pending`, `dispatching`, or `outcome_unknown` marketing operations.
- **Errors exit non-zero on stdout:** Exit `0` is success, `1` is runtime/API error, and `2` is invalid usage or unknown flag.
