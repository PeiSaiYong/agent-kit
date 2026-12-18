#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI_PATH = fileURLToPath(import.meta.url);
const DEFAULT_KIT_DIR = path.resolve(path.dirname(CLI_PATH), "..");
const CLI_DESCRIPTION =
  "Install, audit, update, and remove shared agent skills from any GitHub or skill URL across all local and remote harnesses.";
const MAX_BUNDLED_SKILL_BYTES = 4 * 1024 * 1024; // >4 MB routes to external-skills.json
const MAX_LIGHTWEIGHT_BUNDLED_BYTES = 25 * 1024 * 1024; // lightweight code-only bundle cap (assets excluded)
const TRUNCATE_LIMIT = 1000;
const COMMIT_STAMP_FILE = ".agent-kit-commit";
const TASTE_CLOUD_PLUGIN_ID = "plugins_6b214e1c70b481918f2a3ee1283ed096";
const MY_SKILLS_CLOUD_PLUGIN_ID = "plugins_6b214e985ba48191a5824b117aa1cebc";
const TASTE_CORE_26_ASSET_SUBPATHS = [
  "paper",
  "fan",
  "fonts/figtree",
  "fonts/familjen-grotesk",
  "fonts/instrument-sans",
  "fonts/public-sans",
  "lettering",
  "poster/anybody",
];
export const TASTE_CORE_26_REQUIRED_FILES = [
  "fan/fan.js",
  "paper/paper.css",
  "paper/paper.js",
  "fonts/familjen-grotesk/OFL.txt",
  "fonts/familjen-grotesk/font.css",
  "fonts/familjen-grotesk/latin.woff2",
  "fonts/figtree/OFL.txt",
  "fonts/figtree/font.css",
  "fonts/figtree/latin.woff2",
  "fonts/instrument-sans/OFL.txt",
  "fonts/instrument-sans/font.css",
  "fonts/instrument-sans/latin.woff2",
  "fonts/public-sans/OFL.txt",
  "fonts/public-sans/font.css",
  "fonts/public-sans/latin.woff2",
  "lettering/anton/OFL.txt",
  "lettering/anton/latin.woff2",
  "lettering/bricolage-grotesque/OFL.txt",
  "lettering/bricolage-grotesque/latin.woff2",
  "lettering/jost/OFL.txt",
  "lettering/jost/latin.woff2",
  "lettering/newsreader/OFL.txt",
  "lettering/newsreader/latin.woff2",
  "lettering/tenor-sans/OFL.txt",
  "lettering/tenor-sans/latin.woff2",
  "poster/anybody/OFL.txt",
  "poster/anybody/latin.woff2",
];

const RESERVED_SKILL_NAMES = new Set(["synced"]);
const ROOT_LEGAL_FILES = [
  "LICENSE",
  "LICENSE.md",
  "LICENSE.txt",
  "LICENSE-MIT",
  "LICENSE-APACHE",
  "NOTICE",
  "NOTICE.md",
  "NOTICE.txt",
  "COPYING",
];

const ALWAYS_ALLOWED_FLAGS = ["--help", "--json", "--kit-dir", "--home-dir"];
const GLOBAL_VALUE_FLAGS = new Set(["--kit-dir", "--home-dir"]);
const VALUE_TAKING_FLAGS = new Set([
  "--kit-dir",
  "--home-dir",
  "--kind",
  "--limit",
  "--fields",
  "--skill",
  "--skills",
  "--name",
]);

const REPO_MANAGED_MANIFEST = ".agent-kit-managed.json";

const SUBCOMMAND_SPECS = {
  list: {
    summary: "List shared custom, external, or pstack skills in agent-kit",
    flags: ["--kind", "--limit", "--fields"],
    usage: "ak-skill list [--kind active|custom|external|pstack|all] [--limit <n>] [--fields name,kind,source,status]",
    examples: [
      "ak-skill list",
      "ak-skill list --kind all --limit 150",
      "ak-skill list --fields name,kind,source,commit,updatedAt",
    ],
  },
  view: {
    summary: "Inspect one installed skill's metadata, harness links, and SKILL.md",
    flags: ["--full"],
    usage: "ak-skill view <name> [--full]",
    examples: ["ak-skill view opencutaway", "ak-skill view taste-skill --full"],
  },
  add: {
    summary: "Install a skill from any GitHub, raw SKILL.md, or skills.sh URL into agent-kit and all harnesses",
    flags: ["--skill", "--name", "--push", "--no-push", "--external", "--sync-repos"],
    usage: "ak-skill add <url-or-owner/repo> [--skill <name>] [--name <install-name>] [--push] [--sync-repos]",
    examples: [
      "ak-skill add https://github.com/owner/repo --push",
      "ak-skill add https://github.com/owner/repo/tree/main/skills/my-skill --push --sync-repos",
      "ak-skill add https://skills.sh/owner/repo/my-skill --push",
    ],
  },
  check: {
    summary: "Check tracked custom, external, and raw-md skills against upstream HEAD commits",
    flags: ["--skill"],
    usage: "ak-skill check [--skill <name>]",
    examples: ["ak-skill check", "ak-skill check --skill langfuse"],
  },
  update: {
    summary: "Pull newer upstream versions for one or all tracked skills and sync mirrors/harnesses",
    flags: ["--all", "--force", "--push", "--no-push", "--sync-repos", "--sync-cloud"],
    usage: "ak-skill update [<name-or-url> | --all] [--force] [--push] [--sync-repos] [--sync-cloud]",
    examples: [
      "ak-skill update taste-skill --push --sync-cloud",
      "ak-skill update --all --push --sync-repos",
      "ak-skill update langfuse --push",
    ],
  },
  "sync-cloud": {
    summary: "Package and publish Personal Plugins (Taste Skill and/or My Skills) to OpenAI Codex Cloud",
    flags: ["--all", "--dry-run"],
    usage: "ak-skill sync-cloud [taste-skill | my-skills | --all] [--dry-run]",
    examples: [
      "ak-skill sync-cloud taste-skill",
      "ak-skill sync-cloud --all",
      "ak-skill sync-cloud taste-skill --dry-run",
    ],
  },
  remove: {
    summary: "Delete one or more skills from agent-kit and all 5 local harness directories",
    flags: ["--push", "--no-push", "--sync-repos"],
    usage: "ak-skill remove <name>... [--push] [--sync-repos]",
    examples: ["ak-skill remove old-skill --push --sync-repos", "ak-skill remove skill-a skill-b --no-push"],
  },
  "sync-repos": {
    summary: "Unify .agents/skills, .claude/skills, and legacy .agent/skills across Git repos and sync shared skills safely",
    flags: ["--skills", "--dry-run", "--no-sanitize-em-dash"],
    usage: "ak-skill sync-repos [<repo-path>...] [--skills <csv>] [--dry-run]",
    examples: [
      "ak-skill sync-repos ~/SgUni ~/aerostage",
      "ak-skill sync-repos ~/opencutaway --skills taste-skill --dry-run",
      "ak-skill sync-repos",
    ],
  },
  "skill-doc": {
    summary: "Generate or validate custom-skills/manage-skills/SKILL.md from this CLI",
    flags: ["--write", "--check"],
    usage: "ak-skill skill-doc [--write | --check]",
    examples: ["ak-skill skill-doc --write", "ak-skill skill-doc --check"],
  },
};

const RENAMED_FLAG_HINTS = {
  "--delete": "use `ak-skill remove <name>` instead of --delete",
  "--rm": "use `ak-skill remove <name>` instead of --rm",
  "--url": "pass the URL as a positional argument: `ak-skill add <url>`",
  "--repo": "pass the repository URL or owner/repo as a positional argument: `ak-skill add <repo>`",
  "--type": "--type is not supported; use --kind instead",
};

const SECRET_PATTERNS = [
  { label: "OpenAI/Anthropic key", re: /\bsk-(?:proj-|ant-)[A-Za-z0-9_-]{20,}\b/ },
  { label: "GitHub PAT", re: /\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/ },
  { label: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "Private key PEM", re: /-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----/ },
  { label: "Slack token", re: /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/ },
];

// --- Minimal Spec-Compliant TOON v4.1 Encoder ---

const UNQUOTED_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const NUMERIC_LIKE_RE = /^[+-]?[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?$/i;

function escapeToonString(str) {
  let out = '"';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = str.charCodeAt(i);
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  out += '"';
  return out;
}

function encodeToonKey(key) {
  const s = String(key);
  return UNQUOTED_KEY_RE.test(s) ? s : escapeToonString(s);
}

function needsToonQuotes(str) {
  if (str.length === 0) return true;
  if (str[0] === " " || str[0] === "\t" || str[str.length - 1] === " " || str[str.length - 1] === "\t") {
    return true;
  }
  if (str === "true" || str === "false" || str === "null") return true;
  if (NUMERIC_LIKE_RE.test(str)) return true;
  if (str[0] === "-" || str[0] === "#") return true;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = str.charCodeAt(i);
    if (
      code < 0x20 ||
      ch === ":" ||
      ch === '"' ||
      ch === "\\" ||
      ch === "," ||
      ch === "[" ||
      ch === "]" ||
      ch === "{" ||
      ch === "}"
    ) {
      return true;
    }
  }
  return false;
}

function isPrimitive(v) {
  return v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean";
}

function encodeToonPrimitive(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "null";
    if (Object.is(v, -0)) return "0";
    return String(v);
  }
  const s = String(v);
  return needsToonQuotes(s) ? escapeToonString(s) : s;
}

function isUniformPrimitiveObjectArray(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return false;
  let keys = null;
  for (const item of arr) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const itemKeys = Object.keys(item);
    if (itemKeys.length === 0) return false;
    if (keys === null) {
      keys = itemKeys;
    } else if (itemKeys.length !== keys.length || !keys.every((k) => Object.hasOwn(item, k))) {
      return false;
    }
    for (const k of keys) {
      if (!isPrimitive(item[k])) return false;
    }
  }
  return true;
}

export function encodeToon(value) {
  const lines = [];

  function writeObject(obj, depth) {
    const pad = "  ".repeat(depth);
    for (const [rawKey, val] of Object.entries(obj)) {
      if (val === undefined) continue;
      const k = encodeToonKey(rawKey);
      if (isPrimitive(val)) {
        lines.push(`${pad}${k}: ${encodeToonPrimitive(val)}`);
      } else if (Array.isArray(val)) {
        if (val.length === 0) {
          lines.push(`${pad}${k}: []`);
        } else if (val.every(isPrimitive)) {
          lines.push(`${pad}${k}[${val.length}]: ${val.map(encodeToonPrimitive).join(",")}`);
        } else if (isUniformPrimitiveObjectArray(val)) {
          const cols = Object.keys(val[0]);
          const headerCols = cols.map(encodeToonKey).join(",");
          lines.push(`${pad}${k}[${val.length}]{${headerCols}}:`);
          const rowPad = "  ".repeat(depth + 1);
          for (const row of val) {
            lines.push(`${rowPad}${cols.map((c) => encodeToonPrimitive(row[c])).join(",")}`);
          }
        } else {
          lines.push(`${pad}${k}[${val.length}]:`);
          const itemPad = "  ".repeat(depth + 1);
          for (const item of val) {
            if (isPrimitive(item)) {
              lines.push(`${itemPad}- ${encodeToonPrimitive(item)}`);
            } else {
              lines.push(`${itemPad}- ${encodeToonPrimitive(JSON.stringify(item))}`);
            }
          }
        }
      } else if (typeof val === "object") {
        const subKeys = Object.keys(val).filter((sk) => val[sk] !== undefined);
        lines.push(`${pad}${k}:`);
        if (subKeys.length > 0) {
          writeObject(val, depth + 1);
        }
      }
    }
  }

  if (value && typeof value === "object" && !Array.isArray(value)) {
    writeObject(value, 0);
  } else if (isPrimitive(value)) {
    lines.push(encodeToonPrimitive(value));
  }
  return lines.join("\n");
}

// --- Helpers & Flag Parsing ---

function collapseHome(absPath, homeDir) {
  return absPath.startsWith(homeDir) ? `~${absPath.slice(homeDir.length)}` : absPath;
}

function sha256Hex(content) {
  return createHash("sha256").update(content).digest("hex");
}

function writeOutput(payload, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${encodeToon(payload)}\n`);
  }
}

function emitError(message, helpText, exitCode = 1, asJson = false) {
  const payload = helpText ? { error: message, help: helpText } : { error: message };
  writeOutput(payload, asJson);
  process.exit(exitCode);
}

function detectEarlyJsonFlag(rawArgs) {
  for (const a of rawArgs) {
    if (a === "--") break;
    if (a === "--json" || a === "--json=true") return true;
  }
  return false;
}

function extractSubcommand(argv) {
  const asJson = detectEarlyJsonFlag(argv);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") break;
    if (!arg.startsWith("-") || arg === "-") {
      if (!Object.hasOwn(SUBCOMMAND_SPECS, arg)) {
        emitError(
          `unknown command "${arg}"`,
          `valid commands: ${Object.keys(SUBCOMMAND_SPECS).join(", ")}`,
          2,
          asJson
        );
      }
      return {
        subcommand: arg,
        remainingArgs: [...argv.slice(0, i), ...argv.slice(i + 1)],
      };
    }
    const eqIdx = arg.indexOf("=");
    const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
    if (eqIdx === -1 && GLOBAL_VALUE_FLAGS.has(flagName)) {
      i++; // skip value of leading global flag
    }
  }
  return { subcommand: null, remainingArgs: argv };
}

function parseFlags(subcommand, rawArgs) {
  const asJson = detectEarlyJsonFlag(rawArgs);
  const spec = subcommand ? SUBCOMMAND_SPECS[subcommand] : null;
  const allowed = new Set([
    ...ALWAYS_ALLOWED_FLAGS,
    ...(spec ? spec.flags : SUBCOMMAND_SPECS.list.flags),
  ]);
  const validList = [...allowed].sort().join(", ");

  const flags = {};
  const positionals = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === "--") {
      positionals.push(...rawArgs.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      positionals.push(arg);
      continue;
    }
    if (arg === "-h") {
      flags.help = true;
      continue;
    }
    const eqIdx = arg.indexOf("=");
    const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);

    if (Object.hasOwn(RENAMED_FLAG_HINTS, flagName)) {
      emitError(`unsupported flag ${flagName}`, RENAMED_FLAG_HINTS[flagName], 2, asJson);
    }
    if (!allowed.has(flagName)) {
      const ctx = subcommand ? ` for \`${subcommand}\`` : "";
      const usage = spec ? `${spec.usage} (valid flags: ${validList})` : `valid flags: ${validList}`;
      emitError(`unknown flag ${flagName}${ctx}`, usage, 2, asJson);
    }

    const key = flagName.slice(2);
    if (VALUE_TAKING_FLAGS.has(flagName)) {
      let val;
      if (eqIdx !== -1) {
        val = arg.slice(eqIdx + 1);
      } else {
        const next = rawArgs[i + 1];
        if (next === undefined || (next.startsWith("-") && next !== "-")) {
          emitError(
            `flag ${flagName} requires a value`,
            spec ? spec.usage : `pass ${flagName} <value>`,
            2,
            asJson
          );
        }
        val = next;
        i++;
      }
      if (!val) {
        emitError(
          `flag ${flagName} requires a non-empty value`,
          spec ? spec.usage : `pass ${flagName} <value>`,
          2,
          asJson
        );
      }
      flags[key] = val;
    } else {
      if (eqIdx !== -1) {
        const rawBool = arg.slice(eqIdx + 1).toLowerCase();
        if (rawBool !== "true" && rawBool !== "false") {
          emitError(`boolean flag ${flagName} accepts only true or false`, spec?.usage ?? "", 2, asJson);
        }
        flags[key] = rawBool === "true";
      } else {
        flags[key] = true;
      }
    }
  }

  return { flags, positionals };
}

function validateSkillName(name, asJson) {
  if (!name || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name) || name === "." || name === "..") {
    emitError(
      `invalid skill name "${name}"`,
      "skill names must contain only letters, digits, dots, underscores, or hyphens (1-64 chars)",
      2,
      asJson
    );
  }
  if (RESERVED_SKILL_NAMES.has(name.toLowerCase())) {
    emitError(
      `refusing to modify reserved skill name "${name}"`,
      `"${name}" is reserved by Anthropic Claude synced skills; pass --name <other-name>`,
      1,
      asJson
    );
  }
}

// --- Repository State Loaders ---

