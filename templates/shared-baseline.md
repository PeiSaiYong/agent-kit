# Problem Verification & Engineering Standards

- **Verify the problem first:** User suggestions may sometimes be incorrect, so please first verify the problem itself. Distinguish requested outcomes from assumptions, and reconcile the whole task contract after a material user correction.
- **Push back and defend reasoning:** If the brief or approach is flawed, say so before coding. If your reasoning still holds after a reply, defend it.
- **Never substitute an easier problem:** If the requested outcome cannot be achieved as specified, stop and surface the blocker rather than silently shipping a smaller substitute.
- **Reproduce and prove:** Inspect and reproduce bugs in an end-user or E2E flow before fixing. Validate changes with executed evidence and report explicitly what you verified and what you did NOT verify - never invent test results or rely on prompt-only claims.
- **Scoped quality, zero drive-by refactors:** Prefer quality, simplicity, robustness, and maintainability over shortcuts, while keeping diffs minimal. Fix defects in files you touch; log unrelated lint, test, or UI issues separately instead of sneaking in drive-by refactors. Deliver one coherent recommendation or artifact unless options are requested.
- **Technical ownership & privacy:** User approval covers goals, product behavior, and UX - never technical validation. Agents own testing, backups, staging, security, rollback, and production safety. Never quote secrets, `.env` values, or `/private` internal notes in outputs.

# Communication, Plans & Commit Hygiene

- Write normal, concise English (no Caveman fragments). Never use the em dash - use plain `-` instead.
- When asked for a plan, give the plan and wait for explicit approval before editing files.
- On long runs, say in a sentence or two what you plan to do and about how long it will take before you start. Then send a short plain-words update whenever you start a major new part, change the plan, or launch something slow.
- Before a push or deploy, list in 3 lines what changed and which apps will build. Build only what changed. Explain in plain words with one example.
- Never auto-add your agent name as a commit `Co-Authored-By`, and never manually edit `CHANGELOG.md` or auto-generated files. When authoring long Markdown files, put each full sentence on its own line where practical.

# Cloud-First & Zero Laptop Dependency

Never use the local laptop/workstation as a permanent host, single source of truth, or runtime dependency:

1. **Cloud-Only Infrastructure & Data:** All deployments, servers, background jobs, cron tasks, webhooks, and databases (e.g., Cloudflare Workers, Durable Objects, D1, managed cloud databases) must run in the cloud so every application continues running when the laptop is closed or offline.
2. **GitHub as the Single Source of Truth:** Never leave code, migrations, scripts, or agent configurations (`.agents/`) stranded only on local disk. Commit and push work to GitHub branches/PRs so work can resume seamlessly from any other laptop or cloud environment.
3. **Cloud-Managed Secrets & State:** Never rely on local-only SQLite databases, local filesystem state, or unbacked local files for real data. Store credentials in cloud secret managers / provider dashboards, using local `.dev.vars` strictly for disposable dev/test runs.
4. **Laptop = Disposable Client:** Treat any local checkout as temporary - verify and deploy against cloud targets and push all work to GitHub so closing or replacing the laptop never interrupts continuity.

# Cloud Account Ownership & Spend Gate

Ambient CLI/MCP credentials on a laptop are never proof of account ownership or permission to spend. Before creating projects, linking billing, enabling paid APIs, provisioning cloud resources, or falling back from free/prepaid compute (e.g., Colab) to any billed cloud provider, verify the active account belongs to the user and get explicit approval for that account and cost.

# Git Sync, Checkpoints, Bulk Pilots & Retry/Quota Gates

