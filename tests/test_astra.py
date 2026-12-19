#!/usr/bin/env python3
"""Unit and E2E tests for scripts/astra 3-layer alarm watchdog, circuit-breaker, and telemetry."""

import datetime
import importlib.machinery
import importlib.util
import json
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
ASTRA_BIN = REPO_ROOT / "custom-skills" / "astra-orchestrator" / "scripts" / "astra"


def load_astra_module():
    prev_dont_write = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        loader = importlib.machinery.SourceFileLoader("astra_cli_test", str(ASTRA_BIN))
        spec = importlib.util.spec_from_loader("astra_cli_test", loader)
        mod = importlib.util.module_from_spec(spec)
        loader.exec_module(mod)
        return mod
    finally:
        sys.dont_write_bytecode = prev_dont_write


def init_git_repo(repo_dir: pathlib.Path, branch: str = "main") -> None:
    repo_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", branch], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "Test User"], cwd=repo_dir, check=True, capture_output=True)
    (repo_dir / "app.txt").write_text("v1\n", encoding="utf-8")
    subprocess.run(["git", "add", "app.txt"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=repo_dir, check=True, capture_output=True)
    (repo_dir / "app.txt").write_text("v2\n", encoding="utf-8")


def write_fake_codex(bin_dir: pathlib.Path) -> pathlib.Path:
    bin_dir.mkdir(parents=True, exist_ok=True)
    codex_path = bin_dir / "codex"
    codex_path.write_text(
        """#!/usr/bin/env python3
import json, os, pathlib, sys, time

args = sys.argv[1:]
if args[:2] == ["login", "status"]:
    print("Logged in using ChatGPT")
    sys.exit(0)
if args[:1] == ["--version"]:
    print("codex-cli 0.99.0-test")
    sys.exit(0)
if args[:1] == ["update"]:
    sys.exit(0)

# Record invocation for circuit-breaker assertions
call_log = os.environ.get("FAKE_CODEX_CALL_LOG", "")
if call_log:
    with open(call_log, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(args) + "\\n")

# Parse -o <output_file>
out_file = None
for idx, a in enumerate(args):
    if a == "-o" and idx + 1 < len(args):
        out_file = pathlib.Path(args[idx + 1])

# Drain stdin if piped
if not sys.stdin.isatty():
    _ = sys.stdin.read()

scenario = os.environ.get("FAKE_CODEX_SCENARIO", "clean")
sid = os.environ.get("FAKE_CODEX_SID", "01a27800-0000-7000-8000-000000000001")

if scenario == "instant_error_no_sid":
    sys.stderr.write("fatal startup error\\n")
    sys.exit(1)

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\\n")
    sys.stdout.flush()

emit({"type": "thread.started", "thread_id": sid, "model": "gpt-6.3-astra"})

if scenario == "clean":
    emit({"type": "item.started", "item": {"id": "c1", "type": "command_execution", "command": "git status"}})
    emit({"type": "item.completed", "item": {"id": "c1", "type": "command_execution", "command": "git status"}})
    emit({"type": "item.completed", "item": {"id": "c2", "type": "command_execution", "command": "sed -n '1,20p' app.txt"}})
    emit({"type": "turn.completed", "usage": {"input_tokens": 12000, "cached_input_tokens": 8000, "output_tokens": 450}})
    msg = "No S0/S1 defects found.\\nVERDICT: CLEAN"
    if out_file:
        out_file.write_text(msg, encoding="utf-8")
    emit({"type": "item.completed", "item": {"id": "m1", "type": "agent_message", "text": msg}})
    sys.exit(0)

if scenario == "slow_and_clean":
    emit({"type": "item.completed", "item": {"id": "c1", "type": "command_execution", "command": "git diff"}})
    time.sleep(0.45)
    emit({"type": "turn.completed", "usage": {"input_tokens": 5000, "cached_input_tokens": 0, "output_tokens": 100}})
    msg = "VERDICT: CLEAN"
    if out_file:
        out_file.write_text(msg, encoding="utf-8")
    sys.exit(0)

if scenario == "hang_timeout":
    emit({"type": "item.completed", "item": {"id": "c1", "type": "command_execution", "command": "git diff", "aggregated_output": "SECRET_LEAK_TOKEN_99999"}})
    emit({"type": "error", "message": "SECRET_STDOUT_ERR_88888"})
    if os.environ.get("FAKE_CODEX_EMPTY_STDERR") != "1":
        sys.stderr.write("SECRET_STDERR_HEADER_77777\\n")
        sys.stderr.flush()
    pid_file = os.environ.get("FAKE_CODEX_PID_FILE", "")
    grandchild_pid_file = os.environ.get("FAKE_CODEX_GRANDCHILD_PID_FILE", "")
    if grandchild_pid_file:
        import subprocess as _sp
        gc = _sp.Popen([sys.executable, "-c", "import signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(30)"])
        pathlib.Path(grandchild_pid_file).write_text(str(gc.pid), encoding="utf-8")
    if pid_file:
        pathlib.Path(pid_file).write_text(str(os.getpid()), encoding="utf-8")
    time.sleep(20)
    sys.exit(0)

if scenario == "slow_concurrent":
    emit({"type": "item.completed", "item": {"id": "c1", "type": "command_execution", "command": "git diff"}})
    time.sleep(0.8)
    emit({"type": "turn.completed", "usage": {"input_tokens": 3000, "cached_input_tokens": 0, "output_tokens": 100}})
    if out_file:
        out_file.write_text("VERDICT: CLEAN", encoding="utf-8")
    sys.exit(0)

if scenario == "effort_fallback_timeout":
    # Reject xhigh after 0.45s, then hang on high so cumulative timeout must cut off at ~0.8s total
    if any('model_reasoning_effort="xhigh"' in a for a in args):
        time.sleep(0.45)
        sys.stderr.write("invalid value for model_reasoning_effort: xhigh unsupported\\n")
        sys.exit(1)
    time.sleep(5.0)
    if out_file:
        out_file.write_text("VERDICT: CLEAN", encoding="utf-8")
    sys.exit(0)

if scenario == "task_always_issues":
    is_review = any('sandbox_mode="read-only"' in a for a in args)
    if is_review:
        emit({"type": "turn.completed", "usage": {"input_tokens": 1000, "cached_input_tokens": 0, "output_tokens": 100}})
        if out_file:
            out_file.write_text("S1: synthetic issue\\nVERDICT: ISSUES_FOUND", encoding="utf-8")
        sys.exit(0)
    emit({"type": "turn.completed", "usage": {"input_tokens": 2000, "cached_input_tokens": 0, "output_tokens": 100}})
    if out_file:
        out_file.write_text("DONE: applied fix", encoding="utf-8")
    sys.exit(0)

if scenario == "resume_delta":
    rollout_dir = pathlib.Path.home() / ".codex" / "sessions" / "2026" / "12" / "15"
    rollout_dir.mkdir(parents=True, exist_ok=True)
    rfile = rollout_dir / f"rollout-2026-12-15T10-00-00-{sid}.jsonl"
    # Stale rollout only advances by 400 tok while stdout reports 1000 tok -> must pick max(400, 1000) = 1000
    with open(rfile, "a", encoding="utf-8") as fh:
        fh.write(json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 10300, "cached_input_tokens": 0, "output_tokens": 100, "total_tokens": 10400}}}}) + "\\n")
    emit({"type": "turn.completed", "usage": {"input_tokens": 900, "cached_input_tokens": 0, "output_tokens": 100}})
    if out_file:
        out_file.write_text("DONE: resumed cleanly", encoding="utf-8")
    sys.exit(0)

if scenario == "resume_mismatch_last":
    # Simulates resuming Codex session B (which already has 50k historic rollout tokens) when Astra cached session A
    emit({"type": "item.completed", "item": {"id": "c_new", "type": "command_execution", "command": "echo hi"}})
    emit({"type": "turn.completed", "usage": {"input_tokens": 1200, "cached_input_tokens": 0, "output_tokens": 300}})
    if out_file:
        out_file.write_text("DONE: resumed other session", encoding="utf-8")
    sys.exit(0)

if scenario == "instant_error_no_sid":
    sys.stderr.write("fatal startup error\\n")
    sys.exit(1)

if scenario == "too_many_cmds":
    for n in range(1, 5):
        emit({"type": "item.started", "item": {"id": f"cmd_{n}", "type": "command_execution", "command": f"echo {n}"}})
        emit({"type": "item.completed", "item": {"id": f"cmd_{n}", "type": "command_execution", "command": f"echo {n}"}})
    emit({"type": "turn.completed", "usage": {"input_tokens": 2000, "cached_input_tokens": 0, "output_tokens": 100}})
    if out_file:
        out_file.write_text("VERDICT: CLEAN", encoding="utf-8")
    sys.exit(0)

if scenario == "too_many_tokens":
    emit({"type": "turn.completed", "usage": {"input_tokens": 800000, "cached_input_tokens": 0, "output_tokens": 5000}})
    if out_file:
        out_file.write_text("VERDICT: CLEAN", encoding="utf-8")
    sys.exit(0)

if scenario == "escalation_cmd":
    emit({
        "type": "item.completed",
        "item": {
            "id": "esc_1",
            "type": "command_execution",
            "command": "rm -rf /tmp/x",
            "sandbox_permissions": "require_escalated",
        },
    })
    emit({"type": "turn.completed", "usage": {"input_tokens": 1000, "cached_input_tokens": 0, "output_tokens": 50}})
    if out_file:
        out_file.write_text("VERDICT: CLEAN", encoding="utf-8")
    sys.exit(0)

if scenario == "guardian_rollout":
    # Write a rollout log containing both benign additional_tools AND a real Guardian auto_review event
    rollout_dir = pathlib.Path.home() / ".codex" / "sessions" / "2026" / "12" / "15"
    rollout_dir.mkdir(parents=True, exist_ok=True)
    rfile = rollout_dir / f"rollout-2026-12-15T10-00-00-{sid}.jsonl"
    rfile.write_text(
        json.dumps({"type": "response_item", "payload": {"type": "additional_tools", "tools": [{"description": "sandbox_permissions: require_escalated"}]}}) + "\\n"
        + json.dumps({"type": "event_msg", "payload": {"type": "raw_response_completed", "response_id": "resp_g1", "guardian": {"model": "codex-auto-review"}}}) + "\\n"
        + json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 9000, "cached_input_tokens": 0, "output_tokens": 300, "total_tokens": 9300}}}}) + "\\n",
        encoding="utf-8",
    )
    time.sleep(0.55)
    if out_file:
        out_file.write_text("VERDICT: CLEAN", encoding="utf-8")
    sys.exit(0)

if scenario == "instant_error":
    sys.stderr.write("temporary transport failure\\n")
    sys.exit(1)

if scenario == "task_done":
    emit({"type": "item.completed", "item": {"id": "t1", "type": "command_execution", "command": "pytest"}})
    emit({"type": "turn.completed", "usage": {"input_tokens": 4000, "cached_input_tokens": 2000, "output_tokens": 300}})
    if out_file:
        out_file.write_text("DONE: updated app.txt", encoding="utf-8")
    sys.exit(0)

sys.exit(0)
""",
        encoding="utf-8",
    )
    codex_path.chmod(codex_path.stat().st_mode | stat.S_IEXEC)
    return codex_path


class AstraWatchdogAndCircuitBreakerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="astra-unit-")
        self.root = pathlib.Path(self.tmp.name)
        self.home = self.root / "home"
        self.home.mkdir()
        self.bin_dir = self.root / "bin"
        write_fake_codex(self.bin_dir)
        self.repo = self.root / "demo-repo"
        init_git_repo(self.repo)
        self.notify_log = self.root / "notify.jsonl"
        self.call_log = self.root / "codex-calls.jsonl"

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def base_env(self, **extra: str) -> dict[str, str]:
        env = os.environ.copy()
        env["HOME"] = str(self.home)
        env["PATH"] = f"{self.bin_dir}{os.pathsep}{env.get('PATH', '')}"
        env["ASTRA_NO_AUTO_UPDATE"] = "1"
        env["ASTRA_DISABLE_NOTIFY"] = "1"
        env.pop("ASTRA_NOTIFY_SOFT", None)
        env["ASTRA_NOTIFY_LOG"] = str(self.notify_log)
        env["FAKE_CODEX_CALL_LOG"] = str(self.call_log)
        env.update(extra)
        return env

    def run_astra(self, args: list[str], **extra_env: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [str(ASTRA_BIN), *args],
            cwd=str(self.repo),
            env=self.base_env(**extra_env),
            capture_output=True,
            text=True,
            timeout=15,
        )

    def read_jsonl(self, path: pathlib.Path) -> list[dict]:
        if not path.is_file():
            return []
        return [json.loads(ln) for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]

    def test_mirrors_are_byte_identical_and_executable(self) -> None:
        for rel in (
            "skills/astra-orchestrator/scripts/astra",
            "harness/claude-code/skills/astra-orchestrator/scripts/astra",
        ):
            target = REPO_ROOT / rel
            self.assertTrue(target.is_file(), f"missing mirror {rel}")
            self.assertEqual(target.read_bytes(), ASTRA_BIN.read_bytes(), f"mirror drift in {rel}")
            self.assertTrue(os.access(target, os.X_OK), f"mirror not executable: {rel}")

    def test_event_monitor_ignores_additional_tools_and_dedups_cmds(self) -> None:
        mod = load_astra_module()
        mon = mod.EventMonitor(review_mode=True)
        mon.ingest_line(
            json.dumps({
                "type": "response_item",
                "payload": {
                    "type": "additional_tools",
                    "tools": [{"description": "sandbox_permissions: require_escalated; approvals_reviewer: auto_review"}],
                },
            }),
            source="rollout",
        )
        mon.ingest_line(
            json.dumps({
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": "developer",
                    "content": [{"type": "input_text", "text": "NEVER set sandbox_permissions=require_escalated"}],
                },
            }),
            source="rollout",
        )
        mon.ingest_line(json.dumps({"type": "item.started", "item": {"id": "c1", "type": "command_execution"}}), source="stdout")
        mon.ingest_line(json.dumps({"type": "item.completed", "item": {"id": "c1", "type": "command_execution"}}), source="stdout")
        mon.ingest_line(json.dumps({"type": "response_item", "payload": {"type": "custom_tool_call", "call_id": "call_1", "name": "exec", "input": "git diff"}}), source="rollout")
        self.assertEqual(mon.escalation_count, 0)
        self.assertEqual(mon.cmd_count, 1)

    def test_clean_review_emits_telemetry_and_no_alarms(self) -> None:
        res = self.run_astra(["review", "--uncommitted", "--intent", "verify clean"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("status: done", res.stdout)
        self.assertRegex(res.stdout, r"telemetry: \d+\.\d+s \| 12\.4k tok \| 2 cmds \| 0 escalations \| review 1/2")
        self.assertNotIn("alarms[", res.stdout)
        self.assertEqual(self.read_jsonl(self.home / ".codex" / "tmp" / "astra-orchestrator" / "alarms.jsonl"), [])

    def test_soft_alarm_wall_clock_persists_and_notifies(self) -> None:
        res = self.run_astra(
            ["review", "--uncommitted", "--intent", "slow run"],
            FAKE_CODEX_SCENARIO="slow_and_clean",
            ASTRA_SOFT_ALARM_SECONDS="0.2",
            ASTRA_HARD_TIMEOUT_SECONDS="5",
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("slow_review,soft,", res.stdout)
        self.assertIn("[ASTRA ALARM:slow_review]", res.stderr)
        alarms = self.read_jsonl(self.home / ".codex" / "tmp" / "astra-orchestrator" / "alarms.jsonl")
        self.assertEqual([a["code"] for a in alarms], ["slow_review"])
        notifs = self.read_jsonl(self.notify_log)
        self.assertEqual(notifs, [])

        res_opt_in = self.run_astra(
            ["review", "--uncommitted", "--intent", "slow run opt in", "--allow-extra-review"],
            FAKE_CODEX_SCENARIO="slow_and_clean",
            ASTRA_SOFT_ALARM_SECONDS="0.2",
            ASTRA_HARD_TIMEOUT_SECONDS="5",
            ASTRA_NOTIFY_SOFT="1",
        )
        self.assertEqual(res_opt_in.returncode, 0, res_opt_in.stdout + res_opt_in.stderr)
        notifs_opt_in = self.read_jsonl(self.notify_log)
        self.assertEqual([n["code"] for n in notifs_opt_in], ["slow_review"])
        self.assertEqual([n["severity"] for n in notifs_opt_in], ["soft"])

    def test_hard_timeout_kills_hanging_review_and_returns_diagnostics(self) -> None:
        res = self.run_astra(
            ["review", "--uncommitted", "--intent", "hang", "--timeout", "0.7"],
            FAKE_CODEX_SCENARIO="hang_timeout",
            ASTRA_SOFT_ALARM_SECONDS="0.25",
        )
        self.assertEqual(res.returncode, 1, res.stdout + res.stderr)
        self.assertIn("status: alarm_timeout", res.stdout)
        self.assertIn("slow_review,soft,", res.stdout)
        self.assertIn("timeout,hard,", res.stdout)
        self.assertIn("diagnostics: |", res.stdout)
        self.assertIn("recent_events:", res.stdout)
        self.assertNotIn("SECRET_STDERR_HEADER_77777", res.stdout)
        self.assertNotIn("SECRET_STDOUT_ERR_88888", res.stdout)
        self.assertNotIn("SECRET_LEAK_TOKEN_99999", res.stdout)
        alarms = self.read_jsonl(self.home / ".codex" / "tmp" / "astra-orchestrator" / "alarms.jsonl")
        codes = [a["code"] for a in alarms]
        self.assertIn("slow_review", codes)
        self.assertIn("timeout", codes)
        notifs = self.read_jsonl(self.notify_log)
        self.assertEqual([n["code"] for n in notifs], ["timeout"])

    def test_invalid_timeout_flag_exits_2(self) -> None:
        res = self.run_astra(["review", "--timeout", "0"])
        self.assertEqual(res.returncode, 2)
        self.assertIn("invalid --timeout", res.stdout)

    def test_excessive_commands_and_tokens_and_escalation_alarms(self) -> None:
        r_cmds = self.run_astra(
            ["review", "--uncommitted", "--intent", "cmds", "--allow-extra-review"],
            FAKE_CODEX_SCENARIO="too_many_cmds",
            ASTRA_MAX_REVIEW_CMDS="3",
        )
        self.assertEqual(r_cmds.returncode, 0, r_cmds.stdout + r_cmds.stderr)
        self.assertIn("excessive_commands,soft,", r_cmds.stdout)
        self.assertIn("| 4 cmds |", r_cmds.stdout)

        r_tok = self.run_astra(
            ["review", "--uncommitted", "--intent", "toks", "--allow-extra-review"],
            FAKE_CODEX_SCENARIO="too_many_tokens",
            ASTRA_MAX_REVIEW_TOKENS="750000",
        )
        self.assertEqual(r_tok.returncode, 0, r_tok.stdout + r_tok.stderr)
        self.assertIn("excessive_tokens,soft,", r_tok.stdout)

        r_esc = self.run_astra(
            ["review", "--uncommitted", "--intent", "esc", "--allow-extra-review"],
            FAKE_CODEX_SCENARIO="escalation_cmd",
        )
        self.assertEqual(r_esc.returncode, 0, r_esc.stdout + r_esc.stderr)
        self.assertIn("escalation_detected,soft,", r_esc.stdout)
        self.assertIn("| 1 escalations |", r_esc.stdout)

        r_guard = self.run_astra(
            ["review", "--uncommitted", "--intent", "guardian", "--allow-extra-review"],
            FAKE_CODEX_SCENARIO="guardian_rollout",
            FAKE_CODEX_SID="01a27800-0000-7000-8000-000000000099",
        )
        self.assertEqual(r_guard.returncode, 0, r_guard.stdout + r_guard.stderr)
        self.assertIn("escalation_detected,soft,", r_guard.stdout)
        self.assertIn("Guardian auto_review", r_guard.stdout)

    def test_env_var_cannot_bypass_two_review_cap(self) -> None:
        self.assertEqual(self.run_astra(["review", "--uncommitted", "--intent", "1"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        self.assertEqual(self.run_astra(["review", "--uncommitted", "--intent", "2"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        r3 = self.run_astra(
            ["review", "--uncommitted", "--intent", "3"],
            FAKE_CODEX_SCENARIO="clean",
            ASTRA_REVIEW_CAP="10",
            ASTRA_REVIEW_WINDOW_MINUTES="0.0001",
        )
        self.assertEqual(r3.returncode, 2)
        self.assertIn("status: alarm_review_cap_exceeded", r3.stdout)

    def test_commit_sha_aliases_share_review_cap(self) -> None:
        full_sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=self.repo, check=True, capture_output=True, text=True).stdout.strip()
        short_sha = full_sha[:7]
        self.assertEqual(self.run_astra(["review", "--commit", full_sha, "--intent", "1"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        self.assertEqual(self.run_astra(["review", "--commit", full_sha, "--intent", "2"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        r3 = self.run_astra(["review", "--commit", short_sha, "--intent", "3"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r3.returncode, 2)
        self.assertIn("status: alarm_review_cap_exceeded", r3.stdout)

    def test_concurrent_reviews_respect_review_cap(self) -> None:
        self.assertEqual(self.run_astra(["review", "--uncommitted", "--intent", "1"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        env = self.base_env(FAKE_CODEX_SCENARIO="slow_concurrent")
        p1 = subprocess.Popen([str(ASTRA_BIN), "review", "--uncommitted", "--intent", "c2a"], cwd=str(self.repo), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        p2 = subprocess.Popen([str(ASTRA_BIN), "review", "--uncommitted", "--intent", "c2b"], cwd=str(self.repo), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        out1, _ = p1.communicate(timeout=15)
        out2, _ = p2.communicate(timeout=15)
        codes = sorted([p1.returncode, p2.returncode])
        self.assertEqual(codes, [0, 2], f"p1={p1.returncode} p2={p2.returncode}\n{out1}\n{out2}")
        self.assertIn("alarm_review_cap_exceeded", out1 + out2)

    def test_task_internal_reviews_enforce_two_review_cap(self) -> None:
        res = self.run_astra(
            ["task", "fix bug", "--max-rounds", "3"],
            FAKE_CODEX_SCENARIO="task_always_issues",
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("review 2/2", res.stdout)
        self.assertIn("review_cap_reached", res.stdout)
        calls = self.read_jsonl(self.call_log)
        review_calls = [c for c in calls if any('sandbox_mode="read-only"' in a for a in c)]
        self.assertEqual(len(review_calls), 2)
        # Standalone review immediately after shares the exact same 2/2 budget and is blocked
        r_after = self.run_astra(["review", "--uncommitted", "--intent", "after-task"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r_after.returncode, 2, r_after.stdout + r_after.stderr)
        self.assertIn("status: alarm_review_cap_exceeded", r_after.stdout)

    def test_sigterm_cleans_up_child_codex_process(self) -> None:
        pid_file = self.root / "child.pid"
        gc_pid_file = self.root / "grandchild.pid"
        env = self.base_env(
            FAKE_CODEX_SCENARIO="hang_timeout",
            FAKE_CODEX_PID_FILE=str(pid_file),
            FAKE_CODEX_GRANDCHILD_PID_FILE=str(gc_pid_file),
        )
        import time as _time
        with subprocess.Popen(
            [str(ASTRA_BIN), "review", "--uncommitted", "--intent", "sigterm", "--timeout", "30"],
            cwd=str(self.repo),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        ) as proc:
            deadline = _time.monotonic() + 5.0
            while (not pid_file.is_file() or not gc_pid_file.is_file()) and _time.monotonic() < deadline:
                _time.sleep(0.05)
            self.assertTrue(pid_file.is_file(), "child codex did not start in time")
            self.assertTrue(gc_pid_file.is_file(), "grandchild did not start in time")
            child_pid = int(pid_file.read_text(encoding="utf-8").strip())
            gc_pid = int(gc_pid_file.read_text(encoding="utf-8").strip())
            proc.terminate()
            proc.wait(timeout=8)
        _time.sleep(0.25)
        with self.assertRaises(ProcessLookupError):
            os.kill(child_pid, 0)
        with self.assertRaises(ProcessLookupError):
            os.kill(gc_pid, 0)

    def test_fallback_attempts_share_cumulative_hard_timeout(self) -> None:
        import time as _time
        t0 = _time.monotonic()
        res = self.run_astra(
            ["review", "--uncommitted", "--intent", "fallback-to", "--timeout", "0.9"],
            FAKE_CODEX_SCENARIO="effort_fallback_timeout",
            ASTRA_SOFT_ALARM_SECONDS="5",
        )
        elapsed = _time.monotonic() - t0
        self.assertEqual(res.returncode, 1, res.stdout + res.stderr)
        self.assertIn("status: alarm_timeout", res.stdout)
        self.assertLess(elapsed, 2.5)

    def test_stale_rollout_does_not_suppress_stdout_token_alarm(self) -> None:
        mod = load_astra_module()
        mon = mod.EventMonitor(review_mode=True)
        mon.ingest_line(
            json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 700000, "output_tokens": 0, "total_tokens": 700000}}}}),
            source="rollout",
        )
        mon.ingest_line(
            json.dumps({"type": "turn.completed", "usage": {"input_tokens": 805000, "output_tokens": 0}}),
            source="stdout",
        )
        self.assertEqual(mon.total_tokens, 805000)

    def test_early_failure_does_not_steal_unrelated_session_telemetry(self) -> None:
        old_sid = "01a27800-0000-7000-8000-000000000777"
        codex_dir = self.home / ".codex"
        rollout_dir = codex_dir / "sessions" / "2026" / "12" / "15"
        rollout_dir.mkdir(parents=True, exist_ok=True)
        (codex_dir / "session_index.jsonl").write_text(
            json.dumps({"id": old_sid, "thread_name": "old", "updated_at": "2026-12-15T00:00:00Z"}) + "\n",
            encoding="utf-8",
        )
        (rollout_dir / f"rollout-2026-12-15T00-00-00-{old_sid}.jsonl").write_text(
            json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 99000, "output_tokens": 1000, "total_tokens": 100000}}}}) + "\n",
            encoding="utf-8",
        )
        r_fail = self.run_astra(["review", "--uncommitted", "--intent", "fail"], FAKE_CODEX_SCENARIO="instant_error_no_sid")
        self.assertEqual(r_fail.returncode, 1)
        self.assertIn("| 0 tok | 0 cmds |", r_fail.stdout)
        self.assertNotIn(old_sid, r_fail.stdout)
        # Verify slot #1 is still free
        r1 = self.run_astra(["review", "--uncommitted", "--intent", "real1"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r1.returncode, 0)
        self.assertIn("review 1/2", r1.stdout)

    def test_timeout_diagnostics_never_leak_raw_command_output(self) -> None:
        res = self.run_astra(
            ["review", "--uncommitted", "--intent", "redact", "--timeout", "0.5"],
            FAKE_CODEX_SCENARIO="hang_timeout",
            FAKE_CODEX_EMPTY_STDERR="1",
            ASTRA_SOFT_ALARM_SECONDS="5",
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn("status: alarm_timeout", res.stdout)
        self.assertIn("recent_events:", res.stdout)
        self.assertNotIn("SECRET_LEAK_TOKEN_99999", res.stdout)

    def test_resume_records_delta_telemetry_without_double_counting(self) -> None:
        sid = "01a27800-0000-7000-8000-000000000888"
        rollout_dir = self.home / ".codex" / "sessions" / "2026" / "12" / "15"
        rollout_dir.mkdir(parents=True, exist_ok=True)
        (rollout_dir / f"rollout-2026-12-15T10-00-00-{sid}.jsonl").write_text(
            json.dumps({"type": "response_item", "payload": {"type": "custom_tool_call", "call_id": "c1", "name": "exec", "input": "ls"}}) + "\n"
            + json.dumps({"type": "response_item", "payload": {"type": "custom_tool_call", "call_id": "c2", "name": "exec", "input": "pwd"}}) + "\n"
            + json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 9900, "cached_input_tokens": 0, "output_tokens": 100, "total_tokens": 10000}}}}) + "\n",
            encoding="utf-8",
        )
        res = self.run_astra(
            ["resume", sid, "small followup"],
            FAKE_CODEX_SCENARIO="resume_delta",
            FAKE_CODEX_SID=sid,
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("| 1k tok | 0 cmds |", res.stdout)
        receipts = self.read_jsonl(self.home / ".codex" / "tmp" / "astra-orchestrator" / "runs.jsonl")
        self.assertEqual(receipts[-1]["codex_tokens"]["total"], 1000)
        self.assertEqual(receipts[-1]["cmds"], 0)

    def test_resume_last_session_mismatch_uses_turn_stdout_only(self) -> None:
        sid_a = "01a27800-0000-7000-8000-000000000901"
        sid_b = "01a27800-0000-7000-8000-000000000902"
        cache_dir = self.home / ".codex" / "tmp" / "astra-orchestrator"
        cache_dir.mkdir(parents=True, exist_ok=True)
        (cache_dir / "last.json").write_text(json.dumps({"session_id": sid_a, "sandbox": "workspace-write"}), encoding="utf-8")
        rollout_dir = self.home / ".codex" / "sessions" / "2026" / "12" / "15"
        rollout_dir.mkdir(parents=True, exist_ok=True)
        # Session B has 50k historical tokens, and is NOT in session_index yet so baseline_sid falls back to sid_a
        (rollout_dir / f"rollout-2026-12-15T10-00-00-{sid_b}.jsonl").write_text(
            json.dumps({"type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 49000, "cached_input_tokens": 0, "output_tokens": 1000, "total_tokens": 50000}}}}) + "\n",
            encoding="utf-8",
        )
        res = self.run_astra(
            ["resume", "--last", "tiny nudge"],
            FAKE_CODEX_SCENARIO="resume_mismatch_last",
            FAKE_CODEX_SID=sid_b,
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("| 1.5k tok | 1 cmds |", res.stdout)

    def test_base_branch_and_commit_head_share_review_cap(self) -> None:
        subprocess.run(["git", "checkout", "-b", "feat/cross-scope"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "add", "app.txt"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "c1"], cwd=self.repo, check=True, capture_output=True)
        self.assertEqual(self.run_astra(["review", "--base", "main", "--intent", "b1"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        self.assertEqual(self.run_astra(["review", "--base", "main", "--intent", "b2"], FAKE_CODEX_SCENARIO="clean").returncode, 0)
        r_commit = self.run_astra(["review", "--commit", "HEAD", "--intent", "c3"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r_commit.returncode, 2, r_commit.stdout + r_commit.stderr)
        self.assertIn("status: alarm_review_cap_exceeded", r_commit.stdout)

    def test_two_review_circuit_breaker_and_override_and_head_reset(self) -> None:
        # Check #1 (1/2) -> allowed
        r1 = self.run_astra(["review", "--uncommitted", "--intent", "c1"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r1.returncode, 0, r1.stdout + r1.stderr)
        self.assertIn("review 1/2", r1.stdout)

        # Instant pre-exec error does NOT burn slot #2
        r_err = self.run_astra(["review", "--uncommitted", "--intent", "err"], FAKE_CODEX_SCENARIO="instant_error")
        self.assertEqual(r_err.returncode, 1)

        # Check #2 (2/2) -> allowed
        r2 = self.run_astra(["review", "--uncommitted", "--intent", "c2"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r2.returncode, 0, r2.stdout + r2.stderr)
        self.assertIn("review 2/2", r2.stdout)

        calls_before_block = len(self.read_jsonl(self.call_log))

        # Check #3 -> BLOCKED with exit 2, notification, alarms.jsonl, zero codex invocation
        r3 = self.run_astra(["review", "--uncommitted", "--intent", "c3"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r3.returncode, 2, r3.stdout + r3.stderr)
        self.assertIn("status: alarm_review_cap_exceeded", r3.stdout)
        self.assertIn("review 3/2", r3.stdout)
        self.assertIn("review_cap_exceeded,block,", r3.stdout)
        self.assertIn("--allow-extra-review", r3.stdout)
        self.assertEqual(len(self.read_jsonl(self.call_log)), calls_before_block)
        notifs = self.read_jsonl(self.notify_log)
        self.assertTrue(any("Astra Blocked Check #3 in demo-repo" in n["title"] for n in notifs), notifs)

        # Explicit --allow-extra-review allows Check #3
        r3_ok = self.run_astra(
            ["review", "--uncommitted", "--intent", "c3-override", "--allow-extra-review"],
            FAKE_CODEX_SCENARIO="clean",
        )
        self.assertEqual(r3_ok.returncode, 0, r3_ok.stdout + r3_ok.stderr)
        self.assertIn("review 3/2", r3_ok.stdout)

        # Unapproved Check #4 is still blocked
        r4 = self.run_astra(["review", "--uncommitted", "--intent", "c4"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r4.returncode, 2)
        self.assertIn("status: alarm_review_cap_exceeded", r4.stdout)

        # Advancing HEAD with a new commit resets uncommitted review count to 1/2
        subprocess.run(["git", "add", "app.txt"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "shipped"], cwd=self.repo, check=True, capture_output=True)
        (self.repo / "app.txt").write_text("v3\n", encoding="utf-8")
        r_new = self.run_astra(["review", "--uncommitted", "--intent", "fresh"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r_new.returncode, 0, r_new.stdout + r_new.stderr)
        self.assertIn("review 1/2", r_new.stdout)

    def test_base_branch_review_shares_cap_across_commits_on_same_branch(self) -> None:
        subprocess.run(["git", "checkout", "-b", "feat/x"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "add", "app.txt"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "c1"], cwd=self.repo, check=True, capture_output=True)
        r1 = self.run_astra(["review", "--base", "main", "--intent", "pr1"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r1.returncode, 0, r1.stdout + r1.stderr)
        self.assertIn("review 1/2", r1.stdout)

        (self.repo / "app.txt").write_text("v3\n", encoding="utf-8")
        subprocess.run(["git", "add", "app.txt"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "c2"], cwd=self.repo, check=True, capture_output=True)
        r2 = self.run_astra(["review", "--base", "main", "--intent", "pr2"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r2.returncode, 0, r2.stdout + r2.stderr)
        self.assertIn("review 2/2", r2.stdout)

        (self.repo / "app.txt").write_text("v4\n", encoding="utf-8")
        subprocess.run(["git", "add", "app.txt"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "c3"], cwd=self.repo, check=True, capture_output=True)
        r3 = self.run_astra(["review", "--base", "main", "--intent", "pr3"], FAKE_CODEX_SCENARIO="clean")
        self.assertEqual(r3.returncode, 2)
        self.assertIn("status: alarm_review_cap_exceeded", r3.stdout)

    def test_task_resume_view_and_stats_surface_telemetry_and_recent_alarms(self) -> None:
        # Empty stats shows definitive empty alarms state at top
        st_empty = self.run_astra(["stats"])
        self.assertEqual(st_empty.returncode, 0, st_empty.stdout + st_empty.stderr)
        self.assertIn("recent_alarms: 0 alarms recorded", st_empty.stdout)
        self.assertLess(st_empty.stdout.index("recent_alarms:"), st_empty.stdout.index("gate_kpis:"))

        # Task + Resume + View all emit telemetry lines
        t_res = self.run_astra(["task", "do thing", "--no-gate"], FAKE_CODEX_SCENARIO="task_done")
        self.assertEqual(t_res.returncode, 0, t_res.stdout + t_res.stderr)
        self.assertRegex(t_res.stdout, r"telemetry: \d+\.\d+s \| 4\.3k tok \| 1 cmds \| 0 escalations \| review 0/2")

        res_res = self.run_astra(["resume", "--last", "follow up"], FAKE_CODEX_SCENARIO="task_done")
        self.assertEqual(res_res.returncode, 0, res_res.stdout + res_res.stderr)
        self.assertRegex(res_res.stdout, r"telemetry: \d+\.\d+s \| 4\.3k tok \| 1 cmds \| 0 escalations \| review 0/2")

        # Trigger an alarm and verify view + stats surface it at top
        rev_res = self.run_astra(
            ["review", "--uncommitted", "--intent", "trigger"],
            FAKE_CODEX_SCENARIO="too_many_tokens",
            ASTRA_MAX_REVIEW_TOKENS="500",
        )
        self.assertEqual(rev_res.returncode, 0, rev_res.stdout + rev_res.stderr)

        view_res = self.run_astra(["view", "--last"])
        self.assertEqual(view_res.returncode, 0, view_res.stdout + view_res.stderr)
        self.assertIn("telemetry:", view_res.stdout)
        self.assertIn("excessive_tokens,soft,", view_res.stdout)

        st = self.run_astra(["stats", "--cd", str(self.repo)])
        self.assertEqual(st.returncode, 0, st.stdout + st.stderr)
        self.assertIn("recent_alarms_count: 1", st.stdout)
        self.assertIn("excessive_tokens,soft,", st.stdout)
        self.assertLess(st.stdout.index("recent_alarms_count:"), st.stdout.index("gate_kpis:"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