function readJsonIfExists(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function writeJsonPretty(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function getLockPaths(kitDir) {
  return {
    customLockPath: path.join(kitDir, "custom-skills-lock.json"),
    externalPath: path.join(kitDir, "external-skills.json"),
    pluginJsonPath: path.join(kitDir, "plugin.json"),
  };
}

function getManifestRelPaths() {
  return [
    "plugin.json",
    path.join(".cursor-plugin", "plugin.json"),
    path.join(".codex-plugin", "plugin.json"),
    path.join(".agents", "plugins", "marketplace.json"),
    path.join(".claude-plugin", "marketplace.json"),
    path.join("harness", "claude-code", ".claude-plugin", "plugin.json"),
  ];
}

function getPstackCoreNames(kitDir) {
  const skillsDir = path.join(kitDir, "skills");
  const customDir = path.join(kitDir, "custom-skills");
  if (!existsSync(skillsDir)) return new Set();
  const customNames = existsSync(customDir)
    ? new Set(readdirSync(customDir).filter((n) => existsSync(path.join(customDir, n, "SKILL.md"))))
    : new Set();
  return new Set(
    readdirSync(skillsDir).filter(
      (n) => !customNames.has(n) && existsSync(path.join(skillsDir, n, "SKILL.md"))
    )
  );
}

function getHarnessDirs(homeDir) {
  return [
    path.join(homeDir, ".agents", "skills"),
    path.join(homeDir, ".gemini", "config", "skills"),
    path.join(homeDir, ".claude", "skills"),
    path.join(homeDir, ".codex", "skills"),
    path.join(homeDir, ".cursor", "skills"),
  ];
}

function shortRepoLabel(repoUrl) {
  if (!repoUrl) return "local";
  const m = String(repoUrl).match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
  return m ? m[1] : String(repoUrl);
}

function collectInventory(kitDir, homeDir) {
  const { customLockPath, externalPath } = getLockPaths(kitDir);
  const customLock = readJsonIfExists(customLockPath, { version: 1, skills: {} });
  const externalReg = readJsonIfExists(externalPath, { version: 1, skills: {} });

  const customDir = path.join(kitDir, "custom-skills");
  const skillsDir = path.join(kitDir, "skills");
  const customNames = existsSync(customDir)
    ? readdirSync(customDir)
        .filter((n) => existsSync(path.join(customDir, n, "SKILL.md")))
        .sort()
    : [];

  const rows = [];
  for (const name of customNames) {
    const lock = customLock.skills?.[name];
    rows.push({
      name,
      kind: "custom",
      source: lock?.repoUrl ? shortRepoLabel(lock.repoUrl) : "agent-kit/custom-skills",
      status: lock?.repoUrl ? "tracked" : "bundled",
      commit: lock?.commit ? lock.commit.slice(0, 7) : "-",
      updatedAt: lock?.updatedAt ? lock.updatedAt.slice(0, 10) : "-",
    });
  }

  for (const [name, meta] of Object.entries(externalReg.skills ?? {})) {
    const installed = existsSync(path.join(homeDir, ".agents", "skills", name, "SKILL.md"));
    rows.push({
      name,
      kind: "external",
      source: shortRepoLabel(meta.repoUrl),
      status: installed ? "installed" : "registered",
      commit: meta.commit ? meta.commit.slice(0, 7) : "-",
      updatedAt: meta.updatedAt ? meta.updatedAt.slice(0, 10) : "-",
    });
    for (const comp of meta.companions ?? []) {
      const compInstalled = existsSync(path.join(homeDir, ".agents", "skills", comp, "SKILL.md"));
      rows.push({
        name: comp,
        kind: "external",
        source: shortRepoLabel(meta.repoUrl),
        status: compInstalled ? "installed" : "registered",
        commit: meta.commit ? meta.commit.slice(0, 7) : "-",
        updatedAt: meta.updatedAt ? meta.updatedAt.slice(0, 10) : "-",
      });
    }
  }

  const customSet = new Set(customNames);
  if (existsSync(skillsDir)) {
    const pstackNames = readdirSync(skillsDir)
      .filter((n) => !customSet.has(n) && existsSync(path.join(skillsDir, n, "SKILL.md")))
      .sort();
    for (const name of pstackNames) {
      rows.push({
        name,
        kind: "pstack",
        source: "cursor/plugins",
        status: "bundled",
        commit: "-",
        updatedAt: "-",
      });
    }
  }

  return rows;
}

// --- Tree Hashing, Mirroring, Manifest Bumping & Harness Linking ---

function computeTreeDigest(dirPath, { includeSymlinks = false, includeGit = false } = {}) {
  if (!existsSync(dirPath)) return "";
  const hash = createHash("sha256");
  function walk(cur, relPrefix) {
    const entries = readdirSync(cur).sort();
    for (const entry of entries) {
      if ((!includeGit && entry === ".git") || entry === ".DS_Store" || entry === COMMIT_STAMP_FILE) continue;
      const full = path.join(cur, entry);
      const rel = relPrefix ? `${relPrefix}/${entry}` : entry;
      const lst = lstatSync(full);
      if (lst.isSymbolicLink()) {
        if (includeSymlinks) {
          hash.update(`L:${rel}:${readlinkSync(full)}\n`);
        }
      } else if (lst.isDirectory()) {
        hash.update(`D:${rel}\n`);
        walk(full, rel);
      } else if (lst.isFile()) {
        hash.update(`F:${rel}:${lst.mode & 0o111 ? "x" : "-"}:`);
        hash.update(readFileSync(full));
        hash.update("\n");
      }
    }
  }
  walk(dirPath, "");
  return hash.digest("hex");
}

function readExternalCommitStamp(skillDir) {
  const stampFile = path.join(skillDir, COMMIT_STAMP_FILE);
  if (!existsSync(stampFile)) return "";
  return readFileSync(stampFile, "utf8").trim();
}

function writeExternalCommitStamp(skillDir, commit) {
  if (!commit || !existsSync(skillDir)) return;
  writeFileSync(path.join(skillDir, COMMIT_STAMP_FILE), `${commit}\n`, "utf8");
}

function bumpPatchSemver(version) {
  const parts = String(version || "0.15.52")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

function bumpAllManifests(kitDir) {
  const rootPluginPath = path.join(kitDir, "plugin.json");
  const rootJson = readJsonIfExists(rootPluginPath, { version: "0.15.52" });
  const nextVersion = bumpPatchSemver(rootJson.version);

  for (const rel of getManifestRelPaths()) {
    const filePath = path.join(kitDir, rel);
    if (!existsSync(filePath)) continue;
    const json = JSON.parse(readFileSync(filePath, "utf8"));
    if ("version" in json) json.version = nextVersion;
    if (json.metadata && "version" in json.metadata) json.metadata.version = nextVersion;
    if (Array.isArray(json.plugins)) {
      for (const p of json.plugins) {
        if (p.name === "pstack" && "version" in p) p.version = nextVersion;
      }
    }
    writeJsonPretty(filePath, json);
  }
  return nextVersion;
}

function isIgnoredSkillArtifact(entry) {
  return (
    entry === ".git" ||
    entry === ".DS_Store" ||
    entry === ".taste-skill" ||
    entry === "node_modules" ||
    entry === "__pycache__" ||
    entry.endsWith(".pyc") ||
    entry.endsWith(".pyo") ||
    entry.endsWith(".rea.backup")
  );
}

function copyCustomSkillClean(srcDir, dstDir, options = {}) {
  const { sanitizeEmDash = false } = options;
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    if (isIgnoredSkillArtifact(entry) || entry === COMMIT_STAMP_FILE) {
      continue;
    }
    const srcPath = path.join(srcDir, entry);
    const dstPath = path.join(dstDir, entry);
    const lst = lstatSync(srcPath);
    // Never copy local hydration symlinks (e.g. taste-skill/assets -> ~/.agents/skills/design-taste-frontend/assets)
    if (lst.isSymbolicLink()) continue;
    if (lst.isDirectory()) {
      copyCustomSkillClean(srcPath, dstPath, options);
    } else if (lst.isFile()) {
      const ext = path.extname(entry).toLowerCase();
      if (sanitizeEmDash && (ext === ".md" || ext === ".txt")) {
        const raw = readFileSync(srcPath, "utf8");
        const clean = raw.replace(/ \u2014 /g, " - ").replace(/\u2014/g, "-");
        writeFileSync(dstPath, clean, "utf8");
      } else {
        cpSync(srcPath, dstPath);
      }
      chmodSync(dstPath, lst.mode & 0o777);
    }
  }
}

function mirrorCustomSkill(kitDir, name) {
  const src = path.join(kitDir, "custom-skills", name);
  if (!existsSync(path.join(src, "SKILL.md"))) return;
  for (const dstRoot of [
    path.join(kitDir, "skills"),
    path.join(kitDir, "harness", "claude-code", "skills"),
  ]) {
    const dst = path.join(dstRoot, name);
    rmSync(dst, { recursive: true, force: true });
    mkdirSync(dstRoot, { recursive: true });
    copyCustomSkillClean(src, dst, { sanitizeEmDash: false });
  }
}

function dirSizeBytes(dirPath) {
  let total = 0;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (isIgnoredSkillArtifact(entry.name)) continue;
    const full = path.join(dirPath, entry.name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) total += dirSizeBytes(full);
    else total += st.size;
  }
  return total;
}

function copySafeSkillTree(srcDir, dstDir, allowedRootReal, asJson, excludeEntries = null) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    if (isIgnoredSkillArtifact(entry) || (excludeEntries && excludeEntries.has(entry))) {
      continue;
    }
    const srcPath = path.join(srcDir, entry);
    const dstPath = path.join(dstDir, entry);
    const lst = lstatSync(srcPath);
    if (lst.isSymbolicLink()) {
      let targetReal;
      try {
        targetReal = realpathSync(srcPath);
      } catch {
        emitError(
          `skill contains broken symlink: ${entry}`,
          "remove broken symlinks in the source skill repository before adding",
          1,
          asJson
        );
      }
      if (targetReal !== allowedRootReal && !targetReal.startsWith(`${allowedRootReal}${path.sep}`)) {
        emitError(
          `skill symlink "${entry}" points outside repository boundary`,
          "refusing to copy external host symlinks into public agent-kit",
          1,
          asJson
        );
      }
      const targetStat = statSync(targetReal);
      if (targetStat.isDirectory()) {
        copySafeSkillTree(targetReal, dstPath, allowedRootReal, asJson, null);
      } else {
        cpSync(targetReal, dstPath);
        chmodSync(dstPath, targetStat.mode);
      }
    } else if (lst.isDirectory()) {
      copySafeSkillTree(srcPath, dstPath, allowedRootReal, asJson, null);
    } else if (lst.isFile()) {
      cpSync(srcPath, dstPath);
      chmodSync(dstPath, lst.mode);
    }
  }
}

function scanDirectoryForSecrets(dirPath, asJson) {
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      scanDirectoryForSecrets(full, asJson);
    } else if (entry.isFile()) {
      const st = statSync(full);
      if (st.size > 2 * 1024 * 1024) continue;
      const buf = readFileSync(full);
      if (buf.includes(0)) continue;
      const text = buf.toString("utf8");
      for (const pat of SECRET_PATTERNS) {
        if (pat.re.test(text)) {
          emitError(
            `secret scan blocked ${entry.name} (matched ${pat.label})`,
            "remove credentials before syncing into public PeiSaiYong/agent-kit",
            1,
            asJson
          );
        }
      }
    }
  }
}

function isPstackCoreSkill(pstackCore, name) {
  const lower = String(name || "").toLowerCase();
  for (const core of pstackCore) {
    if (core.toLowerCase() === lower) return true;
  }
  return false;
}

function getManagedLinkTargets(name, kitDir, homeDir) {
  let kitReal = kitDir;
  try {
    kitReal = realpathSync(kitDir);
  } catch {}
  let homeReal = homeDir;
  try {
    homeReal = realpathSync(homeDir);
  } catch {}
  const set = new Set([
    path.join(homeDir, ".agents", "skills", name),
    path.join(homeReal, ".agents", "skills", name),
    path.join(kitDir, "skills", name),
    path.join(kitReal, "skills", name),
    path.join(kitDir, "custom-skills", name),
    path.join(kitReal, "custom-skills", name),
    path.join(kitDir, "harness", "claude-code", "skills", name),
    path.join(kitReal, "harness", "claude-code", "skills", name),
  ]);
  const agentsSkillsRoot = path.join(homeDir, ".agents", "skills");
  if (existsSync(agentsSkillsRoot)) {
    try {
      set.add(path.join(realpathSync(agentsSkillsRoot), name));
    } catch {}
  }
  return set;
}

function assertAgentsRootOutsideKit(kitDir, homeDir, asJson) {
  let probe = path.join(homeDir, ".agents", "skills");
  while (probe && !existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return;
    probe = parent;
  }
  let kitReal = kitDir;
  let probeReal = probe;
  try {
    kitReal = realpathSync(kitDir);
    probeReal = realpathSync(probe);
  } catch {
    return;
  }
  if (probeReal === kitReal || probeReal.startsWith(`${kitReal}${path.sep}`)) {
    emitError(
      `~/.agents/skills resolves inside agent-kit plugin root (${probeReal})`,
      "remove the symlinked ~/.agents or ~/.agents/skills directory so skills materialize outside .codex-plugin",
      1,
      asJson
    );
  }
}

function assertHarnessDestinationsSafe(name, kitDir, homeDir, asJson) {
  if (RESERVED_SKILL_NAMES.has(name.toLowerCase())) return;
  assertAgentsRootOutsideKit(kitDir, homeDir, asJson);
  const managedTargets = getManagedLinkTargets(name, kitDir, homeDir);
  const existingCustomStrictDigest = computeTreeDigest(path.join(kitDir, "custom-skills", name), {
    includeSymlinks: true,
    includeGit: true,
  });
  const agentsExtDir = path.join(homeDir, ".agents", "skills", name);

  for (const harnessDir of getHarnessDirs(homeDir)) {
    const dst = path.join(harnessDir, name);
    let dstLstat = null;
    try {
      dstLstat = lstatSync(dst);
    } catch {}
    if (!dstLstat) continue;

    if (dstLstat.isSymbolicLink()) {
      const linkTarget = readlinkSync(dst).replace(/\/+$/, "");
      if (managedTargets.has(linkTarget)) continue;
      emitError(
        `refusing to overwrite custom symlink ${collapseHome(dst, homeDir)} -> ${linkTarget}`,
        "remove or repoint the custom symlink first, or install under --name <alias>",
        1,
        asJson
      );
    }

    if (dst === agentsExtDir && existsSync(path.join(dst, COMMIT_STAMP_FILE))) {
      continue;
    }

    if (
      dstLstat.isDirectory() &&
      existingCustomStrictDigest &&
      computeTreeDigest(dst, { includeSymlinks: true, includeGit: true }) === existingCustomStrictDigest
    ) {
      if (dst === agentsExtDir) {
        writeExternalCommitStamp(dst, `adopted:${existingCustomStrictDigest.slice(0, 16)}`);
      }
      continue;
    }

    emitError(
      `refusing to overwrite unmanaged local directory/file ${collapseHome(dst, homeDir)}`,
      "move or back up the existing local files first, or install under --name <alias>",
      1,
      asJson
    );
  }
}

function maybeHydrateTasteAssetsInDir(
  skillDir,
  homeDir,
  kitDir = DEFAULT_KIT_DIR,
  expectedExtCommitOverride = null
) {
  let homeReal = homeDir;
  try {
    homeReal = realpathSync(homeDir);
  } catch {}
  const dtfRoot = path.join(homeDir, ".agents", "skills", "design-taste-frontend");
  const dtfAssets = path.join(dtfRoot, "assets");
  const sentinels = [
    path.join("effects", "fx.js"),
    path.join("effects", "pick.js"),
    path.join("layout", "check.mjs"),
    "system.css",
    "starter.html",
  ];
  if (!sentinels.every((rel) => existsSync(path.join(dtfAssets, rel)))) return;
  const expectedExtCommit =
    expectedExtCommitOverride !== null
      ? expectedExtCommitOverride
      : readJsonIfExists(path.join(kitDir, "external-skills.json"), { skills: {} })?.skills?.[
          "design-taste-frontend"
        ]?.commit || "";
  const actualExtStamp = readExternalCommitStamp(dtfRoot);
  const dtfMatchesExpected = !expectedExtCommit
    ? true
    : Boolean(actualExtStamp && actualExtStamp.toLowerCase() === expectedExtCommit.toLowerCase());

  const targetAssets = path.join(skillDir, "assets");
  let lst = null;
  try {
    lst = lstatSync(targetAssets);
  } catch {}
  if (lst) {
    if (!lst.isSymbolicLink()) return;
    const prevTarget = readlinkSync(targetAssets).replace(/\/+$/, "");
    const cachePrefixA = `${path.join(homeDir, ".cache", "agent-kit")}${path.sep}`;
    const cachePrefixB = `${path.join(homeReal, ".cache", "agent-kit")}${path.sep}`;
    const isCacheTarget = prevTarget.startsWith(cachePrefixA) || prevTarget.startsWith(cachePrefixB);
    if (existsSync(targetAssets) && (!isCacheTarget || !dtfMatchesExpected)) return;
    const allowedReplace =
      prevTarget === dtfAssets ||
      prevTarget === path.join(homeReal, ".agents", "skills", "design-taste-frontend", "assets") ||
      isCacheTarget;
    if (!allowedReplace) return;
    unlinkSync(targetAssets);
  }
  symlinkSync(dtfAssets, targetAssets);
}

function linkSkillAcrossHarnesses(srcDir, name, kitDir, homeDir) {
  if (RESERVED_SKILL_NAMES.has(name.toLowerCase())) return;
  if (!existsSync(path.join(srcDir, "SKILL.md"))) return;
  const srcReal = realpathSync(srcDir);
  let kitReal = kitDir;
  try {
    kitReal = realpathSync(kitDir);
  } catch {}
  const managedTargets = getManagedLinkTargets(name, kitDir, homeDir);
  const existingCustomDigest = computeTreeDigest(path.join(kitDir, "custom-skills", name));

  const agentsSkillsRoot = path.join(homeDir, ".agents", "skills");
  const agentsDst = path.join(agentsSkillsRoot, name);
  const isKitSource = srcReal === kitReal || srcReal.startsWith(`${kitReal}${path.sep}`);
  let linkSourceReal = srcReal;

  // Materialize kit-backed custom skills as real directories in ~/.agents/skills/<name>
  // so OpenAI Codex never resolves realpath inside kitDir/.codex-plugin/plugin.json ("pstack:<name>").
  if (isKitSource) {
    mkdirSync(agentsSkillsRoot, { recursive: true });
    const agentsRootReal = realpathSync(agentsSkillsRoot);
    if (agentsRootReal === kitReal || agentsRootReal.startsWith(`${kitReal}${path.sep}`)) {
      return;
    }

    let agentsLstat = null;
    try {
      agentsLstat = lstatSync(agentsDst);
    } catch {}

    let canMaterialize = !agentsLstat;
    let preservedAssetsTarget = "";
    if (agentsLstat) {
      if (agentsLstat.isSymbolicLink()) {
        const linkTarget = readlinkSync(agentsDst).replace(/\/+$/, "");
        canMaterialize = managedTargets.has(linkTarget);
      } else if (agentsLstat.isDirectory()) {
        const srcStrictDigest = computeTreeDigest(srcDir, { includeSymlinks: true, includeGit: true });
        canMaterialize =
          existsSync(path.join(agentsDst, COMMIT_STAMP_FILE)) ||
          Boolean(
            srcStrictDigest &&
              computeTreeDigest(agentsDst, { includeSymlinks: true, includeGit: true }) === srcStrictDigest
          );
        try {
          const assetsPath = path.join(agentsDst, "assets");
          if (lstatSync(assetsPath).isSymbolicLink()) {
            preservedAssetsTarget = readlinkSync(assetsPath);
          }
        } catch {}
      }
    }

    if (!canMaterialize) {
      return;
    }

    const tmpDst = `${agentsDst}.tmp.${process.pid}.${Date.now()}`;
    rmSync(tmpDst, { recursive: true, force: true });
    try {
      copyCustomSkillClean(srcDir, tmpDst, { sanitizeEmDash: false });
      const digest = existingCustomDigest || computeTreeDigest(srcDir);
      writeExternalCommitStamp(tmpDst, `custom:${digest.slice(0, 16)}`);
      if (preservedAssetsTarget && !existsSync(path.join(tmpDst, "assets"))) {
        symlinkSync(preservedAssetsTarget, path.join(tmpDst, "assets"));
      } else if (name === "taste-skill") {
        maybeHydrateTasteAssetsInDir(tmpDst, homeDir, kitDir);
      }
      rmSync(agentsDst, { recursive: true, force: true });
      renameSync(tmpDst, agentsDst);
    } finally {
      rmSync(tmpDst, { recursive: true, force: true });
    }
    linkSourceReal = realpathSync(agentsDst);
  }

  const refreshedManagedTargets = getManagedLinkTargets(name, kitDir, homeDir);
  const existingCustomStrict = computeTreeDigest(path.join(kitDir, "custom-skills", name), {
    includeSymlinks: true,
    includeGit: true,
  });

  for (const harnessDir of getHarnessDirs(homeDir)) {
    mkdirSync(harnessDir, { recursive: true });
    const dst = path.join(harnessDir, name);
    if (dst === agentsDst && linkSourceReal !== srcReal) {
      continue;
    }
    let dstLstat = null;
    try {
      dstLstat = lstatSync(dst);
    } catch {}

    if (dstLstat) {
      if (existsSync(dst)) {
        try {
          if (realpathSync(dst) === linkSourceReal) continue;
        } catch {}
      }
      if (dstLstat.isSymbolicLink()) {
        const linkTarget = readlinkSync(dst).replace(/\/+$/, "");
        if (refreshedManagedTargets.has(linkTarget)) {
          unlinkSync(dst);
          symlinkSync(linkSourceReal, dst);
        }
      } else if (
        existsSync(path.join(dst, COMMIT_STAMP_FILE)) ||
        (dstLstat.isDirectory() &&
          existingCustomStrict &&
          computeTreeDigest(dst, { includeSymlinks: true, includeGit: true }) === existingCustomStrict)
      ) {
        rmSync(dst, { recursive: true, force: true });
        symlinkSync(linkSourceReal, dst);
      }
    } else {
      symlinkSync(linkSourceReal, dst);
    }
  }
}

// --- Scoped Git Staging & Safe Push ---

function isSkillManagedRelPath(relPath) {
  const norm = relPath.replace(/\\/g, "/");
  if (norm === "custom-skills-lock.json" || norm === "external-skills.json") return true;
  if (getManifestRelPaths().map((p) => p.replace(/\\/g, "/")).includes(norm)) return true;
  return (
    norm.startsWith("custom-skills/") ||
    norm.startsWith("skills/") ||
    norm.startsWith("harness/claude-code/skills/")
  );
}