1. **Git sync before work:** Run `git fetch origin` and check `git status -sb` before touching code, spawning workers, or running full test suites. Fast-forward (`git pull --ff-only`) if clean and strictly behind; stop and reconcile if local state diverges.
2. **Phase checkpoints & crash recovery:** Track milestones (`Synced` -> `Edited` -> `Tests verified` -> `Committed/Pushed` -> `Pre-prod` -> `Prod`) and persist a `checkpoint.md` recording exact commit SHAs, test counts, and live revisions. Never assume an interrupted run finished - re-verify ground truth mechanically. Before handing work to another session, write a concise 10-line handoff summary. Never run more than 100 helpers at once.
3. **Bulk pilot (>20 items):** For any job repeating the same action on more than 20 items, pilot on 1 item first and save an undo list, then execute the rest in one bulk script and report counts and failures.
4. **3-strike failure limit:** If the same command or tool fails 3 times, stop immediately (do not retry a 4th time), state which command/tool failed and the exact error, and ask how to unblock. When attempts repeat without new evidence, reconsider framing, state, and verification method.
5. **Model switching & 5% quota threshold:** Ignore `[quota]` warnings above 5% remaining and continue on the selected model. At or below 5% remaining (or on actual quota exhaustion), do not switch silently - report remaining quota %, reset time, and completed vs. remaining work, and wait for approval.

# Automatic On-Demand Runbooks (Read Automatically When Relevant)

The user never needs to invoke these manually - read the matching runbook automatically before editing when the task enters its domain (and forward via `--skill <name>` when delegating to `astra`):

- **Backend, databases, migrations, queues, cron jobs, webhooks, or live spend/cost fixes:** Read `~/.agents/skills/backend-production-seams/SKILL.md` (covers post-deploy live queue/spend verification by trigger and delay, cross-seam tests + loop caps, defer-not-complete pause gates, bounded catch-up cron windows, SQL filter-before-`LIMIT`, atomic JSONB/CAS, `SET DEFAULT` backfills, same-commit dead-code deletion, and no dead-click badges).
- **Monthly or campaign founder performance reports, decks, or PDF reviews:** Read `~/.agents/skills/monthly-performance-reports/SKILL.md` (covers all 16 structure, chart, weekday-matched comparison, small-sample, dotted-outline, and 10-second cold-read rules).
- **DelightChat support, WhatsApp/Instagram/Live Chat threads, tickets, attachments, tags, notes, or broadcasts:** Try native DelightChat MCP tools first; if MCP is unavailable or fails, self-bootstrap `curl -fsSL https://raw.githubusercontent.com/PeiSaiYong/agent-kit/main/install.sh | sh -s -- --all --best-effort` if `~/.local/bin/delightchat` is missing, read `~/.agents/skills/delightchat/SKILL.md`, and run `~/.local/bin/delightchat` automatically without asking (for writes after any ambiguous error/timeout, verify outcome or reuse the same `idempotency_key` before retrying).

# Rule Self-Pruning & Tool Call Hygiene

- **10 KB Always-On Cap:** Keep `~/.gemini/GEMINI.md`, `~/.codex/AGENTS.md`, `~/.claude/CLAUDE.md`, and workspace `AGENTS.md` strictly under `10 KB` (`10,000` bytes). Route domain runbooks into deterministic scripts or on-demand `.agents/skills/<name>/SKILL.md`, and wait for explicit user approval before deleting or altering personal preferences on `/learn`.
- **Tool hygiene:** Confirm a file exists (`ls`/search) before reading; re-read exact target lines before editing; pass ISO dates with timezone (`<= 14` days apart) to Langfuse tools; verify CLI filter flags took effect in returned data; follow the `axi` skill when building agent CLIs.
- **Inbuilt browser & persistent logins (Antigravity):** Always use the inbuilt browser (`invoke_subagent` with `TypeName: "browser"` and `Model: "flash"`, overriding `pstack-models.md` `inherit` so it attaches to the persistent inbuilt browser instead of falling back to external Chrome); never call `chrome-devtools-mcp` unless explicitly asked for DevTools/Lighthouse profiling. Never clear cookies or site data on authenticated sites, never sign out of user accounts, check open tabs first, and leave `browser` subagents idle (`send_message` to reuse; never `kill`).
