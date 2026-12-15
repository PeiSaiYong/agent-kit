#!/usr/bin/env node

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TERMS = [
  { key: "`Task`", re: /`Task`|\bTask (tool|subagent|call)/ },
  { key: "`AskQuestion`", re: /AskQuestion/ },
  { key: "todolist", re: /\btodo ?list\b/i },
  { key: "generalPurpose", re: /generalPurpose/ },
  { key: "poteto-agent", re: /poteto-agent/ },
  { key: "comment-sicko", re: /comment-sicko/ },
  { key: "`readonly: true`", re: /readonly: (true|false)|readonly\/Ask/ },
  { key: "`environment: \"cloud\"`", re: /environment: "(cloud|local)"/ },
  { key: "cloud_base_branch", re: /cloud_base_branch/ },
  { key: "`run_in_background: true`", re: /run_in_background/ },
  { key: "`resume`", re: /`resume`/ },
  { key: "`file_attachments`", re: /file_attachments/ },
  { key: "claude-", re: /\bclaude-[a-z]+-\d/ },
  { key: "grok-", re: /\bgrok-\d/ },
  { key: "gpt-", re: /\bgpt-\d/ },
  { key: "inherit-parent", re: /inherit-parent/ },
  { key: "pstack-models.mdc", re: /pstack-models\.mdc/ },
  { key: ".cursor/skills/", re: /\.cursor\/skills/ },
  { key: "~/.cursor/plugins/", re: /\.cursor\/plugins|\.cursor-plugin/ },
  { key: ".cursor/rules/", re: /\.cursor\/rules|always-applied rule/ },
  { key: "agent-transcripts", re: /agent-transcripts|\.cursor\/projects/ },
  {
    key: "Cursor-only features",
    re: /Bugbot|Cursor [Aa]utomation|cursor\.(sh|com)\/automations|[Cc]loud [Aa]gent|built-in PR tool/,
  },
];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === ".DS_Store" || name === "node_modules") return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function classifySkills(skillsDir) {
  const skills = readdirSync(skillsDir).filter((name) =>
    existsSync(join(skillsDir, name, "SKILL.md")),
  );
  const map = new Map();
  for (const skill of skills) {
    const dir = join(skillsDir, skill);
    const others = skills.filter((n) => n !== skill).join("|");
    const route = new RegExp(
      `the \\*\\*(?<bold>${others})\\*\\* skill|\`/(?<command>${others})\``,
      "g",
    );
    const linksToSkill = (line, name) => line.includes(`(../${name}/`);
    const namesBareSkill = (line) =>
      [...line.matchAll(route)].some(
        ({ groups }) => !linksToSkill(line, groups.bold ?? groups.command),
      );
    let needsAdapter = false;
    for (const p of walk(dir).filter((f) => f.endsWith(".md"))) {
      const text = readFileSync(p, "utf8");
      if (TERMS.some((t) => t.re.test(text)) || text.split("\n").some(namesBareSkill)) {
        needsAdapter = true;
        break;
      }
    }
    const text = readFileSync(join(dir, "SKILL.md"), "utf8");
    map.set(skill, needsAdapter && /^# /m.test(text));
  }
  return map;
}

function injectLine(skillFile, line, marker) {
  const text = readFileSync(skillFile, "utf8");
  if (text.includes(marker)) return false;
  const next = text.replace(/^(# .*)\n+/m, `$1\n\n${line}\n\n`);
  writeFileSync(skillFile, next, "utf8");
  return true;
}

function compareSemver(a, b) {
  const pa = String(a || "0.0.0").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || "0.0.0").split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function resolveVersion(upstreamVersion, currentManifestPath) {
  if (!existsSync(currentManifestPath)) return upstreamVersion;
  const current = JSON.parse(readFileSync(currentManifestPath, "utf8")).version;
  return compareSemver(upstreamVersion, current) >= 0 ? upstreamVersion : current;
}

function updateManifestVersion(filePath, version) {
  if (!existsSync(filePath)) return;
  const json = JSON.parse(readFileSync(filePath, "utf8"));
  if ("version" in json) json.version = version;
  if (json.metadata && "version" in json.metadata) json.metadata.version = version;
  if (Array.isArray(json.plugins)) {
    for (const plugin of json.plugins) {
      if (plugin.name === "pstack" && "version" in plugin) plugin.version = version;
    }
  }
  writeFileSync(filePath, JSON.stringify(json, null, 2) + "\n", "utf8");
}

function resolveUpstreamPstack() {
  const fromArg = process.argv.find((a) => a.startsWith("--from="))?.slice("--from=".length);
  if (fromArg) return { dir: fromArg, cleanup: false };
  const tmp = join("/tmp", `agent-kit-sync-${Date.now()}`);
  execFileSync(
    "git",
    [
      "clone",
      "--depth",
      "1",
      "--filter=blob:none",
      "--sparse",
      "https://github.com/cursor/plugins.git",
      tmp,
    ],
    { stdio: "inherit" },
  );
  execFileSync("git", ["-C", tmp, "sparse-checkout", "set", "pstack"], { stdio: "inherit" });
  return { dir: join(tmp, "pstack"), cleanup: tmp };
}

const { dir: upstream, cleanup } = resolveUpstreamPstack();
try {
  const upstreamManifest = JSON.parse(readFileSync(join(upstream, "plugin.json"), "utf8"));
  const version = resolveVersion(upstreamManifest.version, join(ROOT, "plugin.json"));

  // 1. Refresh shared root skills, docs/guide, assets, LICENSE, and Cursor agents.
  // Preserve local model-agnostic docs/harness/{antigravity,claude-code,codex,generic}.md.
  rmSync(join(ROOT, "skills"), { recursive: true, force: true });
  cpSync(join(upstream, "skills"), join(ROOT, "skills"), { recursive: true });

  rmSync(join(ROOT, "docs", "guide"), { recursive: true, force: true });
  cpSync(join(upstream, "docs", "guide"), join(ROOT, "docs", "guide"), { recursive: true });
  if (!existsSync(join(ROOT, "docs", "harness", "claude-code.md"))) {
    cpSync(
      join(upstream, "docs", "harness", "claude-code.md"),
      join(ROOT, "docs", "harness", "claude-code.md"),
    );
  }
  cpSync(join(upstream, "assets", "logo.png"), join(ROOT, "assets", "logo.png"));
  cpSync(join(upstream, "LICENSE"), join(ROOT, "LICENSE"));

  rmSync(join(ROOT, "agents-cursor"), { recursive: true, force: true });
  cpSync(join(upstream, "agents"), join(ROOT, "agents-cursor"), { recursive: true });
  for (const agentFile of walk(join(ROOT, "agents-cursor")).filter((f) => f.endsWith(".md"))) {
    const raw = readFileSync(agentFile, "utf8");
    const stripped = raw.replace(/^model:.*\r?\n/m, "");
    if (stripped !== raw) writeFileSync(agentFile, stripped, "utf8");
  }

  // 2. Build Claude Code plugin subtree under harness/claude-code/ before injecting universal root pointers.
  const ccRoot = join(ROOT, "harness", "claude-code");
  rmSync(join(ccRoot, "skills"), { recursive: true, force: true });
  rmSync(join(ccRoot, "docs"), { recursive: true, force: true });
  cpSync(join(upstream, "skills"), join(ccRoot, "skills"), { recursive: true });
  cpSync(join(upstream, "docs", "guide"), join(ccRoot, "docs", "guide"), { recursive: true });
  mkdirSync(join(ccRoot, "docs", "harness"), { recursive: true });
  cpSync(
    join(ROOT, "docs", "harness", "claude-code.md"),
    join(ccRoot, "docs", "harness", "claude-code.md"),
  );
  cpSync(join(upstream, "README.md"), join(ccRoot, "README.md"));
  cpSync(join(upstream, "LICENSE"), join(ccRoot, "LICENSE"));

  const classes = classifySkills(join(upstream, "skills"));
  const rootLine =
    "When running outside Cursor, read the matching adapter in [docs/harness/](../../docs/harness/) (`antigravity.md`, `claude-code.md`, `codex.md`, or `generic.md` for other/remote harnesses) once per session before you follow this skill.";
  const ccLine =
    "In Claude Code, read [the Claude Code adapter](../../docs/harness/claude-code.md) once per session before you follow this skill. It maps the Cursor names in pstack skills to Claude Code.";

  let rootWrapped = 0;
  let ccWrapped = 0;
  for (const [skill, wrap] of classes) {
    if (!wrap) continue;
    if (injectLine(join(ROOT, "skills", skill, "SKILL.md"), rootLine, "../../docs/harness/")) {
      rootWrapped++;
    }
    if (
      injectLine(
        join(ccRoot, "skills", skill, "SKILL.md"),
        ccLine,
        "../../docs/harness/claude-code.md",
      )
    ) {
      ccWrapped++;
    }
  }

  // 2b. Overlay custom-skills/ into both root skills/ and harness/claude-code/skills/ so native plugin marketplace installs include them too.
  const customRoot = join(ROOT, "custom-skills");
  if (existsSync(customRoot)) {
    for (const name of readdirSync(customRoot)) {
      const src = join(customRoot, name);
      if (!existsSync(join(src, "SKILL.md"))) continue;
      cpSync(src, join(ROOT, "skills", name), { recursive: true });
      cpSync(src, join(ccRoot, "skills", name), { recursive: true });
    }
  }

  // 3. Keep versions synchronized across all manifests.
  for (const manifest of [
    join(ROOT, "plugin.json"),
    join(ROOT, ".cursor-plugin", "plugin.json"),
    join(ROOT, ".codex-plugin", "plugin.json"),
    join(ROOT, ".agents", "plugins", "marketplace.json"),
    join(ROOT, ".claude-plugin", "marketplace.json"),
    join(ccRoot, ".claude-plugin", "plugin.json"),
  ]) {
    updateManifestVersion(manifest, version);
  }

  // Ensure scripts remain executable.
  if (existsSync(join(ROOT, "install.sh"))) chmodSync(join(ROOT, "install.sh"), 0o755);
  chmodSync(join(ROOT, "scripts", "sync-upstream.mjs"), 0o755);

  console.log(
    `Synced pstack v${version}: ${classes.size} skills (${rootWrapped} root universal adapters, ${ccWrapped} Claude Code adapters).`,
  );
} finally {
  if (cleanup) rmSync(cleanup, { recursive: true, force: true });
}