function inspectAheadCommits(kitDir) {
  let hasOriginMain = false;
  try {
    execFileSync("git", ["-C", kitDir, "rev-parse", "--verify", "origin/main"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    hasOriginMain = true;
  } catch {
    return { hasOriginMain: false, commits: [] };
  }
  const logOut = execFileSync(
    "git",
    ["-C", kitDir, "log", "--format=%H%x09%s", "origin/main..HEAD"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim();
  if (!logOut) return { hasOriginMain, commits: [] };

  const commits = logOut.split("\n").map((line) => {
    const [sha, ...rest] = line.split("\t");
    const subject = rest.join("\t");
    const filesOut = execFileSync(
      "git",
      ["-C", kitDir, "diff-tree", "--no-commit-id", "--name-only", "-r", sha],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    ).trim();
    const files = filesOut ? filesOut.split("\n").filter(Boolean) : [];
    const managed =
      /^(?:feat|chore)\(skills\):/.test(subject) &&
      files.length > 0 &&
      files.every(isSkillManagedRelPath);
    return { sha, subject, files, managed };
  });
  return { hasOriginMain, commits };
}

function verifyPushPreconditions(kitDir, asJson) {
  if (!existsSync(path.join(kitDir, ".git"))) {
    emitError(
      `cannot --push because ${kitDir} is not a git repository`,
      "re-run with --no-push or clone PeiSaiYong/agent-kit into ~/.agent-kit",
      1,
      asJson
    );
  }
  let branch = "";
  try {
    branch = execFileSync("git", ["-C", kitDir, "symbolic-ref", "--short", "-q", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {}
  if (branch !== "main") {
    emitError(
      `refusing --push from branch "${branch || "detached HEAD"}" (must be on main)`,
      `run \`git -C ${kitDir} checkout main\` first or pass --no-push`,
      1,
      asJson
    );
  }
  const preStaged = execFileSync("git", ["-C", kitDir, "diff", "--cached", "--name-only"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  if (preStaged) {
    emitError(
      `refusing --push while unrelated staged changes exist in ${kitDir}`,
      `commit or unstage existing index entries in ${kitDir} before running with --push`,
      1,
      asJson
    );
  }
  const sharedPaths = ["custom-skills-lock.json", "external-skills.json", ...getManifestRelPaths()].filter(
    (rel) => existsSync(path.join(kitDir, rel))
  );
  if (sharedPaths.length > 0) {
    const dirtyShared = execFileSync(
      "git",
      ["-C", kitDir, "status", "--porcelain", "--", ...sharedPaths],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    ).trim();
    if (dirtyShared) {
      emitError(
        `refusing --push while manifests or lockfiles have uncommitted edits in ${kitDir}`,
        `commit or revert existing changes to manifests/lockfiles before running with --push`,
        1,
        asJson
      );
    }
  }
  const ahead = inspectAheadCommits(kitDir);
  const badCommit = ahead.commits.find((c) => !c.managed);
  if (badCommit) {
    emitError(
      `refusing --push because main has unrelated unpushed commit ${badCommit.sha.slice(0, 7)} ("${badCommit.subject}")`,
      `push or move unrelated commits off main before running ak-skill with --push`,
      1,
      asJson
    );
  }
}

function buildSkillScopedGitPaths(skillNames) {
  const rels = new Set([
    "custom-skills-lock.json",
    "external-skills.json",
    ...getManifestRelPaths(),
  ]);
  for (const name of skillNames) {
    rels.add(path.join("custom-skills", name));
    rels.add(path.join("skills", name));
    rels.add(path.join("harness", "claude-code", "skills", name));
  }
  return [...rels];
}

function hasPendingManagedSkillPush(kitDir, targetSkillFilter = null) {
  const ahead = inspectAheadCommits(kitDir);
  if (!ahead.hasOriginMain || ahead.commits.length === 0) return false;
  if (!ahead.commits.every((c) => c.managed)) return false;
  if (!targetSkillFilter) return true;
  const names = (Array.isArray(targetSkillFilter) ? targetSkillFilter : [targetSkillFilter]).filter(Boolean);
  if (names.length === 0) return true;
  const nameSet = new Set(names);

  const commitMatchesScopeOnly = (c) => {
    const touchedSkills = new Set();
    let touchesExternal = false;
    for (const f of c.files) {
      const m = f.match(/^(?:custom-skills|skills|harness\/claude-code\/skills)\/([^/]+)\//);
      if (m) touchedSkills.add(m[1]);
      if (f === "external-skills.json") touchesExternal = true;
    }
    if (touchedSkills.size > 0) {
      return [...touchedSkills].every((s) => nameSet.has(s));
    }
    if (touchesExternal) {
      return names.some((n) => c.subject.includes(n));
    }
    return names.some((n) => c.subject.includes(n));
  };

  return ahead.commits.every(commitMatchesScopeOnly);
}

function assertNoOutOfScopeAheadCommits(kitDir, targetSkillFilter, asJson) {
  if (!targetSkillFilter) return;
  const names = (Array.isArray(targetSkillFilter) ? targetSkillFilter : [targetSkillFilter]).filter(Boolean);
  if (names.length === 0) return;
  const ahead = inspectAheadCommits(kitDir);
  if (!ahead.hasOriginMain || ahead.commits.length === 0) return;
  if (!hasPendingManagedSkillPush(kitDir, names)) {
    emitError(
      `refusing scoped --push for (${names.join(", ")}) because main has unpushed commits touching other skills`,
      "push or reset existing unpushed commits in ~/.agent-kit first, or run `ak-skill update --all --push`",
      1,
      asJson
    );
  }
}

function gitCommitAndPushScoped(kitDir, homeDir, scopedRelPaths, commitMsg, doPush, asJson, targetSkillName = null) {
  if (!doPush) return { pushed: false, commit: null };
  assertNoOutOfScopeAheadCommits(kitDir, targetSkillName, asJson);

  const existingOrTracked = scopedRelPaths.filter((rel) => {
    if (existsSync(path.join(kitDir, rel))) return true;
    try {
      const ls = execFileSync("git", ["-C", kitDir, "ls-files", "--", rel], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      return ls.length > 0;
    } catch {
      return false;
    }
  });

  let scopedDirty = "";
  if (existingOrTracked.length > 0) {
    scopedDirty = execFileSync(
      "git",
      ["-C", kitDir, "status", "--porcelain", "--", ...existingOrTracked],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    ).trim();
  }

  try {
    if (scopedDirty) {
      execFileSync("git", ["-C", kitDir, "add", "-A", "--", ...existingOrTracked], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      execFileSync("git", ["-C", kitDir, "commit", "-m", commitMsg, "--", ...existingOrTracked], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    }

    const headSha = execFileSync("git", ["-C", kitDir, "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

    if (scopedDirty || hasPendingManagedSkillPush(kitDir, targetSkillName)) {
      execFileSync("git", ["-C", kitDir, "push", "origin", "main"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      refreshNativePluginsBestEffort(kitDir, homeDir);
      return { pushed: true, commit: headSha };
    }
    return { pushed: false, commit: headSha };
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : err.message;
    emitError(
      `git commit/push failed: ${stderr.split("\n")[0]}`,
      "check GitHub push credentials (`gh auth status`) or retry `ak-skill update --all --push` once online",
      1,
      asJson
    );
  }
}

function haveCmd(bin) {
  try {
    execFileSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function refreshNativePluginsBestEffort(kitDir, homeDir) {
  if (process.env.AK_SKILL_SKIP_NATIVE_PLUGINS === "1") return;
  if (
    path.resolve(kitDir) !== path.resolve(DEFAULT_KIT_DIR) ||
    path.resolve(homeDir) !== path.resolve(os.homedir())
  ) {
    return;
  }
  if (haveCmd("agy")) {
    try {
      execFileSync("agy", ["plugin", "install", kitDir, "--force"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {}
  }
  if (haveCmd("claude")) {
    try {
      execFileSync("claude", ["plugin", "marketplace", "update", "agent-kit"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      execFileSync("claude", ["plugin", "update", "pstack@agent-kit", "--scope", "user"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {}
  }
  if (haveCmd("codex")) {
    try {
      const codexCfgPath = path.join(homeDir, ".codex", "config.toml");
      const codexCfg = existsSync(codexCfgPath) ? readFileSync(codexCfgPath, "utf8") : "";
      if (/\[plugins\."pstack@agent-kit"\]\s*[\r\n]+enabled\s*=\s*true\b/.test(codexCfg)) {
        execFileSync("codex", ["plugin", "marketplace", "upgrade", "agent-kit"], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        execFileSync("codex", ["plugin", "add", "pstack@agent-kit"], {
          stdio: ["ignore", "pipe", "pipe"],
        });
      }
    } catch {}
  }
}

// --- URL Parsing & Upstream Git Discovery ---

const HEX_SHA_RE = /^[0-9a-f]{7,40}$/i;
const FULL_SHA_RE = /^[0-9a-f]{40}$/i;

function listRemoteRefs(repoUrl) {
  const out = execFileSync("git", ["ls-remote", "--heads", "--tags", repoUrl], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const byKey = new Map();
  for (const line of out.split("\n")) {
    const m = line.match(/^([0-9a-f]{40})\s+refs\/(heads|tags)\/(.+)$/);
    if (!m) continue;
    const kind = m[2] === "tags" ? "tag" : "branch";
    const rawRef = m[3];
    const peeled = rawRef.endsWith("^{}");
    const cleanRef = peeled ? rawRef.slice(0, -3) : rawRef;
    const key = `${kind}:${cleanRef}`;
    if (peeled || !byKey.has(key)) {
      byKey.set(key, { sha: m[1], ref: cleanRef, kind });
    }
  }
  const refs = [...byKey.values()];
  refs.sort((a, b) => b.ref.length - a.ref.length);
  return refs;
}

function getRemoteRefSha(repoUrl, ref = "", refKind = "") {
  if (ref && !refKind && FULL_SHA_RE.test(ref)) {
    return ref.toLowerCase();
  }
  if (!ref) {
    const out = execFileSync("git", ["ls-remote", repoUrl, "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const m = (out.split("\n")[0] || "").match(/^([0-9a-f]{40})\s+/);
    return m ? m[1] : null;
  }
  const refs = listRemoteRefs(repoUrl);
  const exact = refs.find((r) => r.ref === ref && (!refKind || r.kind === refKind));
  if (exact) return exact.sha;
  if (!refKind && HEX_SHA_RE.test(ref)) return ref.toLowerCase();
  return null;
}

function splitRefAndSubpath(repoUrl, tailSegments) {
  if (tailSegments.length === 0) return { ref: null, subpath: "" };
  let segs = tailSegments;
  if (segs[0] === "refs" && (segs[1] === "heads" || segs[1] === "tags") && segs.length >= 3) {
    segs = segs.slice(2);
  }
  const joined = segs.join("/");
  try {
    const refs = listRemoteRefs(repoUrl);
    for (const { ref } of refs) {
      if (joined === ref) return { ref, subpath: "" };
      if (joined.startsWith(`${ref}/`)) {
        return { ref, subpath: joined.slice(ref.length + 1) };
      }
    }
  } catch {}
  return { ref: segs[0], subpath: segs.slice(1).join("/") };
}

export function parseSkillSourceUrl(rawInput, asJson = false) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    emitError("missing skill URL or owner/repo", SUBCOMMAND_SPECS.add.usage, 2, asJson);
  }

  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    trimmed.startsWith("file://")
  ) {
    const localPath = trimmed.startsWith("file://") ? fileURLToPath(trimmed) : path.resolve(trimmed);
    return { kind: "local", repoUrl: localPath, ref: null, subpath: "", impliedSkill: null };
  }

  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    return {
      kind: "git",
      repoUrl: `https://github.com/${trimmed.replace(/\.git$/, "")}.git`,
      ref: null,
      subpath: "",
      impliedSkill: null,
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    emitError(
      `invalid URL or repository slug "${trimmed}"`,
      "pass `owner/repo`, a `https://github.com/...` URL, a `https://skills.sh/...` URL, or a raw `SKILL.md` URL",
      2,
      asJson
    );
  }

  const host = parsed.hostname.toLowerCase();
  const segs = parsed.pathname.split("/").filter(Boolean).map(decodeURIComponent);

  if (host === "skills.sh" || host === "www.skills.sh") {
    if (segs.length < 2) {
      emitError(`incomplete skills.sh URL "${trimmed}"`, "expected https://skills.sh/<owner>/<repo>[/<skill>]", 2, asJson);
    }
    return {
      kind: "git",
      repoUrl: `https://github.com/${segs[0]}/${segs[1]}.git`,
      ref: null,
      subpath: "",
      impliedSkill: segs[2] || null,
    };
  }

  if (host === "raw.githubusercontent.com") {
    if (segs.length < 4) {
      emitError(`incomplete raw GitHub URL "${trimmed}"`, SUBCOMMAND_SPECS.add.usage, 2, asJson);
    }
    const repoUrl = `https://github.com/${segs[0]}/${segs[1]}.git`;
    const { ref, subpath: rawSub } = splitRefAndSubpath(repoUrl, segs.slice(2));
    if (/\/skill-agents\.md$/i.test(rawSub)) {
      return { kind: "git", repoUrl, ref, subpath: rawSub, impliedSkill: null };
    }
    const subpath = rawSub.replace(/\/SKILL\.md$/i, "").replace(/^SKILL\.md$/i, "");
    return { kind: "git", repoUrl, ref, subpath, impliedSkill: null };
  }

  if (host === "github.com" || host === "www.github.com") {
    if (segs.length < 2) {
      emitError(`incomplete GitHub URL "${trimmed}"`, SUBCOMMAND_SPECS.add.usage, 2, asJson);
    }
    const owner = segs[0];
    const repo = segs[1].replace(/\.git$/, "");
    const repoUrl = `https://github.com/${owner}/${repo}.git`;
    if (segs.length === 2 || segs[2] === "releases") {
      if (segs[2] === "releases" && segs[3] === "tag" && segs.length >= 5) {
        return {
          kind: "git",
          repoUrl,
          ref: segs.slice(4).join("/"),
          refKind: "tag",
          subpath: "",
          impliedSkill: null,
        };
      }
      return { kind: "git", repoUrl, ref: null, subpath: "", impliedSkill: null };
    }
    if ((segs[2] === "commit" || segs[2] === "commits") && segs.length >= 4) {
      return { kind: "git", repoUrl, ref: segs.slice(3).join("/"), subpath: "", impliedSkill: null };
    }
    if ((segs[2] === "tree" || segs[2] === "blob") && segs.length >= 4) {
      const { ref, subpath: rawSub } = splitRefAndSubpath(repoUrl, segs.slice(3));
      if (/\/skill-agents\.md$/i.test(rawSub)) {
        return { kind: "git", repoUrl, ref, subpath: rawSub, impliedSkill: null };
      }
      const subpath = rawSub.replace(/\/SKILL\.md$/i, "").replace(/^SKILL\.md$/i, "");
      return { kind: "git", repoUrl, ref, subpath, impliedSkill: null };
    }
    return { kind: "git", repoUrl, ref: null, subpath: segs.slice(2).join("/"), impliedSkill: null };
  }

  if (parsed.protocol === "https:" && /\.md$/i.test(parsed.pathname)) {
    return { kind: "raw-md", url: trimmed };
  }

  if (parsed.protocol === "https:") {
    return { kind: "git", repoUrl: trimmed, ref: null, subpath: "", impliedSkill: null };
  }

  emitError(`unsupported URL scheme "${parsed.protocol}"`, "only https:// URLs are allowed", 2, asJson);
}

function parseFrontmatterName(skillMdPath) {
  const txt = readFileSync(skillMdPath, "utf8");
  const fm = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) return null;
  const nm = fm[1].match(/^name:\s*["']?([A-Za-z0-9._-]+)["']?\s*$/m);
  return nm ? nm[1] : null;
}

function discoverSkillsInCheckout(checkoutRoot, subpath, filterSkill, overrideName) {
  const repoName = path.basename(checkoutRoot);
  const candidates = [];

  const targetPath = subpath ? path.join(checkoutRoot, subpath) : checkoutRoot;
  if (!existsSync(targetPath)) {
    return [];
  }

  const st = statSync(targetPath);
  if (st.isFile() && /\.md$/i.test(targetPath)) {
    const parentDir = path.dirname(targetPath);
    const siblingRefs = path.join(parentDir, "skills", "agents", "references");
    const fmName = parseFrontmatterName(targetPath);
    const inferred = fmName || path.basename(parentDir);
    candidates.push({
      name: inferred,
      folderName: path.basename(parentDir),
      frontmatterName: fmName,
      mode: "assembled-file",
      skillFile: targetPath,
      referencesDir: existsSync(siblingRefs) ? siblingRefs : null,
      relSubpath: subpath,
    });
  } else {
    const directSkillMd = existsSync(path.join(targetPath, "SKILL.md"))
      ? path.join(targetPath, "SKILL.md")
      : existsSync(path.join(targetPath, "skill.md"))
        ? path.join(targetPath, "skill.md")
        : null;

    if (directSkillMd && subpath) {
      const folderBase = path.basename(targetPath);
      const fmName = parseFrontmatterName(directSkillMd);
      const inferred = fmName || (folderBase === "skills" ? repoName : folderBase);
      candidates.push({
        name: inferred,
        folderName: folderBase,
        frontmatterName: fmName,
        mode: "dir",
        dir: targetPath,
        skillMd: directSkillMd,
        relSubpath: subpath,
      });
    } else {
      const multiContainers = [
        "skills",
        path.join(".agents", "skills"),
        path.join(".cursor-plugin", "skills"),
        path.join(".claude", "skills"),
      ];
      const seenNames = new Set();
      for (const relContainer of multiContainers) {
        const containerDir = path.join(targetPath, relContainer);
        if (!existsSync(containerDir) || !statSync(containerDir).isDirectory()) continue;
        for (const entry of readdirSync(containerDir).sort()) {
          const sub = path.join(containerDir, entry);
          if (!statSync(sub).isDirectory()) continue;
          const sm = existsSync(path.join(sub, "SKILL.md"))
            ? path.join(sub, "SKILL.md")
            : existsSync(path.join(sub, "skill.md"))
              ? path.join(sub, "skill.md")
              : null;
          if (!sm) continue;
          const fmName = parseFrontmatterName(sm);
          const inferred = fmName || entry;
          if (seenNames.has(inferred)) continue;
          seenNames.add(inferred);
          candidates.push({
            name: inferred,
            folderName: entry,
            frontmatterName: fmName,
            mode: "dir",
            dir: sub,
            skillMd: sm,
            relSubpath: path.posix
              .join(
                subpath ? subpath.replace(/\\/g, "/") : "",
                relContainer.replace(/\\/g, "/"),
                entry
              )
              .replace(/^\/+/, ""),
          });
        }
      }

      if (candidates.length === 0 && directSkillMd) {
        const fmName = parseFrontmatterName(directSkillMd);
        const inferred = fmName || repoName;
        candidates.push({
          name: inferred,
          folderName: repoName,
          frontmatterName: fmName,
          mode: "dir",
          dir: targetPath,
          skillMd: directSkillMd,
          relSubpath: subpath || "",
        });
      }

      if (candidates.length === 0) {
        for (const entry of readdirSync(targetPath).sort()) {
          const pkgDir = path.join(targetPath, entry);
          if (!statSync(pkgDir).isDirectory()) continue;
          const agentMd = existsSync(path.join(pkgDir, "skill-agents.md"))
            ? path.join(pkgDir, "skill-agents.md")
            : existsSync(path.join(pkgDir, "skill.md"))
              ? path.join(pkgDir, "skill.md")
              : null;
          if (!agentMd) continue;
          const refs = path.join(pkgDir, "skills", "agents", "references");
          const fmName = parseFrontmatterName(agentMd);
          const inferred = fmName || entry;
          candidates.push({
            name: inferred,
            folderName: entry,
            frontmatterName: fmName,
            mode: "assembled-file",
            skillFile: agentMd,
            referencesDir: existsSync(refs) ? refs : null,
            relSubpath: path.posix.join(subpath || "", entry, path.basename(agentMd)).replace(/^\/+/, ""),
          });
        }
      }
    }
  }

  let matched = candidates;
  if (filterSkill) {
    matched = candidates.filter(
      (c) =>
        c.name === filterSkill ||
        c.folderName === filterSkill ||
        c.frontmatterName === filterSkill ||
        path.basename(c.relSubpath || "") === filterSkill
    );
  }

  if (overrideName && matched.length === 1) {
    matched = [{ ...matched[0], name: overrideName }];
  }
  return matched;
}

function patchLangfuseMetricsPaginationIfPresent(stageDir) {
  for (const rel of [path.join("references", "cli.md"), "SKILL.md"]) {
    const filePath = path.join(stageDir, rel);
    if (!existsSync(filePath)) continue;
    const raw = readFileSync(filePath, "utf8");
    const lines = raw.split("\n");
    let changed = false;
    const nextLines = lines.map((line) => {
      if (!/cursor/i.test(line) || !/\(`observations`,\s*`metrics`,\s*`scores`\)/.test(line)) {
        return line;
      }
      changed = true;
      let updatedLine = line
        .replace(/modern endpoints \(`observations`,\s*`metrics`,\s*`scores`\)/g, "modern list endpoints (`observations`, `scores`)")
        .replace(/\(`observations`,\s*`metrics`,\s*`scores`\)/g, "(`observations`, `scores`)")
        .replace(/\u2014/g, "-");
      if (!updatedLine.includes("--query")) {
        updatedLine += " (`metrics get` takes a JSON `--query` payload with `config.row_limit` rather than CLI `--limit`/`--cursor` flags)";
      }
      return updatedLine;
    });
    if (changed) {
      writeFileSync(filePath, nextLines.join("\n"), "utf8");
    }
  }
}

function computeGitSubpathTreeHash(checkoutDir, subpath) {
  if (!checkoutDir || !existsSync(path.join(checkoutDir, ".git"))) return "";
  const cleanSub = String(subpath || "").replace(/^\/+|\/+$/g, "");
  const spec = cleanSub ? `HEAD:${cleanSub}` : "HEAD^{tree}";
  try {
    return execFileSync("git", ["-C", checkoutDir, "rev-parse", spec], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return "";
  }
}

function copyRootLegalNotices(checkoutDir, stageDir, checkoutReal) {
  for (const legalName of ROOT_LEGAL_FILES) {
    const srcLegal = path.join(checkoutDir, legalName);
    const dstLegal = path.join(stageDir, legalName);
    if (!existsSync(srcLegal) || existsSync(dstLegal)) continue;
    try {
      const realLegal = realpathSync(srcLegal);
      if (realLegal !== checkoutReal && !realLegal.startsWith(`${checkoutReal}${path.sep}`)) {
        continue;
      }
      if (statSync(realLegal).isFile()) {
        cpSync(realLegal, dstLegal);
      }
    } catch {}
  }
}

function buildHydrateAssetsMjs(pinnedCommit) {
  return `#!/usr/bin/env node
/**
 * Hydrate taste-skill's binary assets/ pack on demand without committing heavy binaries to Git.
 *
 * Usage:
 *   node scripts/hydrate-assets.mjs [--check] [--json] [--help]
 *
 * Resolution order:
 *   1. Existing <skill>/assets (with all core sentinels at current commit) -> already hydrated (no-op)
 *   2. Local ~/.agents/skills/design-taste-frontend/assets -> symlink in <10ms
 *   3. Cached ~/.cache/agent-kit/taste-skill-assets-<sha12>/assets -> symlink in <10ms
 *   4. Sparse-checkout pinned commit from https://github.com/Leonxlnx/taste-skill.git into cache -> symlink
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rawArgs = process.argv.slice(2);
if (rawArgs.includes("--help") || rawArgs.includes("-h")) {
  process.stdout.write(
    "Usage: node scripts/hydrate-assets.mjs [--check] [--json]\\nHydrate taste-skill's assets/ pack on demand into ~/.cache/agent-kit or link ~/.agents/skills/design-taste-frontend/assets.\\n"
  );
  process.exit(0);
}

const REPO_URL = process.env.TASTE_SKILL_REPO_URL || "https://github.com/Leonxlnx/taste-skill.git";
const PINNED_COMMIT = "${pinnedCommit}";
const SUBPATH = "skills/taste-skill/assets";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.resolve(SCRIPT_DIR, "..");
const TARGET_ASSETS = path.join(SKILL_DIR, "assets");
const REQUIRED_SENTINELS = [
  path.join("effects", "fx.js"),
  path.join("effects", "pick.js"),
  path.join("layout", "check.mjs"),
  "system.css",
  "starter.html",
];

const args = new Set(rawArgs);
const checkOnly = args.has("--check");
const asJson = args.has("--json");

function emit(obj, exitCode = 0) {
  if (asJson) {
    process.stdout.write(\`\${JSON.stringify(obj, null, 2)}\\n\`);
  } else {
    const parts = [\`status: \${obj.status}\`, \`assets: \${obj.assets}\`];
    if (obj.source) parts.push(\`source: \${obj.source}\`);
    if (obj.error) parts.push(\`error: \${obj.error}\`);
    process.stdout.write(\`\${parts.join(" | ")}\\n\`);
  }
  process.exit(exitCode);
}

function hasAllSentinels(dirPath) {
  return REQUIRED_SENTINELS.every((rel) => existsSync(path.join(dirPath, rel)));
}

function hasFreshStampOrUnstamped(parentDir) {
  const stampFile = path.join(parentDir, ".agent-kit-commit");
  if (!existsSync(stampFile)) return true;
  try {
    const stamp = readFileSync(stampFile, "utf8").trim();
    if (/^[0-9a-f]{40}$/i.test(stamp) && stamp.toLowerCase() !== PINNED_COMMIT.toLowerCase()) {
      return false;
    }
  } catch {}
  return true;
}

function isTargetCurrent() {
  if (!hasAllSentinels(TARGET_ASSETS)) return false;
  try {
    const lst = lstatSync(TARGET_ASSETS);
    if (lst.isSymbolicLink()) {
      const target = readlinkSync(TARGET_ASSETS);
      const cacheMatch = target.match(/taste-skill-assets-([0-9a-f]{12})/i);
      if (cacheMatch && cacheMatch[1].toLowerCase() !== PINNED_COMMIT.slice(0, 12).toLowerCase()) {
        return false;
      }
      const resolvedParent = path.dirname(path.resolve(path.dirname(TARGET_ASSETS), target));
      if (!hasFreshStampOrUnstamped(resolvedParent)) return false;
    }
  } catch {}
  return true;
}

function linkAssets(srcDir) {
  let lst = null;
  try {
    lst = lstatSync(TARGET_ASSETS);
  } catch {}
  if (lst) {
    if (lst.isSymbolicLink()) {
      unlinkSync(TARGET_ASSETS);
    } else if (
      lst.isDirectory() &&
      (readdirSync(TARGET_ASSETS).length === 0 || existsSync(path.join(TARGET_ASSETS, ".taste-core-2.6")))
    ) {
      rmSync(TARGET_ASSETS, { recursive: true, force: true });
    } else {
      return {
        ok: false,
        error: "non-empty assets/ directory exists with incomplete asset pack; remove or inspect it first",
      };
    }
  }
  symlinkSync(srcDir, TARGET_ASSETS);
  return { ok: true };
}

if (isTargetCurrent()) {
  emit({ status: "already_hydrated", assets: TARGET_ASSETS, source: "local" }, 0);
}

if (checkOnly) {
  emit(
    {
      status: "missing",
      assets: TARGET_ASSETS,
      error: "Run \`node scripts/hydrate-assets.mjs\` to hydrate taste-skill assets",
    },
    1
  );
}

const homeDir = os.homedir();
const localExternal = path.join(homeDir, ".agents", "skills", "design-taste-frontend", "assets");
if (hasAllSentinels(localExternal) && hasFreshStampOrUnstamped(path.dirname(localExternal))) {
  const res = linkAssets(localExternal);
  if (!res.ok) emit({ status: "error", assets: TARGET_ASSETS, error: res.error }, 1);
  emit({ status: "hydrated", assets: TARGET_ASSETS, source: localExternal }, 0);
}

const cacheRoot = path.join(homeDir, ".cache", "agent-kit");
const cacheSlot = path.join(cacheRoot, \`taste-skill-assets-\${PINNED_COMMIT.slice(0, 12)}\`);
const cachedAssets = path.join(cacheSlot, "assets");
if (hasAllSentinels(cachedAssets)) {
  const res = linkAssets(cachedAssets);
  if (!res.ok) emit({ status: "error", assets: TARGET_ASSETS, error: res.error }, 1);
  emit({ status: "hydrated", assets: TARGET_ASSETS, source: cachedAssets }, 0);
}

mkdirSync(cacheRoot, { recursive: true });
const tmpDir = mkdtempSync(path.join(cacheRoot, "taste-clone-"));
let finalPayload = null;
let finalExitCode = 1;
try {
  execFileSync(
    "git",
    ["clone", "--filter=blob:none", "--no-checkout", "--sparse", REPO_URL, tmpDir],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  execFileSync("git", ["-C", tmpDir, "sparse-checkout", "set", SUBPATH], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  execFileSync("git", ["-C", tmpDir, "checkout", PINNED_COMMIT], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const clonedAssets = path.join(tmpDir, SUBPATH);
  if (!hasAllSentinels(clonedAssets)) {
    throw new Error(\`Cloned \${REPO_URL} @ \${PINNED_COMMIT} missing required asset files in \${SUBPATH}\`);
  }
  mkdirSync(cacheSlot, { recursive: true });
  rmSync(cachedAssets, { recursive: true, force: true });
  renameSync(clonedAssets, cachedAssets);
  const res = linkAssets(cachedAssets);
  if (!res.ok) {
    finalPayload = { status: "error", assets: TARGET_ASSETS, error: res.error };
    finalExitCode = 1;
  } else {
    finalPayload = {
      status: "hydrated",
      assets: TARGET_ASSETS,
      source: \`\${REPO_URL}@\${PINNED_COMMIT.slice(0, 12)}\`,
    };
    finalExitCode = 0;
  }
} catch (err) {
  finalPayload = {
    status: "error",
    assets: TARGET_ASSETS,
    error: err?.stderr ? String(err.stderr).trim().split("\\n")[0] : String(err?.message || err),
  };
  finalExitCode = 1;
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
emit(finalPayload, finalExitCode);
`;
}

function detectUpstreamTasteVersion(checkoutDir, stageDir) {
  try {
    const codexManifest = path.join(checkoutDir, ".codex-plugin", "plugin.json");
    if (existsSync(codexManifest)) {
      const parsed = JSON.parse(readFileSync(codexManifest, "utf8"));
      if (parsed && typeof parsed.version === "string" && /^\d+\.\d+\.\d+/.test(parsed.version)) {
        return parsed.version.trim();
      }
    }
  } catch {}
  try {
    const md = readFileSync(path.join(stageDir, "SKILL.md"), "utf8");
    const m = md.match(/^#\s*Taste\s*Skill\s+(\d+\.\d+(?:\.\d+)?)/im) || md.match(/tasteskill\s+(\d+\.\d+(?:\.\d+)?)/i);
    if (m) {
      const parts = m[1].split(".");
      while (parts.length < 3) parts.push("0");
      return parts.slice(0, 3).join(".");
    }
  } catch {}
  return "2.6.0";
}

function patchTasteSkillBundle(stageDir, commit, checkoutDir) {
  rmSync(path.join(stageDir, "assets"), { recursive: true, force: true });
  writeFileSync(path.join(stageDir, ".gitignore"), "/assets\n/.taste-skill\n", "utf8");

  const scriptsDir = path.join(stageDir, "scripts");
  mkdirSync(scriptsDir, { recursive: true });
  const hydratePath = path.join(scriptsDir, "hydrate-assets.mjs");
  writeFileSync(hydratePath, buildHydrateAssetsMjs(commit), "utf8");
  chmodSync(hydratePath, 0o755);

  const skillMdPath = path.join(stageDir, "SKILL.md");
  if (existsSync(skillMdPath)) {
    let md = readFileSync(skillMdPath, "utf8");
    md = md.replace(/^(---\r?\n[\s\S]*?^name:\s*)["']?design-taste-frontend["']?(\s*$)/m, "$1taste-skill$2");
    md = md.replace(
      /\$\{HOME:\+"\$HOME\/\.claude\/skills\/design-taste-frontend\/scripts\/gate\.mjs" "\$HOME\/\.agents\/skills\/design-taste-frontend\/scripts\/gate\.mjs"\}/,
      '${HOME:+"$HOME/.claude/skills/taste-skill/scripts/gate.mjs" "$HOME/.agents/skills/taste-skill/scripts/gate.mjs" "$HOME/.claude/skills/design-taste-frontend/scripts/gate.mjs" "$HOME/.agents/skills/design-taste-frontend/scripts/gate.mjs"}'
    );
    md = md.replace(
      /\$\{CLAUDE_PROJECT_DIR:\+"\$CLAUDE_PROJECT_DIR\/\.claude\/skills\/design-taste-frontend\/scripts\/gate\.mjs" "\$CLAUDE_PROJECT_DIR\/\.agents\/skills\/design-taste-frontend\/scripts\/gate\.mjs"\}/,
      '${CLAUDE_PROJECT_DIR:+"$CLAUDE_PROJECT_DIR/.claude/skills/taste-skill/scripts/gate.mjs" "$CLAUDE_PROJECT_DIR/.agents/skills/taste-skill/scripts/gate.mjs" "$CLAUDE_PROJECT_DIR/.claude/skills/design-taste-frontend/scripts/gate.mjs" "$CLAUDE_PROJECT_DIR/.agents/skills/design-taste-frontend/scripts/gate.mjs"}'
    );
    const hydrateNote =
      'If `<skill>/assets/fonts` is missing in a fresh repo checkout, run `node "<skill>/scripts/hydrate-assets.mjs"` once first.';
    if (!md.includes("hydrate-assets.mjs")) {
      const fenceIdx = md.indexOf("```sh");
      if (fenceIdx !== -1) {
        md = `${md.slice(0, fenceIdx)}${hydrateNote}\n\n${md.slice(fenceIdx)}`;
      } else {
        md = `${md.trimEnd()}\n\n${hydrateNote}\n`;
      }
    }
    writeFileSync(skillMdPath, md, "utf8");
  }

  const kitMdPath = path.join(stageDir, "references", "kit.md");
  if (existsSync(kitMdPath)) {
    let kitMd = readFileSync(kitMdPath, "utf8");
    if (!kitMd.includes("hydrate-assets.mjs")) {
      kitMd = kitMd.replace(
        "0. **The stack.**",
        '0. **The stack.** If `<skill>/assets/starter.html` is missing, run `node "<skill>/scripts/hydrate-assets.mjs"` once first.'
      );
      writeFileSync(kitMdPath, kitMd, "utf8");
    }
  }

  return detectUpstreamTasteVersion(checkoutDir, stageDir);
}

function materializeCandidateToStaging(candidate, stagingRoot, checkoutDir, checkoutReal, asJson, options = {}) {
  const stageDir = path.join(stagingRoot, candidate.name);
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  const excludeSet =
    Array.isArray(options.excludeTopDirs) && options.excludeTopDirs.length > 0
      ? new Set(options.excludeTopDirs)
      : null;

  if (candidate.mode === "assembled-file") {
    cpSync(candidate.skillFile, path.join(stageDir, "SKILL.md"));
    if (candidate.referencesDir && existsSync(candidate.referencesDir)) {
      copySafeSkillTree(
        candidate.referencesDir,
        path.join(stageDir, "references"),
        checkoutReal,
        asJson
      );
    }
  } else {
    copySafeSkillTree(candidate.dir, stageDir, checkoutReal, asJson, excludeSet);
    if (!existsSync(path.join(stageDir, "SKILL.md")) && existsSync(path.join(stageDir, "skill.md"))) {
      const content = readFileSync(path.join(stageDir, "skill.md"), "utf8");
      rmSync(path.join(stageDir, "skill.md"), { force: true });
      writeFileSync(path.join(stageDir, "SKILL.md"), content, "utf8");
    }
  }

  copyRootLegalNotices(checkoutDir, stageDir, checkoutReal);
  patchLangfuseMetricsPaginationIfPresent(stageDir);
  if (options.bundledLightweight && candidate.name === "taste-skill" && options.commit) {
    patchTasteSkillBundle(stageDir, options.commit, checkoutDir);
  }
  scanDirectoryForSecrets(stageDir, asJson);
  return stageDir;
}

function cloneSourceRepo(parsed, tmpRoot, asJson) {
  const checkoutDir = path.join(tmpRoot, "repo");
  if (parsed.kind === "local") {
    if (!existsSync(parsed.repoUrl)) {
      emitError(`local path not found: ${parsed.repoUrl}`, SUBCOMMAND_SPECS.add.usage, 1, asJson);
    }
    let commit = "";
    if (existsSync(path.join(parsed.repoUrl, ".git"))) {
      try {
        commit = execFileSync("git", ["-C", parsed.repoUrl, "rev-parse", "HEAD"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        }).trim();
      } catch {}
    }
    return { checkoutDir: parsed.repoUrl, commit };
  }

  const ref = parsed.ref || null;
  const refKind = parsed.refKind || "";
  let cloned = false;

  // Explicit tag fetch when URL was /releases/tag/<tag> so identically named branches never shadow the tag
  if (ref && refKind === "tag") {
    try {
      mkdirSync(checkoutDir, { recursive: true });
      execFileSync("git", ["init", "-q", checkoutDir], { stdio: ["ignore", "pipe", "pipe"] });
      execFileSync("git", ["-C", checkoutDir, "remote", "add", "origin", parsed.repoUrl], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      execFileSync(
        "git",
        ["-C", checkoutDir, "fetch", "--depth", "1", "origin", `refs/tags/${ref}:refs/tags/${ref}`],
        { stdio: ["ignore", "pipe", "pipe"] }
      );
      execFileSync("git", ["-C", checkoutDir, "checkout", "-q", `refs/tags/${ref}`], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      cloned = true;
    } catch (errTag) {
      rmSync(checkoutDir, { recursive: true, force: true });
      const msg = errTag?.stderr ? String(errTag.stderr).trim().split("\n")[0] : errTag.message;
      emitError(
        `failed to checkout tag "${ref}" from ${parsed.repoUrl}: ${msg}`,
        "verify the release tag exists upstream",
        1,
        asJson
      );
    }
  }

  // Branch/tag fast clone when ref is absent or not a raw commit SHA
  if (!cloned && (!ref || !HEX_SHA_RE.test(ref))) {
    const cloneArgs = ["clone", "--depth", "1"];
    if (ref) cloneArgs.push("--branch", ref);
    cloneArgs.push(parsed.repoUrl, checkoutDir);
    try {
      execFileSync("git", cloneArgs, { stdio: ["ignore", "pipe", "pipe"] });
      cloned = true;
    } catch (err) {
      rmSync(checkoutDir, { recursive: true, force: true });
      if (!ref) {
        const msg = err?.stderr ? String(err.stderr).trim().split("\n")[0] : err.message;
        emitError(
          `failed to clone ${parsed.repoUrl}: ${msg}`,
          "verify the repository URL is public or accessible to git",
          1,
          asJson
        );
      }
    }
  }

  // Commit SHA permalink or ref fallback
  if (!cloned && ref) {
    try {
      mkdirSync(checkoutDir, { recursive: true });
      execFileSync("git", ["init", "-q", checkoutDir], { stdio: ["ignore", "pipe", "pipe"] });
      execFileSync("git", ["-C", checkoutDir, "remote", "add", "origin", parsed.repoUrl], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      execFileSync("git", ["-C", checkoutDir, "fetch", "--depth", "1", "origin", ref], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      execFileSync("git", ["-C", checkoutDir, "checkout", "-q", "FETCH_HEAD"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      cloned = true;
    } catch {
      rmSync(checkoutDir, { recursive: true, force: true });
      try {
        execFileSync(
          "git",
          ["clone", "--filter=blob:none", "--no-checkout", parsed.repoUrl, checkoutDir],
          { stdio: ["ignore", "pipe", "pipe"] }
        );
        execFileSync("git", ["-C", checkoutDir, "checkout", "-q", ref], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        cloned = true;
      } catch (err2) {
        const msg = err2?.stderr ? String(err2.stderr).trim().split("\n")[0] : err2.message;
        emitError(
          `failed to checkout "${ref}" from ${parsed.repoUrl}: ${msg}`,
          "verify the repository URL and branch/tag/commit SHA exist",
          1,
          asJson
        );
      }
    }
  }

  const commit = execFileSync("git", ["-C", checkoutDir, "rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  return { checkoutDir, commit };
}

function updateAgentsSkillLockIfPresent(homeDir, name, repoUrl, subpath, commit, nowIso) {
  const lockFile = path.join(homeDir, ".agents", ".skill-lock.json");
  if (!existsSync(lockFile)) return;
  try {
    const json = JSON.parse(readFileSync(lockFile, "utf8"));
    if (json.skills && Object.hasOwn(json.skills, name)) {
      json.skills[name].sourceUrl = repoUrl;
      if (subpath) json.skills[name].skillPath = `${subpath.replace(/\/+$/, "")}/SKILL.md`;
      if (commit) json.skills[name].skillFolderHash = commit;
      json.skills[name].updatedAt = nowIso;
      writeJsonPretty(lockFile, json);
    }
  } catch {}
}

// --- Generated SKILL.md for `manage-skills` (Single Source of Truth per AXI §7) ---

export function generateManageSkillsDoc() {
  return [
    "---",
    "name: manage-skills",
    "description: Install, audit, update, or delete shared agent skills across all apps and remote containers whenever the user pastes a GitHub/skills.sh/SKILL.md URL or asks to add, check, update, or remove skills.",
    "---",
    "",
    "# Manage Shared Skills Across All Apps (`ak-skill`)",
    "",
    CLI_DESCRIPTION,
    "",
    "Whenever the user gives you a skill URL (`https://github.com/...`, `owner/repo`, `https://skills.sh/...`, or a raw `SKILL.md` link) in **any** app or remote agent, use `ak-skill` instead of copying files only into a local folder - `ak-skill` syncs the skill into `PeiSaiYong/agent-kit`, links all 4 local harnesses, bumps plugin versions, and pushes to GitHub so every remote agent and app receives it.",
    "",
    "## Bootstrap (if `~/.agent-kit` is not yet present in a fresh container)",
    "",
    "```bash",
    'if [ ! -f "$HOME/.agent-kit/scripts/ak-skill.mjs" ]; then',
    '  tmp_ak="$(mktemp)"',
    '  if curl -fsSL https://raw.githubusercontent.com/PeiSaiYong/agent-kit/main/install.sh -o "$tmp_ak"; then',
    '    sh "$tmp_ak" --all --best-effort; rc=$?',
    "  else",
    "    rc=$?",
    "  fi",
    '  rm -f "$tmp_ak"',
    '  (exit "$rc")',
    "fi",
    "```",
    "",
    "## Commands",
    "",
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs"` - Show live installed custom and external skills in TOON format.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" add <url-or-owner/repo> [--skill <name>] [--name <install-name>] --push [--sync-repos]` - Install a new skill from any URL, link all 4 harnesses, bump plugin manifests, push to `PeiSaiYong/agent-kit`, and optionally sync registered Git repos.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" check [--skill <name>]` - Check all tracked skills against live upstream GitHub commits.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" update [<name-or-url> | --all] [--force] --push [--sync-repos] [--sync-cloud]` - Pull newer upstream skill releases (automatically grouping sibling skills like `taste-skill` + `taste-copywriting` + `design-taste-frontend`), push to `PeiSaiYong/agent-kit`, and optionally publish updated Personal Plugins to OpenAI Codex Cloud.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" sync-cloud [taste-skill | my-skills | --all] [--dry-run]` - Package and publish Personal Plugins (`Taste Skill` and/or `My Skills`) to OpenAI Codex Cloud.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" remove <name>... --push [--sync-repos]` - Delete outdated or unwanted skills from `agent-kit` and all 5 local harness directories.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" sync-repos [<repo-path>...] [--skills <csv>] [--dry-run]` - Unify `.agents/skills`, `.claude/skills -> ../.agents/skills`, and legacy `.agent/skills` across Git repos while preserving unmanaged repo-specific skills.',
    '- `node "$HOME/.agent-kit/scripts/ak-skill.mjs" view <name> [--full]` - Inspect one skill and its `SKILL.md`.',
    "",
    "## Rules",
    "",
    "- Pass `--push` by default so GitHub (`PeiSaiYong/agent-kit`) stays the single source of truth across every laptop and cloud container (use `--no-push` only in unauthenticated sandboxes or dry tests).",
    "- Skills larger than 4 MB (like `design-taste-frontend`) are automatically registered in `external-skills.json` so `install.sh` sparse-clones them on every container without bloating git. `taste-skill` is bundled lightweight without its heavy `assets/` pack and hydrates assets on demand via `scripts/hydrate-assets.mjs`.",
    "- `sync-repos` tracks managed shared skills in `<canonical-skills-dir>/.agent-kit-managed.json` and never overwrites or deletes unmanaged repo-specific skills.",
    "- Always confirm with the user before running `remove` on existing skills unless they explicitly named the skills to delete.",
    "",
  ].join("\n");
}

// --- Subcommand Handlers ---

function printHelp(subcommand, kitDir, homeDir, asJson) {
  if (!subcommand) {
    writeOutput(
      {
        bin: collapseHome(CLI_PATH, homeDir),
        description: CLI_DESCRIPTION,
        commands: Object.fromEntries(
          Object.entries(SUBCOMMAND_SPECS).map(([k, v]) => [k, v.summary])
        ),
        globals: ALWAYS_ALLOWED_FLAGS,
      },
      asJson
    );
    return;
  }
  const spec = SUBCOMMAND_SPECS[subcommand];
  writeOutput(
    {
      command: subcommand,
      description: spec.summary,
      usage: spec.usage,
      flags: [...ALWAYS_ALLOWED_FLAGS, ...spec.flags].sort(),
      examples: spec.examples,
    },
    asJson
  );
}

function handleList(positionals, flags, kitDir, homeDir, asJson, includeHeader) {
  if (positionals.length > 0) {
    emitError(
      `unexpected positional argument "${positionals[0]}"${includeHeader ? "" : " for `list`"}`,
      includeHeader
        ? `valid commands: ${Object.keys(SUBCOMMAND_SPECS).join(", ")}`
        : SUBCOMMAND_SPECS.list.usage,
      2,
      asJson
    );
  }
  const kindFilter = flags.kind || "active";
  const validKinds = new Set(["active", "custom", "external", "pstack", "all"]);
  if (!validKinds.has(kindFilter)) {
    emitError(
      `invalid --kind "${kindFilter}"`,
      "valid --kind values: active (custom + external), custom, external, pstack, all",
      2,
      asJson
    );
  }
  const limit = flags.limit !== undefined ? Number.parseInt(flags.limit, 10) : 200;
  if (!Number.isInteger(limit) || limit <= 0) {
    emitError(`invalid --limit "${flags.limit}"`, "--limit must be a positive integer", 2, asJson);
  }

  const allowedFields = ["name", "kind", "source", "status", "commit", "updatedAt"];
  const fields = flags.fields
    ? flags.fields.split(",").map((s) => s.trim()).filter(Boolean)
    : ["name", "kind", "source", "status"];
  for (const f of fields) {
    if (!allowedFields.includes(f)) {
      emitError(
        `unknown field "${f}" in --fields`,
        `valid fields: ${allowedFields.join(",")}`,
        2,
        asJson
      );
    }
  }

  const allRows = collectInventory(kitDir, homeDir);
  const filtered = allRows.filter((r) => {
    if (kindFilter === "all") return true;
    if (kindFilter === "active") return r.kind === "custom" || r.kind === "external";
    return r.kind === kindFilter;
  });

  const pluginJson = readJsonIfExists(path.join(kitDir, "plugin.json"), { version: "0.15.52" });
  const out = {};
  if (includeHeader) {
    out.bin = collapseHome(CLI_PATH, homeDir);
    out.description = CLI_DESCRIPTION;
    out.version = pluginJson.version;
  }

  const customCount = allRows.filter((r) => r.kind === "custom").length;
  const externalCount = allRows.filter((r) => r.kind === "external").length;
  const pstackCount = allRows.filter((r) => r.kind === "pstack").length;
  out.summary = `${customCount} custom, ${externalCount} external, ${pstackCount} pstack`;

  if (filtered.length === 0) {
    out.skills = `0 matching skills found (filter: kind=${kindFilter})`;
    out.help = ["Run `ak-skill add <url> --push` to install a skill from GitHub or skills.sh"];
    writeOutput(out, asJson);
    return;
  }

  const sliced = filtered.slice(0, limit);
  out.count = `${sliced.length} of ${filtered.length} total`;
  out.skills = sliced.map((r) => {
    const projected = {};
    for (const f of fields) projected[f] = r[f];
    return projected;
  });

  const help = [
    "Run `ak-skill add <url> --push` to install and sync a new skill globally",
    "Run `ak-skill check` to detect outdated upstream skills",
    "Run `ak-skill remove <name> --push` to delete a skill everywhere",
  ];
  if (sliced.length < filtered.length) {
    help.unshift(`Run \`ak-skill list --kind ${kindFilter} --limit ${filtered.length}\` for all ${filtered.length} skills`);
  }
  out.help = help;
  writeOutput(out, asJson);
}

function handleView(positionals, flags, kitDir, homeDir, asJson) {
  if (positionals.length !== 1) {
    emitError("view requires exactly 1 skill name", SUBCOMMAND_SPECS.view.usage, 2, asJson);
  }
  const name = positionals[0];
  validateSkillName(name, asJson);

  const candidates = [
    { kind: "custom", path: path.join(kitDir, "custom-skills", name, "SKILL.md") },
    { kind: "external", path: path.join(homeDir, ".agents", "skills", name, "SKILL.md") },
    { kind: "pstack", path: path.join(kitDir, "skills", name, "SKILL.md") },
  ];
  const found = candidates.find((c) => existsSync(c.path));
  if (!found) {
    emitError(
      `skill "${name}" is not installed`,
      "Run `ak-skill list --kind all` to view installed skills",
      1,
      asJson
    );
  }

  const { customLockPath, externalPath } = getLockPaths(kitDir);
  const customLock = readJsonIfExists(customLockPath, { skills: {} });
  const externalReg = readJsonIfExists(externalPath, { skills: {} });
  const meta = customLock.skills?.[name] || externalReg.skills?.[name] || {};

  const linkedHarnesses = [];
  for (const hDir of getHarnessDirs(homeDir)) {
    if (existsSync(path.join(hDir, name, "SKILL.md"))) {
      linkedHarnesses.push(collapseHome(hDir, homeDir));
    }
  }

  const rawBody = readFileSync(found.path, "utf8");
  const isFull = Boolean(flags.full);
  const truncated = !isFull && rawBody.length > TRUNCATE_LIMIT;
  const body = truncated
    ? `${rawBody.slice(0, TRUNCATE_LIMIT)}\n... (truncated, ${rawBody.length} chars total)`
    : rawBody;

  const out = {
    skill: {
      name,
      kind: found.kind,
      path: collapseHome(found.path, homeDir),
      sourceUrl: meta.repoUrl || "bundled",
      ref: meta.ref || "-",
      subpath: meta.subpath || "-",
      commit: meta.commit || "-",
      updatedAt: meta.updatedAt || "-",
      harnesses: linkedHarnesses.join(" | ") || "none",
      body,
    },
  };
  if (truncated) {
    out.help = [`Run \`ak-skill view ${name} --full\` to see complete SKILL.md (${rawBody.length} chars)`];
  }
  writeOutput(out, asJson);
}

function sameLockMeta(a, b) {
  if (!a || !b) return false;
  return (
    (a.repoUrl || "") === (b.repoUrl || "") &&
    (a.kind || "") === (b.kind || "") &&
    (a.ref || "") === (b.ref || "") &&
    (a.subpath || "") === (b.subpath || "") &&
    (a.mode || "") === (b.mode || "") &&
    (a.commit || "") === (b.commit || "")
  );
}

function unlinkFromParentCompanions(externalReg, skillName) {
  let changed = false;
  for (const [parentName, parentMeta] of Object.entries(externalReg.skills ?? {})) {
    if (parentName === skillName) continue;
    if (Array.isArray(parentMeta.companions) && parentMeta.companions.includes(skillName)) {
      parentMeta.companions = parentMeta.companions.filter((c) => c !== skillName);
      changed = true;
    }
  }
  return changed;
}

async function handleAdd(positionals, flags, kitDir, homeDir, asJson) {
  if (positionals.length !== 1) {
    emitError("add requires exactly 1 URL or owner/repo argument", SUBCOMMAND_SPECS.add.usage, 2, asJson);
  }
  if (flags.push && flags["no-push"]) {
    emitError("cannot combine --push and --no-push", SUBCOMMAND_SPECS.add.usage, 2, asJson);
  }
  const doPush = Boolean(flags.push);
  if (doPush) verifyPushPreconditions(kitDir, asJson);

  const parsed = parseSkillSourceUrl(positionals[0], asJson);
  const filterSkill = flags.skill || parsed.impliedSkill || null;
  const overrideName = flags.name || null;
  if (overrideName) validateSkillName(overrideName, asJson);

  const pstackCore = getPstackCoreNames(kitDir);
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ak-skill-add-"));
  const nowIso = new Date().toISOString();

  try {
    const { customLockPath, externalPath } = getLockPaths(kitDir);
    const customLock = readJsonIfExists(customLockPath, { version: 1, skills: {} });
    const externalReg = readJsonIfExists(externalPath, { version: 1, skills: {} });

    // Phase 1: Stage and validate ALL candidates in tmpRoot before mutating any live files
    const stagedPlans = [];

    if (parsed.kind === "raw-md") {
      let res;
      try {
        res = await fetch(parsed.url);
      } catch (err) {
        emitError(`failed to fetch ${parsed.url}: ${err.message}`, SUBCOMMAND_SPECS.add.usage, 1, asJson);
      }
      if (!res.ok) {
        emitError(`HTTP ${res.status} fetching ${parsed.url}`, "verify the raw SKILL.md URL is public", 1, asJson);
      }
      const mdText = await res.text();
      const tmpMd = path.join(tmpRoot, "raw-SKILL.md");
      writeFileSync(tmpMd, mdText, "utf8");
      const skillName =
        overrideName ||
        parseFrontmatterName(tmpMd) ||
        path.basename(new URL(parsed.url).pathname, ".md").toLowerCase();
      validateSkillName(skillName, asJson);
      if (isPstackCoreSkill(pstackCore, skillName)) {
        emitError(
          `skill name "${skillName}" conflicts with a core pstack skill`,
          `re-run with \`--name custom-${skillName}\``,
          1,
          asJson
        );
      }
      assertHarnessDestinationsSafe(skillName, kitDir, homeDir, asJson);
      const stageDir = path.join(tmpRoot, "staging", skillName);
      mkdirSync(stageDir, { recursive: true });
      writeFileSync(path.join(stageDir, "SKILL.md"), mdText, "utf8");
      patchLangfuseMetricsPaginationIfPresent(stageDir);
      scanDirectoryForSecrets(stageDir, asJson);
      const bytes = dirSizeBytes(stageDir);
      const useExternal = Boolean(flags.external) || bytes > MAX_BUNDLED_SKILL_BYTES;
      const digest = sha256Hex(readFileSync(path.join(stageDir, "SKILL.md")));
      stagedPlans.push({
        name: skillName,
        stageDir,
        useExternal,
        treeHash: "",
        lockEntry: {
          repoUrl: parsed.url,
          kind: "raw-md",
          ref: "",
          subpath: "",
          mode: "raw-md",
          commit: digest,
          updatedAt: nowIso,
        },
      });
    } else {
      const { checkoutDir, commit } = cloneSourceRepo(parsed, tmpRoot, asJson);
      const checkoutReal = realpathSync(checkoutDir);
      const discovered = discoverSkillsInCheckout(
        checkoutDir,
        parsed.subpath,
        filterSkill,
        overrideName
      );
      if (discovered.length === 0) {
        const hint = filterSkill
          ? `no skill matching "${filterSkill}" found in ${positionals[0]}`
          : `no SKILL.md found in ${positionals[0]}`;
        emitError(hint, "pass a repository or subfolder containing SKILL.md", 1, asJson);
      }
      if (overrideName && discovered.length > 1) {
        emitError(
          `--name "${overrideName}" cannot be applied when ${discovered.length} skills match`,
          "narrow to a single skill with `--skill <source-skill-name> --name <install-name>`",
          2,
          asJson
        );
      }

      const stagingRoot = path.join(tmpRoot, "staging");
      for (const cand of discovered) {
        validateSkillName(cand.name, asJson);
        if (isPstackCoreSkill(pstackCore, cand.name)) {
          emitError(
            `skill "${cand.name}" conflicts with a core pstack skill`,
            `pass \`--skill ${cand.name} --name custom-${cand.name}\``,
            1,
            asJson
          );
        }
        assertHarnessDestinationsSafe(cand.name, kitDir, homeDir, asJson);
        const stageDir = materializeCandidateToStaging(
          cand,
          stagingRoot,
          checkoutDir,
          checkoutReal,
          asJson
        );
        const bytes = dirSizeBytes(stageDir);
        const useExternal = Boolean(flags.external) || bytes > MAX_BUNDLED_SKILL_BYTES;
        if (useExternal && parsed.kind === "local") {
          emitError(
            `skill "${cand.name}" is ${(bytes / (1024 * 1024)).toFixed(1)} MB and requires a remote git URL for external-skills.json`,
            "push the skill repo to GitHub first, then run `ak-skill add https://github.com/<owner>/<repo>`",
            1,
            asJson
          );
        }
        const treeHash =
          cand.mode === "dir" ? computeGitSubpathTreeHash(checkoutDir, cand.relSubpath || "") : "";
        stagedPlans.push({
          name: cand.name,
          stageDir,
          useExternal,
          treeHash,
          lockEntry: {
            repoUrl: parsed.kind === "local" ? "" : parsed.repoUrl,
            ref: parsed.kind === "local" ? "" : parsed.ref || "",
            subpath: cand.relSubpath || "",
            mode: cand.mode,
            commit: parsed.kind === "local" ? "" : commit,
            updatedAt: nowIso,
          },
        });
      }
    }

    // Phase 2: Apply validated staged plans & detect whether agent-kit state actually changed
    let kitChanged = false;
    const installed = [];

    for (const plan of stagedPlans) {
      if (unlinkFromParentCompanions(externalReg, plan.name)) {
        kitChanged = true;
      }
      const stageDigest = computeTreeDigest(plan.stageDir);

      if (plan.useExternal) {
        const extDst = path.join(homeDir, ".agents", "skills", plan.name);
        const prevExtMeta = externalReg.skills?.[plan.name];
        const prevExtDigest = computeTreeDigest(extDst);
        const extMetaDesired = {
          repoUrl: plan.lockEntry.repoUrl,
          kind: plan.lockEntry.kind || "",
          ref: plan.lockEntry.ref,
          subpath: plan.lockEntry.subpath,
          mode: plan.lockEntry.mode || "",
          commit: plan.lockEntry.commit,
          updatedAt: prevExtMeta?.updatedAt || nowIso,
        };
        const metaChanged =
          !sameLockMeta(prevExtMeta, extMetaDesired) || Boolean(customLock.skills?.[plan.name]);

        if (prevExtDigest !== stageDigest || readExternalCommitStamp(extDst) !== plan.lockEntry.commit) {
          rmSync(extDst, { recursive: true, force: true });
          mkdirSync(path.dirname(extDst), { recursive: true });
          cpSync(plan.stageDir, extDst, { recursive: true });
          writeExternalCommitStamp(extDst, plan.lockEntry.commit);
        }
        linkSkillAcrossHarnesses(extDst, plan.name, kitDir, homeDir);

        if (metaChanged) {
          const cleanExt = {
            repoUrl: extMetaDesired.repoUrl,
            ref: extMetaDesired.ref,
            subpath: extMetaDesired.subpath,
            mode: extMetaDesired.mode,
            commit: extMetaDesired.commit,
            updatedAt: nowIso,
          };
          if (extMetaDesired.kind) cleanExt.kind = extMetaDesired.kind;
          externalReg.skills[plan.name] = cleanExt;
          delete customLock.skills[plan.name];
          rmSync(path.join(kitDir, "custom-skills", plan.name), { recursive: true, force: true });
          rmSync(path.join(kitDir, "skills", plan.name), { recursive: true, force: true });
          rmSync(path.join(kitDir, "harness", "claude-code", "skills", plan.name), {
            recursive: true,
            force: true,
          });
          kitChanged = true;
        }
        installed.push({
          name: plan.name,
          storage: "external-skills",
          commit: plan.lockEntry.commit ? plan.lockEntry.commit.slice(0, 7) : "-",
        });
      } else {
        const dstDir = path.join(kitDir, "custom-skills", plan.name);
        const prevDigest = computeTreeDigest(dstDir);
        const prevMeta = customLock.skills?.[plan.name];
        const contentOrMetaChanged =
          prevDigest !== stageDigest ||
          !sameLockMeta(prevMeta, plan.lockEntry) ||
          Boolean(externalReg.skills?.[plan.name]);

        if (contentOrMetaChanged) {
          rmSync(dstDir, { recursive: true, force: true });
          mkdirSync(path.dirname(dstDir), { recursive: true });
          cpSync(plan.stageDir, dstDir, { recursive: true });
          customLock.skills[plan.name] = plan.lockEntry;
          delete externalReg.skills[plan.name];
          kitChanged = true;
        }
        mirrorCustomSkill(kitDir, plan.name);
        linkSkillAcrossHarnesses(dstDir, plan.name, kitDir, homeDir);
        updateAgentsSkillLockIfPresent(
          homeDir,
          plan.name,
          plan.lockEntry.repoUrl,
          plan.lockEntry.subpath,
          plan.treeHash || "",
          nowIso
        );
        installed.push({
          name: plan.name,
          storage: "custom-skills",
          commit: plan.lockEntry.commit ? plan.lockEntry.commit.slice(0, 7) : "-",
        });
      }
    }

    const currentVersion = readJsonIfExists(path.join(kitDir, "plugin.json"), { version: "0.15.52" }).version;
    let nextVersion = currentVersion;
    if (kitChanged) {
      writeJsonPretty(customLockPath, customLock);
      writeJsonPretty(externalPath, externalReg);
      nextVersion = bumpAllManifests(kitDir);
    }

    const namesCsv = installed.map((i) => i.name).join(", ");
    const scopedPaths = buildSkillScopedGitPaths(installed.map((i) => i.name));
    const gitRes = gitCommitAndPushScoped(
      kitDir,
      homeDir,
      scopedPaths,
      `feat(skills): add ${namesCsv} (v${nextVersion})`,
      doPush,
      asJson
    );

    const syncedRepos = flags["sync-repos"]
      ? syncRegisteredReposIfAny(kitDir, homeDir, asJson)
      : undefined;

    writeOutput(
      {
        action: kitChanged ? "added" : "already-installed (no-op)",
        version: nextVersion,
        pushed: gitRes.pushed,
        commit: gitRes.commit || "-",
        added: installed,
        ...(syncedRepos ? { syncedRepos } : {}),
        help: doPush
          ? [`Run \`ak-skill view ${installed[0].name}\` to inspect the installed skill`]
          : [`Run \`ak-skill add ${positionals[0]} --push\` to publish to remote agents`],
      },
      asJson
    );
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function handleCheck(positionals, flags, kitDir, asJson) {
  if (positionals.length > 0) {
    emitError("check takes no positional arguments (use --skill <name>)", SUBCOMMAND_SPECS.check.usage, 2, asJson);
  }
  const { customLockPath, externalPath } = getLockPaths(kitDir);
  const customLock = readJsonIfExists(customLockPath, { skills: {} });
  const externalReg = readJsonIfExists(externalPath, { skills: {} });
  const filterName = flags.skill || null;

  const entries = [];
  for (const [name, meta] of Object.entries(customLock.skills ?? {})) {
    if (!meta.repoUrl) continue;
    if (filterName && name !== filterName) continue;
    entries.push({
      name,
      kind: meta.kind === "raw-md" ? "raw-md" : "custom",
      repoUrl: meta.repoUrl,
      ref: meta.ref || "",
      commit: meta.commit || "",
    });
  }
  for (const [name, meta] of Object.entries(externalReg.skills ?? {})) {
    if (!meta.repoUrl) continue;
    if (filterName && name !== filterName) continue;
    entries.push({
      name,
      kind: meta.kind === "raw-md" ? "raw-md" : "external",
      displayKind: "external",
      repoUrl: meta.repoUrl,
      ref: meta.ref || "",
      commit: meta.commit || "",
    });
  }

  if (entries.length === 0) {
    writeOutput(
      {
        checked: filterName
          ? `0 tracked upstream entries matched --skill ${filterName}`
          : "0 upstream-tracked skills registered in custom-skills-lock.json",
      },
      asJson
    );
    return;
  }

  const remoteLookup = new Map();
  for (const e of entries) {
    const key = `${e.kind}::${e.repoUrl}::${e.ref}`;
    if (remoteLookup.has(key)) continue;
    if (e.kind === "raw-md") {
      try {
        const res = await fetch(e.repoUrl);
        if (!res.ok) {
          remoteLookup.set(key, "unreachable");
        } else {
          const text = await res.text();
          const tmpDir = mkdtempSync(path.join(os.tmpdir(), "ak-chk-md-"));
          try {
            writeFileSync(path.join(tmpDir, "SKILL.md"), text, "utf8");
            patchLangfuseMetricsPaginationIfPresent(tmpDir);
            remoteLookup.set(key, sha256Hex(readFileSync(path.join(tmpDir, "SKILL.md"))));
          } finally {
            rmSync(tmpDir, { recursive: true, force: true });
          }
        }
      } catch {
        remoteLookup.set(key, "unreachable");
      }
    } else {
      try {
        remoteLookup.set(key, getRemoteRefSha(e.repoUrl, e.ref) || "unreachable");
      } catch {
        remoteLookup.set(key, "unreachable");
      }
    }
  }

  let outdatedCount = 0;
  const results = entries.map((e) => {
    const key = `${e.kind}::${e.repoUrl}::${e.ref}`;
    const remote = remoteLookup.get(key) || "unreachable";
    let status = "up-to-date";
    if (remote === "unreachable") status = "unreachable";
    else if (!e.commit || e.commit !== remote) {
      status = "update-available";
      outdatedCount++;
    }
    return {
      name: e.name,
      kind: e.displayKind || e.kind,
      local: e.commit ? e.commit.slice(0, 7) : "unknown",
      remote: remote !== "unreachable" ? remote.slice(0, 7) : "unreachable",
      status,
    };
  });

  const out = {
    count: `${results.length} tracked (${outdatedCount} update-available)`,
    checks: results,
  };
  if (outdatedCount > 0) {
    out.help = ["Run `ak-skill update --all --push` to update all outdated skills and sync to GitHub"];
  }
  writeOutput(out, asJson);
}

function normalizeGitRepoKey(url) {
  return String(url || "")
    .trim()
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function resolveTasteAssetsForCloudPackage(tasteSrc, homeDir, stageRoot, asJson) {
  const hasAllCoreFiles = (dir) =>
    Boolean(dir) &&
    existsSync(dir) &&
    TASTE_CORE_26_REQUIRED_FILES.every((relFile) => existsSync(path.join(dir, relFile)));

  const candidates = [
    path.join(homeDir, ".agents", "skills", "design-taste-frontend", "assets"),
    path.join(homeDir, ".agents", "skills", "taste-skill", "assets"),
  ];
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    let resolved = c;
    try {
      resolved = realpathSync(c);
    } catch {}
    if (hasAllCoreFiles(resolved)) return resolved;
  }

  // Fallback on clean machines: run hydrate-assets.mjs inside a temporary copy to sparse-fetch pinned assets
  const hydrateScript = path.join(tasteSrc, "scripts", "hydrate-assets.mjs");
  if (existsSync(hydrateScript)) {
    const hydrateTmp = path.join(stageRoot, "hydrate-tmp");
    mkdirSync(path.join(hydrateTmp, "scripts"), { recursive: true });
    cpSync(hydrateScript, path.join(hydrateTmp, "scripts", "hydrate-assets.mjs"));
    try {
      execFileSync(process.execPath, [path.join(hydrateTmp, "scripts", "hydrate-assets.mjs"), "--json"], {
        env: { ...process.env, HOME: homeDir },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const hydratedLink = path.join(hydrateTmp, "assets");
      if (existsSync(hydratedLink)) {
        const resolved = realpathSync(hydratedLink);
        if (hasAllCoreFiles(resolved)) return resolved;
      }
    } catch {}
  }

  emitError(
    `missing required Taste Skill 2.6 core asset files (${TASTE_CORE_26_ASSET_SUBPATHS.join(", ")})`,
    "run `node ~/.agent-kit/custom-skills/taste-skill/scripts/hydrate-assets.mjs` or `ak-skill update taste-skill` with network access first",
    1,
    asJson
  );
}

function packageTasteCloudPlugin({ kitDir, homeDir, stageRoot, asJson }) {
  const tasteSrc = path.join(kitDir, "custom-skills", "taste-skill");
  if (!existsSync(path.join(tasteSrc, "SKILL.md"))) {
    emitError(
      "custom-skills/taste-skill/SKILL.md not found",
      "Run `ak-skill update taste-skill` first",
      1,
      asJson
    );
  }
  const { customLockPath } = getLockPaths(kitDir);
  const customLock = readJsonIfExists(customLockPath, { skills: {} });
  const version =
    customLock.skills?.["taste-skill"]?.upstreamVersion || detectUpstreamTasteVersion("", tasteSrc);

  const pkgDir = path.join(stageRoot, "taste-plugin");
  mkdirSync(path.join(pkgDir, ".codex-plugin"), { recursive: true });
  mkdirSync(path.join(pkgDir, "skills"), { recursive: true });

  const releaseStamp = `${version}-${Date.now().toString(36)}-${process.pid}`;
  writeJsonPretty(path.join(pkgDir, ".codex-plugin", "plugin.json"), {
    name: "taste-skill",
    version,
    description: `Taste Skill ${version} helps agents design and review original websites, landing pages, portfolios and working web dashboards.`,
    skills: "./skills",
    interface: {
      displayName: "Taste Skill",
      shortDescription: "Distinctive websites, portfolios and web dashboards.",
    },
  });
  writeJsonPretty(path.join(pkgDir, ".codex-plugin", "agent-kit-release.json"), {
    target: "taste-skill",
    upstreamVersion: version,
    stamp: releaseStamp,
  });

  copyCustomSkillClean(tasteSrc, path.join(pkgDir, "skills", "taste-skill"), { sanitizeEmDash: false });
  const copywritingSrc = path.join(kitDir, "custom-skills", "taste-copywriting");
  const includesCopywriting = existsSync(path.join(copywritingSrc, "SKILL.md"));
  if (includesCopywriting) {
    copyCustomSkillClean(copywritingSrc, path.join(pkgDir, "skills", "taste-copywriting"), {
      sanitizeEmDash: false,
    });
  }

  const assetsSource = resolveTasteAssetsForCloudPackage(tasteSrc, homeDir, stageRoot, asJson);
  const dstAssets = path.join(pkgDir, "skills", "taste-skill", "assets");
  let bundledCoreCount = 0;
  for (const relSub of TASTE_CORE_26_ASSET_SUBPATHS) {
    const srcSub = path.join(assetsSource, relSub);
    const dstSub = path.join(dstAssets, relSub);
    mkdirSync(path.dirname(dstSub), { recursive: true });
    cpSync(srcSub, dstSub, { recursive: true });
    bundledCoreCount++;
  }
  mkdirSync(dstAssets, { recursive: true });
  writeFileSync(path.join(dstAssets, ".taste-core-2.6"), `${version}\n`, "utf8");

  scanDirectoryForSecrets(pkgDir, asJson);

  const zipPath = path.join(stageRoot, `taste-skill-${version}.zip`);
  execFileSync("zip", ["-qr", zipPath, ".codex-plugin", "skills"], {
    cwd: pkgDir,
    stdio: ["ignore", "pipe", "pipe"],
  });

  return {
    target: "taste-skill",
    pluginId: TASTE_CLOUD_PLUGIN_ID,
    version,
    releaseStamp,
    zipPath,
    zipBytes: statSync(zipPath).size,
    includesCopywriting,
    coreAssetGroups: bundledCoreCount,
  };
}

function packageMySkillsCloudPlugin({ kitDir, stageRoot, asJson }) {
  const kitVersion = readJsonIfExists(path.join(kitDir, "plugin.json"), { version: "1.0.0" }).version;
  const pkgDir = path.join(stageRoot, "my-skills-plugin");
  mkdirSync(path.join(pkgDir, ".codex-plugin"), { recursive: true });
  const skillsDst = path.join(pkgDir, "skills");
  mkdirSync(skillsDst, { recursive: true });

  const customRoot = path.join(kitDir, "custom-skills");
  let skillCount = 0;
  if (existsSync(customRoot)) {
    for (const entry of readdirSync(customRoot).sort()) {
      if (entry === "taste-skill" || entry === "taste-copywriting") continue;
      const src = path.join(customRoot, entry);
      if (!existsSync(path.join(src, "SKILL.md"))) continue;
      copyCustomSkillClean(src, path.join(skillsDst, entry), { sanitizeEmDash: false });
      skillCount++;
    }
  }

  const releaseStamp = `${kitVersion}-${Date.now().toString(36)}-${process.pid}`;
  writeJsonPretty(path.join(pkgDir, ".codex-plugin", "plugin.json"), {
    name: "my-skills",
    version: kitVersion,
    description: `Shared custom agent skills from PeiSaiYong/agent-kit (v${kitVersion}).`,
    skills: "./skills",
    interface: {
      displayName: "My Skills",
      shortDescription: "Shared workflow and engineering skills from agent-kit",
    },
  });
  writeJsonPretty(path.join(pkgDir, ".codex-plugin", "agent-kit-release.json"), {
    target: "my-skills",
    upstreamVersion: kitVersion,
    stamp: releaseStamp,
  });

  scanDirectoryForSecrets(pkgDir, asJson);

  const zipPath = path.join(stageRoot, `my-skills-${kitVersion}.zip`);
  execFileSync("zip", ["-qr", zipPath, ".codex-plugin", "skills"], {
    cwd: pkgDir,
    stdio: ["ignore", "pipe", "pipe"],
  });

  return {
    target: "my-skills",
    pluginId: MY_SKILLS_CLOUD_PLUGIN_ID,
    version: kitVersion,
    releaseStamp,
    zipPath,
    zipBytes: statSync(zipPath).size,
    skillCount,
  };
}

export function verifyCodexCloudPublishOutput(out, expectedVersion, targetLabel, pluginId, asJson) {
  const escapedVersion = String(expectedVersion).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const markerRe = new RegExp(`^CLOUD_RELEASE_VERIFIED:(splugrel_[A-Za-z0-9]+):(${escapedVersion})\\r?$`, "m");
  const verified = String(out || "").match(markerRe);
  if (!verified) {
    const preview = String(out || "").trim().split("\n").slice(-5).join(" ").slice(0, 240);
    emitError(
      `Codex Cloud publish for ${targetLabel} (${pluginId}) did not return verified release marker for v${expectedVersion}${preview ? `: ${preview}` : ""}`,
      "check `codex` authentication and `plugin_creator` MCP permissions, then retry `ak-skill sync-cloud`",
      1,
      asJson
    );
  }
  return verified[1];
}

function publishCloudPluginViaCodex(pkg, kitDir, asJson) {
  const expectedToken = pkg.releaseStamp || pkg.version;
  const prompt = [
    `Use the plugin_creator MCP server to update plugin_id "${pkg.pluginId}" with archive "${pkg.zipPath}":`,
    `1) Call get_plugin_files on "${pkg.pluginId}" to get its current release_id and file list; compute any live paths under "skills/" that are NOT present in "${pkg.zipPath}".`,
    `2) Call update_plugin with plugin_id "${pkg.pluginId}", expected_release_id set to the current release_id, archive "${pkg.zipPath}", and delete_paths set to any retired paths (omit delete_paths if none).`,
    `3) Call get_plugin_files on "${pkg.pluginId}" reading ".codex-plugin/agent-kit-release.json" to verify its "stamp" field equals "${expectedToken}".`,
    `Only if update_plugin succeeded and stamp "${expectedToken}" is confirmed live, print the exact token CLOUD_RELEASE_VERIFIED:<new_splugrel_id>:${expectedToken} on its own line.`,
  ].join(" ");
  let out = "";
  try {
    out = execFileSync(
      "codex",
      ["exec", "-C", kitDir, "-c", 'model_reasoning_effort="low"', prompt],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 180000 }
    );
  } catch (err) {
    const msg = err?.stderr ? String(err.stderr).trim().split("\n").slice(-5).join(" ") : err.message;
    emitError(
      `failed to publish ${pkg.target} (${pkg.pluginId}) to Codex Cloud: ${msg}`,
      "ensure `codex` CLI is signed in with plugin_creator MCP enabled",
      1,
      asJson
    );
  }
  const releaseId = verifyCodexCloudPublishOutput(out, expectedToken, pkg.target, pkg.pluginId, asJson);
  return {
    target: pkg.target,
    pluginId: pkg.pluginId,
    version: pkg.version,
    zipBytes: pkg.zipBytes,
    releaseId,
  };
}

function selectCloudTargetsForSkills(skillNames, customLockSkills = {}, includeAll = false) {
  if (includeAll) return ["taste-skill", "my-skills"];
  const targets = [];
  if (skillNames.some((n) => n === "taste-skill" || n === "taste-copywriting" || n === "design-taste-frontend")) {
    targets.push("taste-skill");
  }
  if (
    skillNames.some(
      (n) =>
        n !== "taste-skill" &&
        n !== "taste-copywriting" &&
        n !== "design-taste-frontend" &&
        Boolean(customLockSkills && Object.hasOwn(customLockSkills, n))
    )
  ) {
    targets.push("my-skills");
  }
  return targets;
}

function runCloudPluginSync({ targets, dryRun, kitDir, homeDir, asJson }) {
  const stageRoot = mkdtempSync(path.join(os.tmpdir(), "ak-cloud-sync-"));
  try {
    const results = [];
    for (const t of targets) {
      const pkg =
        t === "taste-skill"
          ? packageTasteCloudPlugin({ kitDir, homeDir, stageRoot, asJson })
          : packageMySkillsCloudPlugin({ kitDir, stageRoot, asJson });
      if (dryRun) {
        results.push({
          target: pkg.target,
          pluginId: pkg.pluginId,
          version: pkg.version,
          zipBytes: pkg.zipBytes,
          ...(pkg.includesCopywriting !== undefined ? { includesCopywriting: pkg.includesCopywriting } : {}),
          ...(pkg.coreAssetGroups !== undefined ? { coreAssetGroups: pkg.coreAssetGroups } : {}),
          ...(pkg.skillCount !== undefined ? { skillCount: pkg.skillCount } : {}),
          releaseId: "dry-run",
        });
      } else {
        results.push(publishCloudPluginViaCodex(pkg, kitDir, asJson));
      }
    }
    return results;
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

function handleSyncCloud(positionals, flags, kitDir, homeDir, asJson) {
  const targetArg = positionals[0] || null;
  if (positionals.length > 1 || (targetArg && flags.all)) {
    emitError("specify either `taste-skill`, `my-skills`, or `--all`", SUBCOMMAND_SPECS["sync-cloud"].usage, 2, asJson);
  }
  let targets = ["taste-skill", "my-skills"];
  if (!flags.all && targetArg) {
    if (targetArg !== "taste-skill" && targetArg !== "my-skills") {
      emitError(
        `unknown cloud plugin target "${targetArg}"`,
        "valid targets: `taste-skill`, `my-skills`, or `--all`",
        2,
        asJson
      );
    }
    targets = [targetArg];
  } else if (!flags.all && !targetArg) {
    targets = ["taste-skill"];
  }

  const dryRun = Boolean(flags["dry-run"]);
  const plugins = runCloudPluginSync({ targets, dryRun, kitDir, homeDir, asJson });
  writeOutput(
    {
      action: dryRun ? "sync-cloud (dry-run)" : "synced-cloud",
      plugins,
    },
    asJson
  );
}

async function handleUpdate(positionals, flags, kitDir, homeDir, asJson) {
  if (flags.push && flags["no-push"]) {
    emitError("cannot combine --push and --no-push", SUBCOMMAND_SPECS.update.usage, 2, asJson);
  }
  const targetArg = positionals[0] || null;
  if (positionals.length > 1 || (targetArg && flags.all)) {
    emitError("specify either a single `<name-or-url>` or `--all`", SUBCOMMAND_SPECS.update.usage, 2, asJson);
  }
  if (!targetArg && !flags.all) {
    emitError("pass `<name-or-url>` or `--all` to `ak-skill update`", SUBCOMMAND_SPECS.update.usage, 2, asJson);
  }

  const doPush = Boolean(flags.push);
  if (doPush) verifyPushPreconditions(kitDir, asJson);

  const force = Boolean(flags.force);
  const { customLockPath, externalPath } = getLockPaths(kitDir);
  const customLock = readJsonIfExists(customLockPath, { version: 1, skills: {} });
  const externalReg = readJsonIfExists(externalPath, { version: 1, skills: {} });

  let targetName = targetArg;
  let targetRepoKey = "";
  let targetRefOverride = "";
  let targetRefKind = "";
  if (targetArg && (targetArg.includes("/") || targetArg.startsWith("https://"))) {
    const parsedTarget = parseSkillSourceUrl(targetArg, asJson);
    if (parsedTarget.kind === "raw-md") {
      targetRepoKey = parsedTarget.url.toLowerCase();
    } else if (parsedTarget.repoUrl) {
      targetRepoKey = normalizeGitRepoKey(parsedTarget.repoUrl);
      targetRefOverride = parsedTarget.ref || "";
      targetRefKind = parsedTarget.refKind || "";
    }
    targetName = null;
  } else if (targetName === "taste-skill" || targetName === "design-taste-frontend" || targetName === "taste-copywriting") {
    // Keep all Leonxlnx/taste-skill sibling skills in lockstep whenever any member is updated
    const memberMeta = customLock.skills?.[targetName] || externalReg.skills?.[targetName];
    if (memberMeta?.repoUrl && /Leonxlnx\/taste-skill/i.test(memberMeta.repoUrl)) {
      targetRepoKey = normalizeGitRepoKey(memberMeta.repoUrl);
      targetName = null;
    }
  }

  const matchesTarget = (name, meta) => {
    if (flags.all) return true;
    if (targetRepoKey) {
      return normalizeGitRepoKey(meta.repoUrl) === targetRepoKey || String(meta.repoUrl || "").toLowerCase() === targetRepoKey;
    }
    return name === targetName;
  };

  const workItems = [];
  for (const [name, meta] of Object.entries(customLock.skills ?? {})) {
    if (!meta.repoUrl) continue;
    if (!matchesTarget(name, meta)) continue;
    workItems.push({ name, storage: "custom", isRawMd: meta.kind === "raw-md", meta });
  }
  for (const [name, meta] of Object.entries(externalReg.skills ?? {})) {
    if (!meta.repoUrl) continue;
    if (!matchesTarget(name, meta)) continue;
    workItems.push({ name, storage: "external", isRawMd: meta.kind === "raw-md", meta });
  }

  if (workItems.length === 0) {
    emitError(
      targetArg ? `skill "${targetArg}" has no tracked upstream repository` : "0 tracked upstream skills to update",
      "Run `ak-skill check` to see tracked skills",
      1,
      asJson
    );
  }

  const pendingPushScope = flags.all ? null : workItems.map((w) => w.name);
  if (doPush) {
    assertNoOutOfScopeAheadCommits(kitDir, pendingPushScope, asJson);
  }

  const skipped = [];
  const stagedUpdates = [];
  const nowIso = new Date().toISOString();
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ak-skill-upd-"));

  try {
    // PHASE 1: Fetch, clone, validate, and stage EVERY update inside tmpRoot before touching live files
    const isCustomLocalCurrent = (name) => {
      const kitSkillDir = path.join(kitDir, "custom-skills", name);
      if (!existsSync(path.join(kitSkillDir, "SKILL.md"))) return false;
      const agentsSkillDir = path.join(homeDir, ".agents", "skills", name);
      if (!existsSync(path.join(agentsSkillDir, "SKILL.md"))) return false;
      const kitDigest = computeTreeDigest(kitSkillDir);
      if (!kitDigest || computeTreeDigest(agentsSkillDir) !== kitDigest) return false;
      const expectedStamp = `custom:${kitDigest.slice(0, 16)}`;
      if (readExternalCommitStamp(agentsSkillDir) !== expectedStamp) return false;
      return getHarnessDirs(homeDir).every((hDir) => existsSync(path.join(hDir, name, "SKILL.md")));
    };

    for (const it of workItems.filter((w) => w.isRawMd)) {
      const prevCommit = it.meta.commit || "";
      let res;
      try {
        res = await fetch(it.meta.repoUrl);
      } catch (err) {
        emitError(`failed to reach upstream ${it.meta.repoUrl}: ${err.message}`, SUBCOMMAND_SPECS.update.usage, 1, asJson);
      }
      if (!res.ok) {
        emitError(`HTTP ${res.status} fetching ${it.meta.repoUrl}`, SUBCOMMAND_SPECS.update.usage, 1, asJson);
      }
      const mdText = await res.text();
      const stageDir = path.join(tmpRoot, "raw-stage", it.name);
      mkdirSync(stageDir, { recursive: true });
      writeFileSync(path.join(stageDir, "SKILL.md"), mdText, "utf8");
      patchLangfuseMetricsPaginationIfPresent(stageDir);
      scanDirectoryForSecrets(stageDir, asJson);
      const nextDigest = sha256Hex(readFileSync(path.join(stageDir, "SKILL.md")));
      const bytes = dirSizeBytes(stageDir);
      const targetExternal = it.storage === "external" || bytes > MAX_BUNDLED_SKILL_BYTES;

      const curAlive = targetExternal
        ? existsSync(path.join(homeDir, ".agents", "skills", it.name, "SKILL.md")) &&
          readExternalCommitStamp(path.join(homeDir, ".agents", "skills", it.name)) === nextDigest
        : isCustomLocalCurrent(it.name);

      if (!force && prevCommit === nextDigest && (targetExternal === (it.storage === "external"))) {
        if (curAlive) {
          skipped.push(it.name);
          continue;
        }
        if (!targetExternal && existsSync(path.join(kitDir, "custom-skills", it.name, "SKILL.md"))) {
          assertHarnessDestinationsSafe(it.name, kitDir, homeDir, asJson);
          stagedUpdates.push({
            type: "repair-local-custom",
            name: it.name,
            commit: nextDigest,
          });
          continue;
        }
      }
      assertHarnessDestinationsSafe(it.name, kitDir, homeDir, asJson);
      stagedUpdates.push({
        type: "raw-md",
        name: it.name,
        targetExternal,
        stageDir,
        repoUrl: it.meta.repoUrl,
        prevCommit,
        commit: nextDigest,
      });
    }

    const byRepoRef = new Map();
    for (const item of workItems.filter((w) => !w.isRawMd)) {
      const effRef = targetRefOverride || item.meta.ref || "";
      const effRefKind = targetRefOverride ? targetRefKind : "";
      const key = `${item.meta.repoUrl}::${effRefKind}::${effRef}`;
      if (!byRepoRef.has(key)) byRepoRef.set(key, []);
      byRepoRef.set(key, [...byRepoRef.get(key), { ...item, effectiveRef: effRef, effectiveRefKind: effRefKind }]);
    }

    const isExternalLocalCurrent = (it, expectedCommit) => {
      const allNames = [it.name, ...(it.meta.companions ?? [])];
      return allNames.every((n) => {
        const dir = path.join(homeDir, ".agents", "skills", n);
        return (
          existsSync(path.join(dir, "SKILL.md")) &&
          readExternalCommitStamp(dir) === expectedCommit &&
          getHarnessDirs(homeDir).every((hDir) => existsSync(path.join(hDir, n, "SKILL.md")))
        );
      });
    };

    let idx = 0;
    for (const [, items] of byRepoRef.entries()) {
      const repoUrl = items[0].meta.repoUrl;
      const ref = items[0].effectiveRef || "";
      const refKind = items[0].effectiveRefKind || "";
      let remoteHead;
      try {
        remoteHead = getRemoteRefSha(repoUrl, ref, refKind);
      } catch (err) {
        const msg = err?.stderr ? String(err.stderr).trim().split("\n")[0] : err.message;
        emitError(
          `failed to reach upstream ${repoUrl}: ${msg}`,
          "verify network connectivity and upstream repository URL",
          1,
          asJson
        );
      }
      if (!remoteHead) {
        emitError(
          `upstream ref "${ref || "HEAD"}" not found in ${repoUrl}`,
          "verify the tracked branch or tag still exists upstream",
          1,
          asJson
        );
      }

      const itemsNeedingClone = [];
      for (const it of items) {
        const prevCommit = it.meta.commit || "";
        if (!force && prevCommit === remoteHead) {
          if (it.storage === "external") {
            if (isExternalLocalCurrent(it, remoteHead)) {
              skipped.push(it.name);
              continue;
            }
          } else {
            if (isCustomLocalCurrent(it.name)) {
              skipped.push(it.name);
              continue;
            }
            if (existsSync(path.join(kitDir, "custom-skills", it.name, "SKILL.md"))) {
              assertHarnessDestinationsSafe(it.name, kitDir, homeDir, asJson);
              stagedUpdates.push({
                type: "repair-local-custom",
                name: it.name,
                commit: remoteHead,
              });
              continue;
            }
          }
        }
        itemsNeedingClone.push(it);
      }

      if (itemsNeedingClone.length === 0) {
        continue;
      }

      const repoTmp = path.join(tmpRoot, `r-${idx++}`);
      mkdirSync(repoTmp, { recursive: true });
      const { checkoutDir, commit } = cloneSourceRepo(
        { kind: "git", repoUrl, ref: ref || null, refKind },
        repoTmp,
        asJson
      );
      const checkoutReal = realpathSync(checkoutDir);
      const stagingRoot = path.join(repoTmp, "staging");

      for (const it of itemsNeedingClone) {
        const prevCommit = it.meta.commit || "";

        if (it.storage === "external") {
          const namesToSync = [
            { name: it.name, sub: it.meta.subpath },
            ...(it.meta.companions ?? []).map((c) => ({
              name: c,
              sub: `${it.meta.companionRoot || "skills"}/${c}`,
            })),
          ];
          const stagedExt = [];
          for (const entry of namesToSync) {
            assertHarnessDestinationsSafe(entry.name, kitDir, homeDir, asJson);
            const cands = discoverSkillsInCheckout(checkoutDir, entry.sub, null, entry.name);
            if (cands.length === 0) {
              emitError(
                `upstream ${repoUrl} no longer contains subpath "${entry.sub}" for external skill "${entry.name}"`,
                `Run \`ak-skill remove ${entry.name} --push\` if it was retired upstream`,
                1,
                asJson
              );
            }
            const stageDir = materializeCandidateToStaging(
              cands[0],
              stagingRoot,
              checkoutDir,
              checkoutReal,
              asJson
            );
            stagedExt.push({ name: entry.name, stageDir });
          }
          stagedUpdates.push({
            type: "git-external",
            name: it.name,
            stagedExt,
            prevCommit,
            commit,
          });
        } else {
          assertHarnessDestinationsSafe(it.name, kitDir, homeDir, asJson);
          const cands = discoverSkillsInCheckout(checkoutDir, it.meta.subpath || "", null, it.name);
          if (cands.length === 0) {
            emitError(
              `upstream ${repoUrl} no longer contains subpath "${it.meta.subpath}" for "${it.name}"`,
              `Run \`ak-skill remove ${it.name} --push\` if the skill was retired upstream`,
              1,
              asJson
            );
          }
          const isLightweight = Boolean(it.meta.bundledLightweight);
          const stageDir = materializeCandidateToStaging(
            cands[0],
            stagingRoot,
            checkoutDir,
            checkoutReal,
            asJson,
            {
              excludeTopDirs: it.meta.excludeTopDirs,
              bundledLightweight: isLightweight,
              commit,
            }
          );
          const bytes = dirSizeBytes(stageDir);
          const upstreamVersion =
            isLightweight && it.name === "taste-skill"
              ? detectUpstreamTasteVersion(checkoutDir, stageDir)
              : "";
          const treeHash =
            cands[0].mode === "dir"
              ? computeGitSubpathTreeHash(checkoutDir, it.meta.subpath || "")
              : "";
          const targetExternal = isLightweight
            ? bytes > MAX_LIGHTWEIGHT_BUNDLED_BYTES
            : bytes > MAX_BUNDLED_SKILL_BYTES;
          stagedUpdates.push({
            type: "git-custom",
            name: it.name,
            targetExternal,
            stageDir,
            repoUrl,
            ref,
            subpath: it.meta.subpath || "",
            mode: cands[0].mode,
            upstreamVersion,
            treeHash,
            prevCommit,
            commit,
          });
        }
      }
    }

    // PHASE 2: All upstream fetches & validations succeeded — apply atomically
    const updated = [];
    const touchedSkillNames = [];
    let kitChanged = false;

    for (const op of stagedUpdates) {
      if (op.type === "repair-local-custom") {
        const dstDir = path.join(kitDir, "custom-skills", op.name);
        linkSkillAcrossHarnesses(dstDir, op.name, kitDir, homeDir);
        updated.push({
          name: op.name,
          kind: "custom",
          from: op.commit ? op.commit.slice(0, 7) : "local",
          to: op.commit ? op.commit.slice(0, 7) : "local",
        });
      } else if (op.type === "raw-md") {
        if (op.targetExternal) {
          const extDst = path.join(homeDir, ".agents", "skills", op.name);
          rmSync(extDst, { recursive: true, force: true });
          mkdirSync(path.dirname(extDst), { recursive: true });
          cpSync(op.stageDir, extDst, { recursive: true });
          writeExternalCommitStamp(extDst, op.commit);
          linkSkillAcrossHarnesses(extDst, op.name, kitDir, homeDir);
          externalReg.skills[op.name] = {
            repoUrl: op.repoUrl,
            kind: "raw-md",
            ref: "",
            subpath: "",
            mode: "raw-md",
            commit: op.commit,
            updatedAt: nowIso,
          };
          delete customLock.skills[op.name];
          rmSync(path.join(kitDir, "custom-skills", op.name), { recursive: true, force: true });
          rmSync(path.join(kitDir, "skills", op.name), { recursive: true, force: true });
          rmSync(path.join(kitDir, "harness", "claude-code", "skills", op.name), {
            recursive: true,
            force: true,
          });
        } else {
          const dstDir = path.join(kitDir, "custom-skills", op.name);
          rmSync(dstDir, { recursive: true, force: true });
          mkdirSync(path.dirname(dstDir), { recursive: true });
          cpSync(op.stageDir, dstDir, { recursive: true });
          mirrorCustomSkill(kitDir, op.name);
          linkSkillAcrossHarnesses(dstDir, op.name, kitDir, homeDir);
          customLock.skills[op.name].commit = op.commit;
          if (op.upstreamVersion) {
            customLock.skills[op.name].upstreamVersion = op.upstreamVersion;
          }
          customLock.skills[op.name].updatedAt = nowIso;
        }
        kitChanged = true;
        touchedSkillNames.push(op.name);
        updated.push({
          name: op.name,
          kind: op.targetExternal ? "external" : "raw-md",
          from: op.prevCommit ? op.prevCommit.slice(0, 7) : "none",
          to: op.commit.slice(0, 7),
        });
      } else if (op.type === "git-external") {
        for (const stExt of op.stagedExt) {
          const extDst = path.join(homeDir, ".agents", "skills", stExt.name);
          rmSync(extDst, { recursive: true, force: true });
          mkdirSync(path.dirname(extDst), { recursive: true });
          cpSync(stExt.stageDir, extDst, { recursive: true });
          writeExternalCommitStamp(extDst, op.commit);
          linkSkillAcrossHarnesses(extDst, stExt.name, kitDir, homeDir);
        }
        if (op.prevCommit !== op.commit) {
          externalReg.skills[op.name].commit = op.commit;
          externalReg.skills[op.name].updatedAt = nowIso;
          kitChanged = true;
        }
        touchedSkillNames.push(op.name);
        updated.push({
          name: op.name,
          kind: "external",
          from: op.prevCommit ? op.prevCommit.slice(0, 7) : "none",
          to: op.commit.slice(0, 7),
        });
      } else {
        if (op.targetExternal) {
          const extDst = path.join(homeDir, ".agents", "skills", op.name);
          rmSync(extDst, { recursive: true, force: true });
          mkdirSync(path.dirname(extDst), { recursive: true });
          cpSync(op.stageDir, extDst, { recursive: true });
          writeExternalCommitStamp(extDst, op.commit);
          linkSkillAcrossHarnesses(extDst, op.name, kitDir, homeDir);
          externalReg.skills[op.name] = {
            repoUrl: op.repoUrl,
            ref: op.ref,
            subpath: op.subpath,
            mode: op.mode,
            commit: op.commit,
            updatedAt: nowIso,
          };
          delete customLock.skills[op.name];
          rmSync(path.join(kitDir, "custom-skills", op.name), { recursive: true, force: true });
          rmSync(path.join(kitDir, "skills", op.name), { recursive: true, force: true });
          rmSync(path.join(kitDir, "harness", "claude-code", "skills", op.name), {
            recursive: true,
            force: true,
          });
          kitChanged = true;
          touchedSkillNames.push(op.name);
          updated.push({
            name: op.name,
            kind: "external",
            from: op.prevCommit ? op.prevCommit.slice(0, 7) : "none",
            to: op.commit.slice(0, 7),
          });
        } else {
          const dstDir = path.join(kitDir, "custom-skills", op.name);
          const prevKitDigest = computeTreeDigest(dstDir);
          const nextStageDigest = computeTreeDigest(op.stageDir);
          const prevLockMeta = customLock.skills[op.name] || {};
          const lockDiffers =
            prevLockMeta.commit !== op.commit ||
            (op.upstreamVersion && prevLockMeta.upstreamVersion !== op.upstreamVersion);
          if (prevKitDigest !== nextStageDigest || lockDiffers) {
            rmSync(dstDir, { recursive: true, force: true });
            mkdirSync(path.dirname(dstDir), { recursive: true });
            cpSync(op.stageDir, dstDir, { recursive: true });
            mirrorCustomSkill(kitDir, op.name);
            customLock.skills[op.name].commit = op.commit;
            if (op.upstreamVersion) {
              customLock.skills[op.name].upstreamVersion = op.upstreamVersion;
            }
            customLock.skills[op.name].updatedAt = nowIso;
            kitChanged = true;
          }
          linkSkillAcrossHarnesses(dstDir, op.name, kitDir, homeDir);
          updateAgentsSkillLockIfPresent(
            homeDir,
            op.name,
            op.repoUrl,
            op.subpath,
            op.treeHash || "",
            nowIso
          );
          touchedSkillNames.push(op.name);
          updated.push({
            name: op.name,
            kind: "custom",
            from: op.prevCommit ? op.prevCommit.slice(0, 7) : "none",
            to: op.commit.slice(0, 7),
          });
        }
      }
    }

    // Ensure ~/.agents/skills/taste-skill/assets points to freshly updated design-taste-frontend/assets regardless of order
    const agentsTasteDir = path.join(homeDir, ".agents", "skills", "taste-skill");
    if (existsSync(path.join(agentsTasteDir, "SKILL.md"))) {
      maybeHydrateTasteAssetsInDir(
        agentsTasteDir,
        homeDir,
        kitDir,
        externalReg.skills?.["design-taste-frontend"]?.commit || ""
      );
    }

    if (updated.length === 0) {
      const syncedRepos = flags["sync-repos"]
        ? syncRegisteredReposIfAny(kitDir, homeDir, asJson)
        : undefined;
      const cloudSynced = flags["sync-cloud"]
        ? runCloudPluginSync({
            targets: selectCloudTargetsForSkills(
              workItems.map((w) => w.name),
              customLock.skills,
              Boolean(flags.all)
            ),
            dryRun: false,
            kitDir,
            homeDir,
            asJson,
          })
        : undefined;
      if (doPush && hasPendingManagedSkillPush(kitDir, pendingPushScope)) {
        const gitRes = gitCommitAndPushScoped(
          kitDir,
          homeDir,
          [],
          "chore(skills): push pending updates",
          true,
          asJson,
          pendingPushScope
        );
        writeOutput(
          {
            status: `all ${skipped.length} tracked skills are already up to date; pushed pending commit ${gitRes.commit} to origin/main`,
            pushed: gitRes.pushed,
            commit: gitRes.commit || "-",
            ...(syncedRepos ? { syncedRepos } : {}),
            ...(cloudSynced ? { cloudPlugins: cloudSynced } : {}),
          },
          asJson
        );
        return;
      }
      writeOutput(
        {
          status: `all ${skipped.length} tracked skills are already up to date (no-op)`,
          ...(syncedRepos ? { syncedRepos } : {}),
          ...(cloudSynced ? { cloudPlugins: cloudSynced } : {}),
        },
        asJson
      );
      return;
    }

    let nextVersion = readJsonIfExists(path.join(kitDir, "plugin.json"), { version: "0.15.52" }).version;
    if (kitChanged) {
      writeJsonPretty(customLockPath, customLock);
      writeJsonPretty(externalPath, externalReg);
      nextVersion = bumpAllManifests(kitDir);
    }
    const namesCsv = updated.map((u) => u.name).join(", ");
    const scopedPaths = buildSkillScopedGitPaths(touchedSkillNames);
    const gitRes = gitCommitAndPushScoped(
      kitDir,
      homeDir,
      scopedPaths,
      `chore(skills): update ${namesCsv} (v${nextVersion})`,
      doPush,
      asJson,
      pendingPushScope
    );

    const syncedRepos = flags["sync-repos"]
      ? syncRegisteredReposIfAny(kitDir, homeDir, asJson)
      : undefined;
    const cloudSynced = flags["sync-cloud"]
      ? runCloudPluginSync({
          targets: selectCloudTargetsForSkills(touchedSkillNames, customLock.skills, Boolean(flags.all)),
          dryRun: false,
          kitDir,
          homeDir,
          asJson,
        })
      : undefined;

    writeOutput(
      {
        action: "updated",
        version: nextVersion,
        pushed: gitRes.pushed,
        commit: gitRes.commit || "-",
        count: `${updated.length} updated, ${skipped.length} unchanged`,
        updated,
        ...(syncedRepos ? { syncedRepos } : {}),
        ...(cloudSynced ? { cloudPlugins: cloudSynced } : {}),
      },
      asJson
    );
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

function handleRemove(positionals, flags, kitDir, homeDir, asJson) {
  if (positionals.length === 0) {
    emitError("remove requires at least 1 skill name", SUBCOMMAND_SPECS.remove.usage, 2, asJson);
  }
  if (flags.push && flags["no-push"]) {
    emitError("cannot combine --push and --no-push", SUBCOMMAND_SPECS.remove.usage, 2, asJson);
  }
  const doPush = Boolean(flags.push);
  if (doPush) verifyPushPreconditions(kitDir, asJson);

  const pstackCore = getPstackCoreNames(kitDir);

  // Pre-flight validate EVERY requested name (case-insensitively against core pstack skills!) before deleting anything
  for (const name of positionals) {
    validateSkillName(name, asJson);
    if (isPstackCoreSkill(pstackCore, name)) {
      emitError(
        `refusing to delete core upstream pstack skill "${name}"`,
        "only custom, external, or local skills can be removed",
        1,
        asJson
      );
    }
  }

  const { customLockPath, externalPath } = getLockPaths(kitDir);
  const customLock = readJsonIfExists(customLockPath, { version: 1, skills: {} });
  const externalReg = readJsonIfExists(externalPath, { version: 1, skills: {} });
  const agentsSkillLockFile = path.join(homeDir, ".agents", ".skill-lock.json");
  const agentsSkillLock = readJsonIfExists(agentsSkillLockFile, null);

  let kitTouched = false;
  let agentsLockTouched = false;
  const touchedSkillNames = [];
  const results = [];

  for (const name of positionals) {
    let removedLocations = 0;
    const extEntry = externalReg.skills?.[name];
    const namesToPurge = [name, ...(extEntry?.companions ?? [])];

    // Also unlink from any parent external entry's companions array if removed individually
    for (const [, parentMeta] of Object.entries(externalReg.skills ?? {})) {
      if (Array.isArray(parentMeta.companions) && parentMeta.companions.includes(name)) {
        parentMeta.companions = parentMeta.companions.filter((c) => c !== name);
        kitTouched = true;
        removedLocations++;
      }
    }

    for (const target of namesToPurge) {
      touchedSkillNames.push(target);
      for (const kitSub of [
        path.join(kitDir, "custom-skills", target),
        path.join(kitDir, "skills", target),
        path.join(kitDir, "harness", "claude-code", "skills", target),
      ]) {
        if (existsSync(kitSub)) {
          rmSync(kitSub, { recursive: true, force: true });
          removedLocations++;
          kitTouched = true;
        }
      }
      if (customLock.skills && Object.hasOwn(customLock.skills, target)) {
        delete customLock.skills[target];
        kitTouched = true;
      }
      if (externalReg.skills && Object.hasOwn(externalReg.skills, target)) {
        delete externalReg.skills[target];
        kitTouched = true;
      }
      if (agentsSkillLock?.skills && Object.hasOwn(agentsSkillLock.skills, target)) {
        delete agentsSkillLock.skills[target];
        agentsLockTouched = true;
      }
      for (const hDir of getHarnessDirs(homeDir)) {
        const dst = path.join(hDir, target);
        let existsAny = false;
        try {
          lstatSync(dst);
          existsAny = true;
        } catch {}
        if (existsAny) {
          rmSync(dst, { recursive: true, force: true });
          removedLocations++;
        }
      }
    }

    results.push({
      name,
      status: removedLocations > 0 ? "removed" : "already-absent (no-op)",
      locationsCleared: removedLocations,
    });
  }

  if (agentsLockTouched && agentsSkillLock) {
    writeJsonPretty(agentsSkillLockFile, agentsSkillLock);
  }

  let nextVersion = readJsonIfExists(path.join(kitDir, "plugin.json"), { version: "0.15.52" }).version;
  if (kitTouched) {
    writeJsonPretty(customLockPath, customLock);
    writeJsonPretty(externalPath, externalReg);
    nextVersion = bumpAllManifests(kitDir);
  }

  const removedKitNames = results
    .filter((r) => r.status === "removed")
    .map((r) => r.name)
    .slice(0, 6)
    .join(", ");
  const scopedPaths = buildSkillScopedGitPaths(touchedSkillNames);
  const gitRes = gitCommitAndPushScoped(
    kitDir,
    homeDir,
    scopedPaths,
    `chore(skills): remove ${removedKitNames || "retired skills"} (v${nextVersion})`,
    doPush && (kitTouched || hasPendingManagedSkillPush(kitDir)),
    asJson
  );

  const syncedRepos = flags["sync-repos"]
    ? syncRegisteredReposIfAny(kitDir, homeDir, asJson)
    : undefined;

  writeOutput(
    {
      action: "removed",
      version: nextVersion,
      kitChanged: kitTouched,
      pushed: gitRes.pushed,
      commit: gitRes.commit || "-",
      results,
      ...(syncedRepos ? { syncedRepos } : {}),
    },
    asJson
  );
}

// --- Cross-Repo 4-App Skill Directory Protocol Unification (`sync-repos`) ---

function getRepoRegistryPath(homeDir) {
  return path.join(homeDir, ".agents", ".agent-kit-repos.json");
}

function loadRegisteredRepos(homeDir) {
  const reg = readJsonIfExists(getRepoRegistryPath(homeDir), { version: 1, repos: [] });
  return Array.isArray(reg.repos) ? reg.repos.filter((p) => typeof p === "string" && p.trim()) : [];
}

function registerSyncedRepoIfPersistent(homeDir, repoReal) {
  const tmpReal = (() => {
    try {
      return realpathSync(os.tmpdir());
    } catch {
      return os.tmpdir();
    }
  })();
  if (repoReal === tmpReal || repoReal.startsWith(`${tmpReal}${path.sep}`)) return;
  const gitEntry = path.join(repoReal, ".git");
  try {
    // Only register main checkouts (.git is a directory), never temporary git worktrees (.git is a file)
    if (!lstatSync(gitEntry).isDirectory()) return;
  } catch {
    return;
  }
  const existing = new Set(loadRegisteredRepos(homeDir));
  if (existing.has(repoReal)) return;
  existing.add(repoReal);
  writeJsonPretty(getRepoRegistryPath(homeDir), {
    version: 1,
    repos: [...existing].sort(),
  });
}

function resolveCanonicalRepoSkillsDir(repoReal, asJson) {
  const agentsDir = path.join(repoReal, ".agents");
  let agentsDirLst = null;
  try {
    agentsDirLst = lstatSync(agentsDir);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  if (agentsDirLst) {
    if (agentsDirLst.isSymbolicLink()) {
      assertInsideRepoBoundary(agentsDir, repoReal, ".agents", asJson);
    } else if (!agentsDirLst.isDirectory()) {
      emitError(
        `${agentsDir} exists and is not a directory`,
        "remove or rename the conflicting file at .agents",
        1,
        asJson
      );
    }
  }

  const agentsSkillsPath = path.join(repoReal, ".agents", "skills");
  let lst = null;
  try {
    lst = lstatSync(agentsSkillsPath);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  if (lst && lst.isSymbolicLink()) {
    const targetReal = assertInsideRepoBoundary(agentsSkillsPath, repoReal, ".agents/skills", asJson);
    const rel = path.relative(repoReal, targetReal).split(path.sep).join("/");
    return { canonicalAbs: targetReal, canonicalRel: rel, agentsSymlinkPreserved: true };
  }
  if (lst && !lst.isDirectory()) {
    emitError(
      `${agentsSkillsPath} exists and is not a directory`,
      "remove or rename the conflicting file at .agents/skills",
      1,
      asJson
    );
  }
  const resolvedAgentsDir = agentsDirLst ? assertInsideRepoBoundary(agentsDir, repoReal, ".agents", asJson) : agentsDir;
  const canonicalAbs = path.join(resolvedAgentsDir, "skills");
  const canonicalRel = path.relative(repoReal, canonicalAbs).split(path.sep).join("/");
  return { canonicalAbs, canonicalRel, agentsSymlinkPreserved: false };
}

function assertNoEscapingRelativeSymlinks(dirPath, rootReal, label, asJson) {
  for (const entry of readdirSync(dirPath)) {
    const full = path.join(dirPath, entry);
    const lst = lstatSync(full);
    if (lst.isSymbolicLink()) {
      const rawTarget = readlinkSync(full);
      if (!path.isAbsolute(rawTarget)) {
        const resolved = path.resolve(dirPath, rawTarget);
        if (resolved !== rootReal && !resolved.startsWith(`${rootReal}${path.sep}`)) {
          emitError(
            `refusing to migrate ${label} because relative symlink "${entry}" -> "${rawTarget}" escapes the skill directory`,
            `resolve or move "${entry}" before running sync-repos`,
            1,
            asJson
          );
        }
      }
    } else if (lst.isDirectory()) {
      assertNoEscapingRelativeSymlinks(full, rootReal, label, asJson);
    }
  }
}

function assertInsideRepoBoundary(targetPath, repoReal, label, asJson) {
  let realTarget;
  try {
    realTarget = realpathSync(targetPath);
  } catch {
    emitError(
      `${label} is a broken symlink in ${repoReal}`,
      `fix or remove the broken symlink at ${label} before running sync-repos`,
      1,
      asJson
    );
  }
  if (realTarget !== repoReal && !realTarget.startsWith(`${repoReal}${path.sep}`)) {
    emitError(
      `refusing to modify ${label} because it resolves outside repository boundary (${realTarget})`,
      "replace external symlinks with repo-local directories before running sync-repos",
      1,
      asJson
    );
  }
  return realTarget;
}

function planProtocolSkillsLink(
  repoReal,
  parentRel,
  canonicalAbs,
  canonicalRel,
  priorPlannedMigrations,
  asJson
) {
  const parentAbs = path.join(repoReal, parentRel);
  let parentLst = null;
  try {
    parentLst = lstatSync(parentAbs);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  let parentReal = parentAbs;
  if (parentLst) {
    if (parentLst.isSymbolicLink()) {
      parentReal = assertInsideRepoBoundary(parentAbs, repoReal, parentRel, asJson);
    } else if (!parentLst.isDirectory()) {
      emitError(
        `refusing to write under ${parentRel} because it is not a directory in ${repoReal}`,
        `remove or rename ${parentRel} before running sync-repos`,
        1,
        asJson
      );
    }
  }

  const parentRealRel = path.relative(repoReal, parentReal).split(path.sep).join("/");
  const linkAbs = path.join(parentReal, "skills");
  const expectedTarget = path.posix.relative(parentRealRel, canonicalRel);
  const canonicalReal = existsSync(canonicalAbs) ? realpathSync(canonicalAbs) : canonicalAbs;

  let lst = null;
  try {
    lst = lstatSync(linkAbs);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }

  if (!lst) {
    return {
      action: "create",
      parentAbs,
      linkAbs,
      expectedTarget,
      toMigrate: [],
      status: `created->${expectedTarget}`,
    };
  }

  if (lst.isSymbolicLink()) {
    const curTarget = readlinkSync(linkAbs);
    if (curTarget === expectedTarget) {
      return {
        action: "noop",
        parentAbs,
        linkAbs,
        expectedTarget,
        toMigrate: [],
        status: `ok->${expectedTarget}`,
      };
    }
    let curReal = "";
    try {
      curReal = realpathSync(linkAbs);
    } catch {}
    if (curReal && curReal === canonicalReal) {
      return {
        action: "repoint",
        parentAbs,
        linkAbs,
        expectedTarget,
        toMigrate: [],
        status: `repointed->${expectedTarget}`,
      };
    }
    emitError(
      `refusing to replace custom symlink ${parentRel}/skills -> ${curTarget} in ${repoReal}`,
      `point ${parentRel}/skills to ${expectedTarget} manually or remove it first`,
      1,
      asJson
    );
  }

  if (!lst.isDirectory()) {
    emitError(
      `refusing to replace non-directory file at ${parentRel}/skills in ${repoReal}`,
      `remove ${parentRel}/skills manually before running sync-repos`,
      1,
      asJson
    );
  }

  // S0 guard: if this real directory IS the canonical directory itself (e.g. .agents/skills -> ../.claude/skills), preserve it!
  const linkReal = assertInsideRepoBoundary(linkAbs, repoReal, `${parentRel}/skills`, asJson);
  if (linkReal === canonicalReal) {
    return {
      action: "noop",
      parentAbs,
      linkAbs,
      expectedTarget,
      toMigrate: [],
      status: "canonical",
    };
  }

  // Real directory (e.g. envoy's .claude/skills): verify every entry can be safely migrated or deduplicated
  const toMigrate = [];
  for (const entry of readdirSync(linkAbs)) {
    if (entry === ".DS_Store") continue;
    const childPath = path.join(linkAbs, entry);
    const childLst = lstatSync(childPath);
    if (childLst.isSymbolicLink()) {
      const resolvedLink = path.resolve(linkAbs, readlinkSync(childPath));
      let childTargetReal = resolvedLink;
      try {
        childTargetReal = realpathSync(childPath);
      } catch {}
      // Only redundant if the symlink points to the EXACT same-named skill in canonicalAbs (never drop named aliases!)
      const expectedSameNameAbs = path.join(canonicalAbs, entry);
      const expectedSameNameReal = path.join(canonicalReal, entry);
      const isExactSameNameLink =
        childTargetReal === expectedSameNameReal ||
        childTargetReal === expectedSameNameAbs ||
        resolvedLink === expectedSameNameAbs ||
        resolvedLink === expectedSameNameReal;
      if (!isExactSameNameLink) {
        emitError(
          `refusing to remove ${parentRel}/skills because symlink "${entry}" does not point to ${canonicalRel}/${entry}`,
          `move or resolve alias "${entry}" in ${canonicalRel} first`,
          1,
          asJson
        );
      }
      continue;
    }

    const dstInCanonical = path.join(canonicalAbs, entry);
    let dstLst = null;
    try {
      dstLst = lstatSync(dstInCanonical);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }

    // Check against earlier planned migrations case-insensitively (e.g. .claude/skills/Foo vs .agent/skills/foo) BEFORE any mutation
    const priorMig = priorPlannedMigrations.get(entry.toLowerCase());
    const comparePath = dstLst ? dstInCanonical : priorMig ? priorMig.childPath : null;
    const compareLst = dstLst || (priorMig ? priorMig.childLst : null);

    if (!compareLst) {
      if (childLst.isDirectory()) {
        assertNoEscapingRelativeSymlinks(childPath, realpathSync(childPath), `${parentRel}/skills/${entry}`, asJson);
      }
      toMigrate.push({ entry, childPath, childLst, dstInCanonical, isDir: childLst.isDirectory() });
    } else if (childLst.isDirectory() && compareLst.isDirectory()) {
      if (
        computeTreeDigest(childPath, { includeSymlinks: true, includeGit: true }) !==
        computeTreeDigest(comparePath, { includeSymlinks: true, includeGit: true })
      ) {
        emitError(
          `conflict: ${parentRel}/skills/${entry} differs from existing/staged ${entry} in ${repoReal}`,
          "reconcile the two copies manually before running sync-repos",
          1,
          asJson
        );
      }
    } else if (childLst.isFile() && compareLst.isFile()) {
      if (!readFileSync(childPath).equals(readFileSync(comparePath))) {
        emitError(
          `conflict: ${parentRel}/skills/${entry} differs from existing/staged ${entry} in ${repoReal}`,
          "reconcile the two files manually before running sync-repos",
          1,
          asJson
        );
      }
    } else {
      emitError(
        `conflict: type mismatch for ${parentRel}/skills/${entry} in ${repoReal}`,
        "reconcile manually before running sync-repos",
        1,
        asJson
      );
    }
  }

  return {
    action: "unify",
    parentAbs,
    linkAbs,
    expectedTarget,
    toMigrate,
    status: `unified->${expectedTarget}`,
  };
}

function applyProtocolSkillsPlan(plan, canonicalAbs) {
  if (plan.action === "noop") return;
  if (plan.action === "create") {
    mkdirSync(plan.parentAbs, { recursive: true });
    symlinkSync(plan.expectedTarget, plan.linkAbs);
    return;
  }
  if (plan.action === "repoint") {
    unlinkSync(plan.linkAbs);
    symlinkSync(plan.expectedTarget, plan.linkAbs);
    return;
  }
  if (plan.action === "unify") {
    mkdirSync(canonicalAbs, { recursive: true });
    for (const item of plan.toMigrate) {
      cpSync(item.childPath, item.dstInCanonical, { recursive: item.isDir, verbatimSymlinks: true });
    }
    rmSync(plan.linkAbs, { recursive: true, force: true });
    symlinkSync(plan.expectedTarget, plan.linkAbs);
  }
}

function syncSingleRepo(repoPath, desiredSkills, options, kitDir, homeDir, asJson) {
  const { dryRun, sanitizeEmDash, isSubset } = options;
  const expanded = repoPath.startsWith("~/") ? path.join(homeDir, repoPath.slice(2)) : repoPath;
  const resolvedInput = path.resolve(expanded);
  if (!existsSync(resolvedInput) || !statSync(resolvedInput).isDirectory()) {
    emitError(
      `repository path does not exist or is not a directory: ${repoPath}`,
      SUBCOMMAND_SPECS["sync-repos"].usage,
      1,
      asJson
    );
  }
  const repoReal = realpathSync(resolvedInput);
  const { canonicalAbs, canonicalRel } = resolveCanonicalRepoSkillsDir(repoReal, asJson);

  // Two-phase Plan -> Apply for BOTH .claude/skills and legacy .agent/skills so conflicts fail before any write
  const plannedMigrations = new Map();
  const claudePlan = planProtocolSkillsLink(
    repoReal,
    ".claude",
    canonicalAbs,
    canonicalRel,
    plannedMigrations,
    asJson
  );
  for (const m of claudePlan.toMigrate) plannedMigrations.set(m.entry.toLowerCase(), m);

  let legacyPlan = null;
  let legacyAgentStatus = "absent";
  const legacyAgentDir = path.join(repoReal, ".agent");
  let legacyAgentLst = null;
  try {
    legacyAgentLst = lstatSync(legacyAgentDir);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  if (legacyAgentLst && (legacyAgentLst.isDirectory() || legacyAgentLst.isSymbolicLink())) {
    legacyPlan = planProtocolSkillsLink(
      repoReal,
      ".agent",
      canonicalAbs,
      canonicalRel,
      plannedMigrations,
      asJson
    );
    for (const m of legacyPlan.toMigrate) plannedMigrations.set(m.entry.toLowerCase(), m);
    legacyAgentStatus = legacyPlan.status;
  }

  const manifestPath = path.join(canonicalAbs, REPO_MANAGED_MANIFEST);
  let manifestLst = null;
  try {
    manifestLst = lstatSync(manifestPath);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  if (manifestLst && manifestLst.isSymbolicLink()) {
    emitError(
      `refusing to follow symlinked ${canonicalRel}/${REPO_MANAGED_MANIFEST} in ${repoReal}`,
      `remove the symlink at ${canonicalRel}/${REPO_MANAGED_MANIFEST} before running sync-repos`,
      1,
      asJson
    );
  }

  if (!dryRun) {
    mkdirSync(canonicalAbs, { recursive: true });
    applyProtocolSkillsPlan(claudePlan, canonicalAbs);
    if (legacyPlan) applyProtocolSkillsPlan(legacyPlan, canonicalAbs);
  }

  const migratedNames = new Set([...plannedMigrations.values()].map((m) => m.entry.toLowerCase()));
  const claudeRes = {
    status: claudePlan.status,
    migrated: claudePlan.toMigrate.map((m) => m.entry),
  };

  const existingManifest = readJsonIfExists(manifestPath, null);
  const prevManagedList = Array.isArray(existingManifest?.skills) ? existingManifest.skills : [];
  for (const prevName of prevManagedList) {
    validateSkillName(prevName, asJson);
  }
  const previouslyManaged = new Set(prevManagedList);

  const added = [];
  const updated = [];
  const unchanged = [];
  const preservedUnmanaged = [];
  const pruned = [];
  const nextManaged = new Set(isSubset ? previouslyManaged : []);

  const tmpStageRoot = mkdtempSync(path.join(os.tmpdir(), "ak-skill-repo-sync-"));
  try {
    for (const skillName of desiredSkills) {
      const srcDir = path.join(kitDir, "custom-skills", skillName);
      const dstDir = path.join(canonicalAbs, skillName);

      let dstLst = null;
      try {
        dstLst = lstatSync(dstDir);
      } catch {}

      if ((dstLst || migratedNames.has(skillName.toLowerCase())) && !previouslyManaged.has(skillName)) {
        preservedUnmanaged.push(skillName);
        continue;
      }

      const stageDir = path.join(tmpStageRoot, skillName);
      copyCustomSkillClean(srcDir, stageDir, { sanitizeEmDash });

      if (dstLst && dstLst.isDirectory()) {
        const beforeDigest = computeTreeDigest(dstDir);
        const afterDigest = computeTreeDigest(stageDir);
        if (beforeDigest === afterDigest) {
          unchanged.push(skillName);
          nextManaged.add(skillName);
          continue;
        }
        if (!dryRun) {
          rmSync(dstDir, { recursive: true, force: true });
          cpSync(stageDir, dstDir, { recursive: true });
        }
        updated.push(skillName);
        nextManaged.add(skillName);
      } else {
        if (!dryRun) {
          if (dstLst) rmSync(dstDir, { recursive: true, force: true });
          mkdirSync(canonicalAbs, { recursive: true });
          cpSync(stageDir, dstDir, { recursive: true });
        }
        added.push(skillName);
        nextManaged.add(skillName);
      }
    }

    if (!isSubset) {
      const desiredSet = new Set(desiredSkills);
      for (const oldName of previouslyManaged) {
        if (!desiredSet.has(oldName)) {
          const oldPath = path.join(canonicalAbs, oldName);
          let oldLst = null;
          try {
            oldLst = lstatSync(oldPath);
          } catch (err) {
            if (err?.code !== "ENOENT") throw err;
          }
          if (oldLst) {
            if (!dryRun) rmSync(oldPath, { recursive: true, force: true });
            pruned.push(oldName);
          }
        }
      }
    }
  } finally {
    rmSync(tmpStageRoot, { recursive: true, force: true });
  }

  const sortedManaged = [...nextManaged].sort();
  const prevSorted = [...previouslyManaged].sort();
  const manifestChanged =
    !existingManifest ||
    JSON.stringify(sortedManaged) !== JSON.stringify(prevSorted) ||
    added.length > 0 ||
    updated.length > 0 ||
    pruned.length > 0;

  if (manifestChanged && !dryRun) {
    const pluginJson = readJsonIfExists(path.join(kitDir, "plugin.json"), { version: "0.15.55" });
    writeJsonPretty(manifestPath, {
      version: 1,
      source: "PeiSaiYong/agent-kit",
      kitVersion: pluginJson.version,
      skills: sortedManaged,
    });
  }

  if (!dryRun) {
    registerSyncedRepoIfPersistent(homeDir, repoReal);
  }

  return {
    repo: collapseHome(repoReal, homeDir),
    canonical: canonicalRel,
    claudeLink: claudeRes.status,
    legacyAgentLink: legacyAgentStatus,
    added: added.length,
    updated: updated.length,
    unchanged: unchanged.length,
    pruned: pruned.length,
    preservedUnmanaged: preservedUnmanaged.length,
    migratedFromClaude: claudeRes.migrated.length,
  };
}

function getAllCustomSkillNames(kitDir) {
  const customDir = path.join(kitDir, "custom-skills");
  if (!existsSync(customDir)) return [];
  return readdirSync(customDir)
    .filter((n) => existsSync(path.join(customDir, n, "SKILL.md")))
    .sort();
}

function requireValidKitCustomSkills(kitDir, asJson) {
  const manifestFile = path.join(kitDir, "plugin.json");
  const customDir = path.join(kitDir, "custom-skills");
  if (!existsSync(manifestFile) || !existsSync(customDir) || !statSync(customDir).isDirectory()) {
    emitError(
      `valid agent-kit checkout (plugin.json + custom-skills/) not found at ${kitDir}`,
      "pass a valid --kit-dir pointing to PeiSaiYong/agent-kit before running sync-repos",
      1,
      asJson
    );
  }
  const allCustom = getAllCustomSkillNames(kitDir);
  if (allCustom.length === 0) {
    emitError(
      `no custom skills found in ${customDir} (refusing to prune target repositories)`,
      "verify --kit-dir points to a valid PeiSaiYong/agent-kit checkout",
      1,
      asJson
    );
  }
  return allCustom;
}

function syncRegisteredReposIfAny(kitDir, homeDir, asJson) {
  const repos = loadRegisteredRepos(homeDir).filter((r) => existsSync(r));
  if (repos.length === 0) return [];
  const desired = requireValidKitCustomSkills(kitDir, asJson);
  return repos.map((r) =>
    syncSingleRepo(
      r,
      desired,
      { dryRun: false, sanitizeEmDash: true, isSubset: false },
      kitDir,
      homeDir,
      asJson
    )
  );
}

function handleSyncRepos(positionals, flags, kitDir, homeDir, asJson) {
  let targets = positionals;
  if (targets.length === 0) {
    const reg = loadRegisteredRepos(homeDir);
    targets = reg.filter((r) => existsSync(r));
  }
  if (targets.length === 0) {
    emitError(
      "sync-repos requires at least 1 repository path (no existing registered repos found)",
      SUBCOMMAND_SPECS["sync-repos"].usage,
      2,
      asJson
    );
  }

  const allCustom = requireValidKitCustomSkills(kitDir, asJson);
  const allCustomSet = new Set(allCustom);
  let desiredSkills = allCustom;
  let isSubset = false;
  if (flags.skills) {
    isSubset = true;
    const requested = flags.skills
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (requested.length === 0) {
      emitError("--skills must list at least one skill name", SUBCOMMAND_SPECS["sync-repos"].usage, 2, asJson);
    }
    for (const s of requested) {
      validateSkillName(s, asJson);
      if (!allCustomSet.has(s)) {
        emitError(
          `skill "${s}" not found in custom-skills/`,
          `available custom skills: ${allCustom.join(", ")}`,
          1,
          asJson
        );
      }
    }
    desiredSkills = [...new Set(requested)].sort();
  }

  const dryRun = Boolean(flags["dry-run"]);
  const sanitizeEmDash = !Boolean(flags["no-sanitize-em-dash"]);
  const results = targets.map((repoPath) =>
    syncSingleRepo(
      repoPath,
      desiredSkills,
      { dryRun, sanitizeEmDash, isSubset },
      kitDir,
      homeDir,
      asJson
    )
  );

  writeOutput(
    {
      action: dryRun ? "sync-repos (dry-run)" : "synced-repos",
      skillsTargeted: desiredSkills.length,
      repos: results,
    },
    asJson
  );
}

function handleSkillDoc(positionals, flags, kitDir, homeDir, asJson) {
  if (positionals.length > 0) {
    emitError(
      `unexpected positional argument "${positionals[0]}" for \`skill-doc\``,
      SUBCOMMAND_SPECS["skill-doc"].usage,
      2,
      asJson
    );
  }
  const expected = generateManageSkillsDoc();
  const targetPath = path.join(kitDir, "custom-skills", "manage-skills", "SKILL.md");

  if (flags.write) {
    assertHarnessDestinationsSafe("manage-skills", kitDir, homeDir, asJson);
    mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, expected, "utf8");
    mirrorCustomSkill(kitDir, "manage-skills");
    linkSkillAcrossHarnesses(path.dirname(targetPath), "manage-skills", kitDir, homeDir);
    writeOutput(
      {
        skill: `wrote ${collapseHome(targetPath, homeDir)} (${expected.length} bytes) and synced mirrors`,
      },
      asJson
    );
    return;
  }

  if (flags.check) {
    if (!existsSync(targetPath)) {
      emitError(
        "custom-skills/manage-skills/SKILL.md is missing",
        "Run `ak-skill skill-doc --write` to generate it",
        1,
        asJson
      );
    }
    const actual = readFileSync(targetPath, "utf8");
    if (actual !== expected) {
      emitError(
        "custom-skills/manage-skills/SKILL.md is out of sync with scripts/ak-skill.mjs",
        "Run `ak-skill skill-doc --write`",
        1,
        asJson
      );
    }
    writeOutput(
      { skill: `custom-skills/manage-skills/SKILL.md is up to date (${actual.length} bytes)` },
      asJson
    );
    return;
  }

  process.stdout.write(expected);
}

// --- Entrypoint ---

async function main() {
  const argv = process.argv.slice(2);
  const { subcommand, remainingArgs } = extractSubcommand(argv);
  const { flags, positionals } = parseFlags(subcommand, remainingArgs);
  const asJson = Boolean(flags.json);
  const kitDir = path.resolve(flags["kit-dir"] || process.env.AGENT_KIT_DIR || DEFAULT_KIT_DIR);
  const homeDir = path.resolve(flags["home-dir"] || os.homedir());

  if (flags.help) {
    printHelp(subcommand, kitDir, homeDir, asJson);
    return;
  }

  if (!subcommand) {
    handleList(positionals, flags, kitDir, homeDir, asJson, true);
    return;
  }

  switch (subcommand) {
    case "list":
      handleList(positionals, flags, kitDir, homeDir, asJson, false);
      break;
    case "view":
      handleView(positionals, flags, kitDir, homeDir, asJson);
      break;
    case "add":
      await handleAdd(positionals, flags, kitDir, homeDir, asJson);
      break;
    case "check":
      await handleCheck(positionals, flags, kitDir, asJson);
      break;
    case "update":
      await handleUpdate(positionals, flags, kitDir, homeDir, asJson);
      break;
    case "sync-cloud":
      handleSyncCloud(positionals, flags, kitDir, homeDir, asJson);
      break;
    case "remove":
      handleRemove(positionals, flags, kitDir, homeDir, asJson);
      break;
    case "sync-repos":
      handleSyncRepos(positionals, flags, kitDir, homeDir, asJson);
      break;
    case "skill-doc":
      handleSkillDoc(positionals, flags, kitDir, homeDir, asJson);
      break;
  }
}

const isDirectRun =
  process.argv[1] &&
  (() => {
    try {
      return realpathSync(process.argv[1]) === realpathSync(CLI_PATH);
    } catch {
      return path.resolve(process.argv[1]) === path.resolve(CLI_PATH);
    }
  })();

if (isDirectRun) {
  const earlyJson = detectEarlyJsonFlag(process.argv.slice(2));
  main().catch((err) => {
    emitError(err?.message || String(err), "Run `ak-skill --help` for usage", 1, earlyJson);
  });
}
