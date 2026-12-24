#!/usr/bin/env python3
"""Hermetic unit tests for custom-skills/delightchat/scripts/delightchat."""

from __future__ import annotations

import http.server
import json
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import threading
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
SKILL_DIR = REPO_ROOT / "custom-skills" / "delightchat"
CLI_BIN = SKILL_DIR / "scripts" / "delightchat"


class _FakeMcpHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length") or "0")
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        auth = self.headers.get("Authorization") or ""
        state = self.server.state  # type: ignore[attr-defined]
        state["calls"].append({"path": self.path, "auth": auth, "body": body})

        valid_tokens = state["valid_tokens"]
        if auth not in {f"Bearer {t}" for t in valid_tokens}:
            resp = json.dumps({"error": {"code": "invalid_key", "message": "bad token"}}).encode("utf-8")
            self.send_response(401)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)
            return

        method = body.get("method")
        params = body.get("params") or {}
        if method == "tools/list":
            result = {
                "tools": [
                    {
                        "name": "get_counts",
                        "description": "Get live counts. Extra detail.",
                        "inputSchema": {"type": "object", "properties": {}, "required": []},
                    },
                    {
                        "name": "add_tags",
                        "description": "Add tags to a ticket. More detail.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {"ticket": {"type": "string"}, "tag_ids": {"type": "array"}},
                            "required": ["ticket", "tag_ids"],
                        },
                    },
                ]
            }
            payload = {"jsonrpc": "2.0", "id": body.get("id", 1), "result": result}
        elif method == "tools/call":
            name = params.get("name")
            args = params.get("arguments") or {}
            if name == "get_counts":
                data = {
                    "counts": {
                        "unassigned_by_channel": [
                            {"channel_id": 1, "name": "Live Chat", "count": 3},
                            {"channel_id": 2, "name": "Empty WA", "count": 0},
                        ],
                        "assigned_by_agent": [
                            {"agent_id": 10, "name": "Alice", "count": 2},
                            {"agent_id": 11, "name": "Idle", "count": 0},
                        ],
                        "open_by_tag": [
                            {"tag_id": 50, "name": "Urgent", "count": 0},
                        ],
                    },
                    "seeding": False,
                }
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": json.dumps(data)}], "structuredContent": data, "isError": False}}
            elif name == "whoami":
                data = {"name": "Test Key", "account": {"account_id": 99, "name": "dearnesuto"}}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "list_tickets":
                if args.get("needs_reply") and args.get("active_within_days") == 2:
                    data = {"items": [], "next_cursor": None}
                else:
                    data = {
                        "items": [
                            {
                                "ticket_id": 123,
                                "ref": "R123",
                                "status": "open",
                                "customer_name": "Jane: Doe",
                                "channel_name": "WhatsApp, SG",
                                "last_message_at": "2026-12-24T05:00:00Z",
                                "extra": "hidden-by-default",
                            }
                        ],
                        "next_cursor": "cur-next-1",
                    }
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "get_ticket":
                data = {"ticket_id": args["ticket"], "notes": "x" * 1500}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "get_messages":
                data = {"messages": [{"id": 1, "text": "hello"}], "received_args": args}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "search_conversations":
                data = {"items": [{"ticket_id": 7, "snippet": "refund please"}], "truncated": False}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "add_internal_note":
                data = {"changed": True, "ticket": {"ticket_id": args["ticket"]}, "echo_key": args.get("idempotency_key")}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "add_tags":
                data = {"changed": True, "applied": args}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            elif name == "fail_scope":
                err = {"error": {"code": "missing_scope", "message": "scope required"}}
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": err, "isError": True}}
            elif name == "sse_notify":
                sse = (
                    'event: message\n'
                    'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}\n\n'
                    'event: message\n'
                    'data: {"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"ok":true,"val":0.00001234,"edge":0.9999999999999999},"isError":false}}\n\n'
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(sse)))
                self.end_headers()
                self.wfile.write(sse)
                return
            elif name == "wrong_id":
                payload = {"jsonrpc": "2.0", "id": 2, "result": {"structuredContent": {"bad": True}, "isError": False}}
            elif name == "malformed_json":
                bad = b'{"jsonrpc": "2.0", "id": 1, "result":'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(bad)))
                self.end_headers()
                self.wfile.write(bad)
                return
            elif name == "nonuniform_items":
                data = {
                    "items": [
                        {"ticket_id": 1, "ref": "R1", "status": "open", "unread_count": 2},
                        {"customer": {"name": "Ada"}, "ref": "R2"},
                        {"tags": [{"id": 1, "name": "vip"}], "ref": "R3"},
                    ],
                }
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": data, "isError": False}}
            else:
                payload = {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": {"echo": name, "args": args}, "isError": False}}
        else:
            payload = {"jsonrpc": "2.0", "id": 1, "error": {"code": -32601, "message": "unknown method"}}

        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


class DelightChatCliTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = pathlib.Path(self.tmp.name) / "home"
        self.bin_dir = pathlib.Path(self.tmp.name) / "bin"
        self.home.mkdir()
        self.bin_dir.mkdir()
        self.state = {"valid_tokens": {"env-tok-123"}, "calls": []}
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _FakeMcpHandler)
        self.server.state = self.state  # type: ignore[attr-defined]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/mcp"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def run_cli(self, *args: str, env_extra: dict[str, str] | None = None, include_gcloud_bin: bool = False) -> subprocess.CompletedProcess[str]:
        path_parts = [str(self.bin_dir)] if include_gcloud_bin else []
        # Keep only /usr/bin and /bin when testing without real gcloud on PATH.
        path_parts.extend(["/usr/bin", "/bin"])
        env = {
            "HOME": str(self.home),
            "PATH": os.pathsep.join(path_parts),
            "DELIGHTCHAT_MCP_URL": self.url,
            "DELIGHTCHAT_GCP_PROJECT": "test-proj",
            "DELIGHTCHAT_GCP_SECRET": "test-secret",
        }
        if env_extra:
            env.update(env_extra)
        return subprocess.run(
            [sys.executable, str(CLI_BIN), *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
        )

    def write_fake_gcloud(self, token_file: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path]:
        script = self.bin_dir / "gcloud"
        count_file = self.bin_dir / "gcloud.count"
        args_file = self.bin_dir / "gcloud.args"
        script.write_text(
            f"#!/bin/sh\n"
            f"echo x >> '{count_file}'\n"
            f"printf '%s\\n' \"$*\" >> '{args_file}'\n"
            f"cat '{token_file}'\n",
            encoding="utf-8",
        )
        script.chmod(0o755)
        return count_file, args_file

    def test_mirrors_are_byte_identical_and_executable(self) -> None:
        for rel in (
            "skills/delightchat/SKILL.md",
            "harness/claude-code/skills/delightchat/SKILL.md",
        ):
            target = REPO_ROOT / rel
            self.assertTrue(target.is_file(), f"missing mirror {rel}")
            self.assertEqual(target.read_bytes(), (SKILL_DIR / "SKILL.md").read_bytes(), f"mirror drift in {rel}")
        for rel in (
            "skills/delightchat/scripts/delightchat",
            "harness/claude-code/skills/delightchat/scripts/delightchat",
        ):
            target = REPO_ROOT / rel
            self.assertTrue(target.is_file(), f"missing mirror {rel}")
            self.assertEqual(target.read_bytes(), CLI_BIN.read_bytes(), f"mirror drift in {rel}")
            self.assertTrue(os.access(target, os.X_OK), f"mirror not executable: {rel}")

    def test_unknown_flag_fails_loud_before_http(self) -> None:
        res = self.run_cli("tickets", "--bogus", "1", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(res.returncode, 2)
        self.assertIn("unknown flag --bogus for `tickets`", res.stdout)
        self.assertIn("valid flags for `tickets`:", res.stdout)
        self.assertEqual(self.state["calls"], [])

    def test_no_args_home_view_toon_and_empty_filters(self) -> None:
        res = self.run_cli(env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("bin: ", res.stdout)
        self.assertIn("description: ", res.stdout)
        self.assertIn("unassigned_total: 3", res.stdout)
        self.assertIn("Live Chat", res.stdout)
        self.assertNotIn("Empty WA", res.stdout)
        self.assertIn("hidden_zero_channels: 1", res.stdout)
        self.assertIn("help[3]:", res.stdout)

    def test_env_precedence_and_whoami_json(self) -> None:
        res = self.run_cli("whoami", "--json", env_extra={"DELIGHTCHAT_API_KEY": "Bearer env-tok-123"})
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        data = json.loads(res.stdout)
        self.assertEqual(data["name"], "Test Key")
        self.assertEqual(self.state["calls"][0]["auth"], "Bearer env-tok-123")

    def test_gcloud_cache_0600_and_401_rotation_retry(self) -> None:
        tok_file = pathlib.Path(self.tmp.name) / "secret.txt"
        tok_file.write_text("gcp-tok-old\n", encoding="utf-8")
        count_file, args_file = self.write_fake_gcloud(tok_file)
        self.state["valid_tokens"] = {"gcp-tok-old"}

        r1 = self.run_cli("whoami", include_gcloud_bin=True)
        self.assertEqual(r1.returncode, 0, r1.stdout + r1.stderr)
        self.assertIn(
            "secrets versions access latest --secret=test-secret --project=test-proj",
            args_file.read_text(encoding="utf-8"),
        )
        cache_p = self.home / ".cache" / "delightchat-cli" / "token.json"
        self.assertTrue(cache_p.is_file())
        mode = stat.S_IMODE(cache_p.stat().st_mode)
        self.assertEqual(mode, 0o600)
        self.assertEqual(len(count_file.read_text().splitlines()), 1)

        # Second call reuses cache without invoking gcloud.
        r2 = self.run_cli("whoami", include_gcloud_bin=True)
        self.assertEqual(r2.returncode, 0, r2.stdout + r2.stderr)
        self.assertEqual(len(count_file.read_text().splitlines()), 1)

        # Rotate token: old cached token triggers 401 -> cache evicted -> gcloud re-fetched -> retry succeeds.
        tok_file.write_text("gcp-tok-new\n", encoding="utf-8")
        self.state["valid_tokens"] = {"gcp-tok-new"}
        r3 = self.run_cli("whoami", include_gcloud_bin=True)
        self.assertEqual(r3.returncode, 0, r3.stdout + r3.stderr)
        self.assertEqual(len(count_file.read_text().splitlines()), 2)
        self.assertEqual(self.state["calls"][-1]["auth"], "Bearer gcp-tok-new")

    def test_ignores_mcp_config_and_fails_cleanly_without_env_or_gcp(self) -> None:
        r_miss = self.run_cli("whoami")
        self.assertEqual(r_miss.returncode, 1)
        self.assertIn("missing_credentials", r_miss.stdout)

        cfg = self.home / ".gemini" / "config" / "mcp_config.json"
        cfg.parent.mkdir(parents=True)
        cfg.write_text(json.dumps({"mcpServers": {"delightchat": {"headers": {"Authorization": "Bearer local-tok"}}}}), encoding="utf-8")
        self.state["valid_tokens"] = {"local-tok"}
        r_ignored = self.run_cli("whoami")
        self.assertEqual(r_ignored.returncode, 1)
        self.assertIn("missing_credentials", r_ignored.stdout)
        self.assertEqual(self.state["calls"], [])

    def test_note_rejects_help_and_flags_as_text_value(self) -> None:
        r_help = self.run_cli("note", "123", "--text", "--help", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_help.returncode, 2)
        self.assertIn("requires a value", r_help.stdout)
        self.assertEqual(self.state["calls"], [])

    def test_sse_notification_skip_precision_malformed_json_and_list_indent(self) -> None:
        r_sse = self.run_cli("call", "sse_notify", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_sse.returncode, 0, r_sse.stdout + r_sse.stderr)
        self.assertIn("ok: true", r_sse.stdout)
        self.assertIn("val: 0.00001234", r_sse.stdout)
        self.assertIn("edge: 0.9999999999999999", r_sse.stdout)

        r_wrong = self.run_cli("call", "wrong_id", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_wrong.returncode, 1)
        self.assertIn("error: invalid_response:", r_wrong.stdout)

        r_bad = self.run_cli("call", "malformed_json", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_bad.returncode, 1)
        self.assertIn("error: invalid_response:", r_bad.stdout)
        self.assertNotIn("Traceback", r_bad.stdout + r_bad.stderr)

        r_nonuni = self.run_cli("call", "nonuniform_items", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_nonuni.returncode, 0, r_nonuni.stdout + r_nonuni.stderr)
        self.assertIn("  - ticket_id: 1\n    ref: R1\n    status: open\n    unread_count: 2", r_nonuni.stdout)
        self.assertIn("  - customer:\n      name: Ada\n    ref: R2", r_nonuni.stdout)
        self.assertIn("  - tags[1]{id,name}:\n      1,vip\n    ref: R3", r_nonuni.stdout)

        r_http = self.run_cli("whoami", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123", "DELIGHTCHAT_MCP_URL": "http://example.com/mcp"})
        self.assertEqual(r_http.returncode, 1)
        self.assertIn("invalid_config", r_http.stdout)

        cache_p = self.home / ".cache" / "delightchat-cli" / "token.json"
        cache_p.parent.mkdir(parents=True, exist_ok=True)
        cache_p.write_text("[]", encoding="utf-8")
        r_corrupt = self.run_cli("whoami")
        self.assertEqual(r_corrupt.returncode, 1)
        self.assertIn("missing_credentials", r_corrupt.stdout)
        self.assertNotIn("Traceback", r_corrupt.stdout + r_corrupt.stderr)

        # Refuse symlink pointing outside ~/.gemini/{config,antigravity}.
        ext = pathlib.Path(self.tmp.name) / "dotfiles" / "mcp.json"
        ext.parent.mkdir(parents=True)
        ext.write_text("{}", encoding="utf-8")
        cfg_link = self.home / ".gemini" / "config" / "mcp_config.json"
        cfg_link.parent.mkdir(parents=True, exist_ok=True)
        cfg_link.symlink_to(ext)
        r_sym = self.run_cli("sync-mcp", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_sym.returncode, 1)
        self.assertIn("unsafe_target", r_sym.stdout)
        self.assertEqual(ext.read_text(encoding="utf-8"), "{}")

    def test_tickets_quoting_empty_state_truncation_and_full(self) -> None:
        r = self.run_cli("tickets", "--status", "open", "--days", "7", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('"Jane: Doe"', r.stdout)
        self.assertIn('"WhatsApp, SG"', r.stdout)
        self.assertNotIn("hidden-by-default", r.stdout)
        self.assertIn("next_cursor: cur-next-1", r.stdout)

        r_empty = self.run_cli("tickets", "--needs-reply", "--days", "2", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_empty.returncode, 0, r_empty.stdout + r_empty.stderr)
        self.assertIn("0 matching tickets found", r_empty.stdout)

        r_bad = self.run_cli("tickets", "--days", "3", "--start", "2026-12-01", "--end", "2026-12-03", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_bad.returncode, 2)

        r_trunc = self.run_cli("ticket", "123", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_trunc.returncode, 0)
        self.assertIn("truncated, 1500 chars total", r_trunc.stdout)
        self.assertIn("delightchat ticket 123 --full", r_trunc.stdout)

        r_full = self.run_cli("ticket", "123", "--full", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_full.returncode, 0)
        self.assertNotIn("truncated,", r_full.stdout)
        self.assertIn("x" * 1500, r_full.stdout)

    def test_messages_search_note_tools_schema_call_and_error(self) -> None:
        r_msg = self.run_cli("messages", "123", "R456", "--limit", "5", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_msg.returncode, 0, r_msg.stdout + r_msg.stderr)
        self.assertIn('ticket_ids[2]: "123",R456', r_msg.stdout)

        r_search = self.run_cli("search", "refund", "--limit", "10", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_search.returncode, 0)
        self.assertIn("refund please", r_search.stdout)

        r_note = self.run_cli("note", "R456", "--text", "internal check", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_note.returncode, 0)
        self.assertIn("idempotency_key:", r_note.stdout)
        self.assertIn("changed: true", r_note.stdout)

        r_tools = self.run_cli("tools", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_tools.returncode, 0)
        self.assertIn("tools[2]{name,summary}:", r_tools.stdout)

        r_schema = self.run_cli("schema", "add_tags", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_schema.returncode, 0)
        self.assertIn("required[2]: ticket,tag_ids", r_schema.stdout)

        r_call = self.run_cli("call", "add_tags", "--arg", "ticket=123", "--arg", "tag_ids=[6464]", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_call.returncode, 0)
        self.assertIn("tag_ids[1]: 6464", r_call.stdout)

        r_err = self.run_cli("call", "fail_scope", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_err.returncode, 1)
        self.assertIn("error: missing_scope:", r_err.stdout)
        self.assertIn("help: grant the required scope", r_err.stdout)

    def test_sync_mcp_preserves_other_servers_existing_fields_and_respects_false(self) -> None:
        cfg = self.home / ".gemini" / "config" / "mcp_config.json"
        cfg.parent.mkdir(parents=True)
        cfg.write_text(
            json.dumps({
                "mcpServers": {
                    "other": {"serverUrl": "https://example.com/mcp"},
                    "delightchat": {
                        "disabled": True,
                        "timeoutSeconds": 120,
                        "url": "https://old.example/mcp",
                        "headers": {"X-Custom": "keep-me", "authorization": "Bearer stale"},
                    },
                }
            }),
            encoding="utf-8",
        )
        codex = self.home / ".codex" / "config.toml"
        codex.parent.mkdir(parents=True)
        codex.write_text("# leave untouched\n", encoding="utf-8")

        r_skip = self.run_cli("sync-mcp", "--antigravity=false", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r_skip.returncode, 0, r_skip.stdout + r_skip.stderr)
        self.assertIn("status: skipped", r_skip.stdout)
        self.assertEqual(json.loads(cfg.read_text(encoding="utf-8"))["mcpServers"]["delightchat"]["url"], "https://old.example/mcp")

        r = self.run_cli("sync-mcp", "--antigravity", env_extra={"DELIGHTCHAT_API_KEY": "env-tok-123"})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        data = json.loads(cfg.read_text(encoding="utf-8"))
        self.assertIn("other", data["mcpServers"])
        dc = data["mcpServers"]["delightchat"]
        self.assertEqual(dc["disabled"], True)
        self.assertEqual(dc["timeoutSeconds"], 120)
        self.assertNotIn("url", dc)
        self.assertEqual(dc["serverUrl"], self.url)
        self.assertEqual(dc["headers"]["X-Custom"], "keep-me")
        self.assertNotIn("authorization", dc["headers"])
        self.assertEqual(dc["headers"]["Authorization"], "Bearer env-tok-123")
        self.assertEqual(codex.read_text(encoding="utf-8"), "# leave untouched\n")
        self.assertEqual(stat.S_IMODE(cfg.stat().st_mode), 0o600)
        self.assertNotIn("env-tok-123", r.stdout)

    def test_baseline_rule_under_10kb_and_install_sh_autosyncs_idempotently(self) -> None:
        baseline = (REPO_ROOT / "templates" / "shared-baseline.md").read_text(encoding="utf-8")
        self.assertLess(len(baseline.encode("utf-8")), 10000)
        self.assertNotIn("\u2014", baseline)
        self.assertIn("Try native DelightChat MCP tools first", baseline)
        self.assertIn("https://raw.githubusercontent.com/PeiSaiYong/agent-kit/main/install.sh", baseline)
        self.assertIn("idempotency_key", baseline)
        self.assertIn("run `~/.local/bin/delightchat` automatically without asking", baseline)

        # Build a minimal sandbox kit so install.sh runs completely offline without touching user files.
        sb_home = pathlib.Path(self.tmp.name) / "sb_home"
        sb_kit = pathlib.Path(self.tmp.name) / "sb_kit"
        sb_home.mkdir()
        sb_kit.mkdir()
        for rel in ("install.sh", "plugin.json", "LICENSE", "README.md"):
            src = REPO_ROOT / rel
            if src.is_file():
                dst = sb_kit / rel
                dst.write_bytes(src.read_bytes())
                dst.chmod(src.stat().st_mode)
        import shutil
        for d in ("rules", "templates", "antigravity-overrides", "antigravity-themes", "custom-skills/delightchat"):
            src = REPO_ROOT / d
            if src.is_dir():
                shutil.copytree(src, sb_kit / d)
        (sb_kit / "skills" / "delightchat").mkdir(parents=True, exist_ok=True)
        shutil.copytree(sb_kit / "custom-skills" / "delightchat", sb_kit / "skills" / "delightchat", dirs_exist_ok=True)
        subprocess.run(["git", "init", "-q", str(sb_kit)], check=True)

        # --offline must skip auto-sync even with DELIGHTCHAT_API_KEY set.
        env_base = {
            "HOME": str(sb_home),
            "AGENT_KIT_DIR": str(sb_kit),
            "PATH": f"{os.path.dirname(sys.executable)}:/usr/bin:/bin:/usr/sbin:/sbin",
            "DELIGHTCHAT_API_KEY": "auto-tok-123",
            "DELIGHTCHAT_MCP_URL": self.url,
        }
        r_off = subprocess.run(
            ["sh", str(sb_kit / "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"],
            env=env_base, capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(r_off.returncode, 0, r_off.stdout + r_off.stderr)
        cfg = sb_home / ".gemini" / "config" / "mcp_config.json"
        self.assertFalse(cfg.exists())

        # Without --offline, install.sh auto-syncs delightchat into mcp_config.json.
        r_on = subprocess.run(
            ["sh", str(sb_kit / "install.sh"), "--antigravity", "--no-pull", "--no-hygiene"],
            env=env_base, capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(r_on.returncode, 0, r_on.stdout + r_on.stderr)
        self.assertTrue(cfg.is_file())
        data1 = json.loads(cfg.read_text(encoding="utf-8"))
        self.assertEqual(data1["mcpServers"]["delightchat"]["headers"]["Authorization"], "Bearer auto-tok-123")
        self.assertEqual(data1["mcpServers"]["delightchat"]["serverUrl"], self.url)

        # Existing OAuth entry WITHOUT an Authorization header must NOT be overwritten.
        cfg.write_text(
            json.dumps({"mcpServers": {"delightchat": {"serverUrl": "https://app.delightchat.io/mcp"}}}, indent=2) + "\n",
            encoding="utf-8",
        )
        r_oauth = subprocess.run(
            ["sh", str(sb_kit / "install.sh"), "--antigravity", "--no-pull", "--no-hygiene"],
            env=env_base, capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(r_oauth.returncode, 0, r_oauth.stdout + r_oauth.stderr)
        data_oauth = json.loads(cfg.read_text(encoding="utf-8"))
        self.assertNotIn("headers", data_oauth["mcpServers"]["delightchat"])
        self.assertEqual(data_oauth["mcpServers"]["delightchat"]["serverUrl"], "https://app.delightchat.io/mcp")

        # Directory symlink on ~/.gemini/config pointing outside ~/.gemini with an existing mcp_config.json must be refused.
        ext_dir = pathlib.Path(self.tmp.name) / "dotfiles_gemini_config"
        ext_dir.mkdir()
        ext_cfg = ext_dir / "mcp_config.json"
        ext_cfg.write_text("{}", encoding="utf-8")
        sb_home2 = pathlib.Path(self.tmp.name) / "sb_home2"
        (sb_home2 / ".gemini").mkdir(parents=True)
        (sb_home2 / ".gemini" / "config").symlink_to(ext_dir)
        env_sym = dict(env_base, HOME=str(sb_home2))
        r_dirsym = subprocess.run(
            ["sh", str(sb_kit / "install.sh"), "--antigravity", "--no-pull", "--no-hygiene"],
            env=env_sym, capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(r_dirsym.returncode, 0, r_dirsym.stdout + r_dirsym.stderr)
        self.assertEqual(ext_cfg.read_text(encoding="utf-8"), "{}")

        # Safe symlink ~/.gemini/config -> ~/.gemini/antigravity when mcp_config.json does not yet exist must succeed.
        sb_home3 = pathlib.Path(self.tmp.name) / "sb_home3"
        (sb_home3 / ".gemini" / "antigravity").mkdir(parents=True)
        (sb_home3 / ".gemini" / "config").symlink_to(sb_home3 / ".gemini" / "antigravity")
        env_safe = dict(env_base, HOME=str(sb_home3))
        r_safe = subprocess.run(
            ["sh", str(sb_kit / "install.sh"), "--antigravity", "--no-pull", "--no-hygiene"],
            env=env_safe, capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(r_safe.returncode, 0, r_safe.stdout + r_safe.stderr)
        self.assertTrue((sb_home3 / ".gemini" / "antigravity" / "mcp_config.json").is_file())


if __name__ == "__main__":
    unittest.main()
