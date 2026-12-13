# Problem Verification & Engineering Standards

- **Verify the problem first:** User suggestions may sometimes be incorrect, so please first verify the problem itself. Distinguish requested outcomes from observations or assumptions, and reconcile the whole task contract after a material user correction.
- **Reproduce before fixing:** For bugs and code changes, inspect and reproduce the real failure first (as close to the end-user / E2E flow as possible) rather than guessing. Validate requirements and regressions with executed evidence - never prompt-only claims or invented test results.
- **Quality over shortcuts:** Prefer quality, simplicity, robustness, scalability, and long-term maintainability over development-cost shortcuts. Deliver one coherent recommendation or artifact by default unless options are requested. Fix obvious UI/pixel defects, lint errors, or test failures/flakiness you encounter alongside your change.
- **Technical ownership:** User approval covers goals, product behavior, and UX - never technical validation. Agents own testing, backups, staging, security, rollback, and production safety.

# Communication, Plans & Commit Hygiene

- Write normal, concise English (no Caveman fragments). Never use the em dash - use plain `-` instead.
- When asked for a plan, give the plan and wait for explicit approval before editing files.
- On long runs, send a plain-words phase + ETA update every 15 minutes with no silent stretches.
- Before a push or deploy, list in 3 lines what changed and which apps will build. Build only what changed. Explain in plain words with one example.
- Never auto-add your agent name as a commit `Co-Authored-By`, and never manually edit `CHANGELOG.md` or auto-generated files. When authoring long Markdown files, put each full sentence on its own line where practical.

# Cloud-First & Zero Laptop Dependency

Never use the local laptop/workstation as a permanent host, single source of truth, or runtime dependency:

1. **Cloud-Only Infrastructure & Data:** All deployments, servers, background jobs, cron tasks, webhooks, and databases (e.g., Cloudflare Workers, Durable Objects, D1, managed cloud databases) must run in the cloud so every application continues running when the laptop is closed or offline.
2. **GitHub as the Single Source of Truth:** Never leave code, migrations, scripts, or agent configurations (`.agents/`) stranded only on local disk. Commit and push work to GitHub branches/PRs so work can resume seamlessly from any other laptop or cloud environment.
3. **Cloud-Managed Secrets & State:** Never rely on local-only SQLite databases, local filesystem state, or unbacked local files for real data. Store credentials in cloud secret managers / provider dashboards (Cloudflare Secrets, Clerk, Langfuse Cloud, etc.), using local `.dev.vars` strictly for disposable dev/test runs.
4. **Laptop = Disposable Client:** Treat any local checkout as temporary - verify and deploy against cloud targets and push all work to GitHub so closing or replacing the laptop never interrupts continuity.

# Cloud Account Ownership & Spend Gate

Ambient CLI/MCP credentials on a laptop are never proof of account ownership or permission to spend. Before creating projects, linking billing, enabling paid APIs, provisioning cloud resources, or falling back from free/prepaid compute (e.g., Colab) to any billed cloud provider, verify the active account belongs to the user and get explicit approval for that account and cost.

# Git Sync, Checkpoints, Bulk Pilots & Retry/Quota Gates

1. **Git sync before work:** Run `git fetch origin` and check `git status -sb` before touching code, spawning workers, or running full test suites. Fast-forward (`git pull --ff-only`) if clean and strictly behind; stop and reconcile if local state diverges.
2. **Phase checkpoints & crash recovery:** Track milestones (`Synced` -> `Edited` -> `Tests verified` -> `Committed/Pushed` -> `Pre-prod` -> `Prod`) and persist a `checkpoint.md` recording exact commit SHAs, test counts, and live revisions. Never assume an interrupted run finished - re-verify ground truth mechanically. Before context compaction (~400k tokens) or reliability loss, write a concise 10-line handoff summary. Never run more than 100 helpers at once.
3. **Bulk pilot (>20 items):** For any job repeating the same action on more than 20 items, pilot on 1 item first and save an undo list, then execute the rest in one bulk script and report counts and failures.
4. **3-strike failure limit:** If the same command or tool fails 3 times, stop immediately (do not retry a 4th time), state which command/tool failed and the exact error, and ask how to unblock. When attempts repeat without new evidence, reconsider framing, state, and verification method.
5. **Model switching & 5% quota threshold:** Ignore `[quota]` warnings above 5% remaining and continue on the selected model. At or below 5% remaining (or on actual quota exhaustion), do not switch silently - report remaining quota %, reset time, and completed vs. remaining work, and wait for approval.

# Live Runtime Verification & Seam Guardrails

Unit tests, mocks, and `/healthz` checks prove code compiles and boots - never that live queues, spend, or real-data state behave correctly:

1. **Verify live execution post-deploy:** Query live job queues / schedulers / usage counters on real data (by job kind, `triggerSource`/cause, `run_at - created_at` delay, and backlog) and confirm zero runaway loops or unexpected spend.
2. **Diagnose by trigger & backlog first:** Group anomalies by trigger source and inspect historical backlogs before coding a fix.
3. **Cross-seam tests & loop caps:** Add an integration test combining historical/migrated state with a live event, and bound every self-chaining or retry loop with a hard depth/rate cap.
4. **Pause/budget gates defer (never silently complete):** Outbound kill switches block external sends and paid auto-drafting only - never $0 archival or read-only sync. On budget/rate pauses, reschedule back to `queued` without burning retry attempts or daily cron slots.
5. **Bounded catch-up windows:** Never trigger scheduled jobs on exact-minute equality (`hhmm === "03:15"`); use a catch-up window + transactional once-per-slot guard and advance watermarks only after `enqueue` succeeds.

# End-to-End Pipeline & Dead-Code Discipline

1. **No write-only state:** Ship DB helper, API endpoint, UI control, and error rollback in the same slice whenever writing an actionable/reviewable DB status.
2. **Filter in SQL before `LIMIT`:** Push eligibility/compartment predicates into SQL or bounded per-category queries - never apply `LIMIT N` unfiltered and drop rows in app code.
3. **Atomic state & CAS guards:** Merge shared JSONB atomically in SQL (`jsonb || ...`), guard background overwrites with compare-and-swap predicates, and buffer newer real-time events across in-flight refreshes.
4. **Delete replaced code in the same commit:** Remove superseded legacy files, helpers, and duplicate stubs in the same commit.
5. **Backfill on `SET DEFAULT` migrations:** Include an idempotent `UPDATE` backfill for pre-existing rows (preserving explicit user overrides) alongside `ALTER COLUMN ... SET DEFAULT`.
6. **No dead-click lookalike pills:** Never style a non-interactive `<span>` identically to adjacent clickable `<button>` pills.

# Rule Self-Pruning & Tool Call Hygiene

- **10 KB Always-On Cap:** Keep `~/.gemini/GEMINI.md`, `~/.codex/AGENTS.md`, `~/.claude/CLAUDE.md`, and workspace `AGENTS.md` strictly under `10 KB` (`10,000` bytes). Route domain runbooks (such as `monthly-performance-reports`) into deterministic scripts or on-demand `.agents/skills/<name>/SKILL.md`, and wait for explicit user approval before deleting or altering personal preferences on `/learn`.
- **Tool hygiene:** Confirm a file exists (`ls`/search) before reading; re-read exact target lines before editing; pass ISO dates with timezone (`<= 14` days apart) to Langfuse tools; verify CLI filter flags took effect in returned data; follow the `axi` skill when building agent CLIs.
