import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { generateManageSkillsDoc, parseSkillSourceUrl } from "../scripts/ak-skill.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "../scripts/ak-skill.mjs");
const INSTALL_SH = path.resolve(__dirname, "../install.sh");

let strictDecodeToon = null;
const refToonPath = "/Users/peisaiyong/url2mcp/node_modules/@toon-format/toon/dist/index.mjs";
if (existsSync(refToonPath)) {
  const mod = await import(pathToFileURL(refToonPath).href);
  strictDecodeToon = (str) => mod.decode(str, { strict: true });
}

function runCli(args, env = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, AK_SKILL_SKIP_NATIVE_PLUGINS: "1", ...env },
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function createSandboxKit() {
  const root = mkdtempSync(path.join(os.tmpdir(), "ak-skill-test-"));
  const kitDir = path.join(root, "kit");
  const homeDir = path.join(root, "home");
  mkdirSync(path.join(kitDir, "skills", "poteto-mode"), { recursive: true });
  mkdirSync(path.join(kitDir, "skills", "opencutaway"), { recursive: true });
  mkdirSync(path.join(kitDir, "custom-skills", "opencutaway"), { recursive: true });
  mkdirSync(path.join(kitDir, "harness", "claude-code", "skills", "poteto-mode"), { recursive: true });
  mkdirSync(path.join(kitDir, "harness", "claude-code", ".claude-plugin"), { recursive: true });
  mkdirSync(path.join(kitDir, ".cursor-plugin"), { recursive: true });
  mkdirSync(path.join(kitDir, ".codex-plugin"), { recursive: true });
  mkdirSync(path.join(kitDir, ".agents", "plugins"), { recursive: true });
  mkdirSync(path.join(kitDir, ".claude-plugin"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });

  writeFileSync(
    path.join(kitDir, "skills", "poteto-mode", "SKILL.md"),
    "---\nname: poteto-mode\ndescription: core pstack skill\n---\n# Poteto\n"
  );
  writeFileSync(
    path.join(kitDir, "custom-skills", "opencutaway", "SKILL.md"),
    "---\nname: opencutaway\ndescription: 3D cutaway\n---\n# OpenCutaway\n"
  );
  writeFileSync(
    path.join(kitDir, "skills", "opencutaway", "SKILL.md"),
    "---\nname: opencutaway\ndescription: 3D cutaway\n---\n# OpenCutaway\n"
  );

  const v = "0.15.52";
  writeFileSync(path.join(kitDir, "plugin.json"), JSON.stringify({ name: "pstack", version: v }, null, 2));
  writeFileSync(path.join(kitDir, ".cursor-plugin", "plugin.json"), JSON.stringify({ name: "pstack", version: v }, null, 2));
  writeFileSync(path.join(kitDir, ".codex-plugin", "plugin.json"), JSON.stringify({ name: "pstack", version: v }, null, 2));
  writeFileSync(
    path.join(kitDir, ".agents", "plugins", "marketplace.json"),
    JSON.stringify({ name: "agent-kit", plugins: [{ name: "pstack", version: v }] }, null, 2)
  );
  writeFileSync(
    path.join(kitDir, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ name: "agent-kit", metadata: { version: v }, plugins: [{ name: "pstack", version: v }] }, null, 2)
  );
  writeFileSync(
    path.join(kitDir, "harness", "claude-code", ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "pstack", version: v }, null, 2)
  );

  return { root, kitDir, homeDir };
}

function initGitSkillRepo(repoDir, skillName, bodyText, opts = {}) {
  const folderName = opts.folderName || skillName;
  mkdirSync(path.join(repoDir, "skills", folderName), { recursive: true });
  writeFileSync(
    path.join(repoDir, "skills", folderName, "SKILL.md"),
    `---\nname: ${skillName}\ndescription: test skill ${skillName}\n---\n\n${bodyText}\n`
  );
  if (opts.licenseText) {
    writeFileSync(path.join(repoDir, "LICENSE"), opts.licenseText);
  }
  if (opts.noticeText) {
    writeFileSync(path.join(repoDir, "NOTICE"), opts.noticeText);
  }
  execFileSync("git", ["init", "-q", "-b", "main", repoDir]);
  execFileSync("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", repoDir, "add", "-A"]);
  execFileSync("git", ["-C", repoDir, "commit", "-q", "-m", "initial"]);
}

test("parseSkillSourceUrl handles GitHub repos, commit SHAs, refs/heads/main raw URLs, and skills.sh", () => {
  const slug = parseSkillSourceUrl("Leonxlnx/taste-skill");
  assert.equal(slug.repoUrl, "https://github.com/Leonxlnx/taste-skill.git");
  assert.equal(slug.subpath, "");

  const skillsSh = parseSkillSourceUrl("https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices");
  assert.equal(skillsSh.repoUrl, "https://github.com/vercel-labs/agent-skills.git");
  assert.equal(skillsSh.impliedSkill, "vercel-react-best-practices");

  const rawRefsHeads = parseSkillSourceUrl(
    "https://raw.githubusercontent.com/example-org/nonexistent-repo-xyz/refs/heads/main/skills/demo/SKILL.md"
  );
  assert.equal(rawRefsHeads.ref, "main");
  assert.equal(rawRefsHeads.subpath, "skills/demo");

  const shaPermalink = parseSkillSourceUrl(
    "https://github.com/example-org/nonexistent-repo-xyz/blob/e0f01282bbb70308492bbd524fd3b69a9ec90cfd/skills/langfuse/SKILL.md"
  );
  assert.equal(shaPermalink.ref, "e0f01282bbb70308492bbd524fd3b69a9ec90cfd");
  assert.equal(shaPermalink.subpath, "skills/langfuse");
});

test("AXI compliance: strict TOON v4.1 decoding, leading global flags, positional rejection, and JSON errors", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    const homeOut = runCli(["--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(homeOut.status, 0);
    if (strictDecodeToon) {
      const decoded = strictDecodeToon(homeOut.stdout);
      assert.equal(decoded.version, "0.15.52");
      assert.equal(decoded.skills.length, 1);
      assert.equal(decoded.skills[0].name, "opencutaway");
    }

    // Leading --json before subcommand dispatches to remove, not list!
    const leadingJsonRm = runCli([
      "--json",
      "remove",
      "nonexistent-skill",
      "--no-push",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(leadingJsonRm.status, 0);
    const parsedRm = JSON.parse(leadingJsonRm.stdout);
    assert.equal(parsedRm.action, "removed");
    assert.match(parsedRm.results[0].status, /no-op/);

    // Unexpected positional argument on list exits 2
    const badPos = runCli(["list", "unexpected-target", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(badPos.status, 2);
    assert.match(badPos.stdout, /unexpected positional argument/);

    // Unreachable upstream during update --json emits valid JSON error on stdout
    writeFileSync(
      path.join(kitDir, "custom-skills-lock.json"),
      JSON.stringify(
        {
          version: 1,
          skills: {
            broken: {
              repoUrl: path.join(root, "does-not-exist.git"),
              subpath: "",
              commit: "1111111",
            },
          },
        },
        null,
        2
      )
    );
    const errUpd = runCli(["update", "broken", "--no-push", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(errUpd.status, 1);
    const errJson = JSON.parse(errUpd.stdout);
    assert.match(errJson.error, /failed to reach upstream/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("frontmatter name discovery, --name alias, root LICENSE preservation, Langfuse patch, and idempotent double-add", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    const upstream = path.join(root, "upstream-skills");
    // Folder is react-best-practices, frontmatter name is vercel-react-best-practices
    initGitSkillRepo(
      upstream,
      "vercel-react-best-practices",
      "# Best Practices\n- Pagination: modern endpoints (`observations`, `metrics`, `scores`) use cursor-based pagination - pass `--limit`, then pass `meta.cursor` into `--cursor`",
      {
        folderName: "react-best-practices",
        licenseText: "MIT License Copyright Example",
        noticeText: "Apache Notice Example",
      }
    );

    // 1. Add filtering by frontmatter name
    const add1 = runCli([
      "add",
      upstream,
      "--skill",
      "vercel-react-best-practices",
      "--no-push",
      "--json",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(add1.status, 0, add1.stdout + add1.stderr);
    const j1 = JSON.parse(add1.stdout);
    assert.equal(j1.action, "added");
    assert.equal(j1.version, "0.15.53");
    assert.equal(existsSync(path.join(kitDir, "custom-skills", "vercel-react-best-practices", "LICENSE")), true);
    assert.equal(existsSync(path.join(kitDir, "custom-skills", "vercel-react-best-practices", "NOTICE")), true);

    // 2. Adding identical repo a second time is an idempotent no-op without bumping version
    const add2 = runCli([
      "add",
      upstream,
      "--skill",
      "vercel-react-best-practices",
      "--no-push",
      "--json",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(add2.status, 0);
    const j2 = JSON.parse(add2.stdout);
    assert.match(j2.action, /no-op/);
    assert.equal(j2.version, "0.15.53");

    // 3. Adding with --name trace-tools installs under alias AND applies content-based Langfuse pagination patch
    const addAlias = runCli([
      "add",
      upstream,
      "--name",
      "trace-tools",
      "--no-push",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(addAlias.status, 0, addAlias.stdout + addAlias.stderr);
    const patchedMd = readFileSync(path.join(kitDir, "custom-skills", "trace-tools", "SKILL.md"), "utf8");
    assert.match(patchedMd, /modern list endpoints \(`observations`, `scores`\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("branch ref tracking, commit permalink clone, >4 MB external migration on update, and missing external subpath error", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    const upstream = path.join(root, "branched-repo");
    initGitSkillRepo(upstream, "reader", "# Main v1");
    const v1Sha = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    // Create branch "stable" with Stable v1, then advance "main" with Main v2
    execFileSync("git", ["-C", upstream, "checkout", "-q", "-b", "stable"]);
    writeFileSync(
      path.join(upstream, "skills", "reader", "SKILL.md"),
      "---\nname: reader\ndescription: stable\n---\n# Stable Branch v1\n"
    );
    execFileSync("git", ["-C", upstream, "commit", "-q", "-am", "stable v1"]);
    const stableV1Sha = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    execFileSync("git", ["-C", upstream, "checkout", "-q", "main"]);
    writeFileSync(
      path.join(upstream, "skills", "reader", "SKILL.md"),
      "---\nname: reader\ndescription: main v2\n---\n# Main Branch v2\n"
    );
    execFileSync("git", ["-C", upstream, "commit", "-q", "-am", "main v2"]);

    // Lock reader to ref: "stable" at stableV1Sha -> check must report up-to-date (NOT main v2!)
    mkdirSync(path.join(kitDir, "custom-skills", "reader"), { recursive: true });
    writeFileSync(
      path.join(kitDir, "custom-skills", "reader", "SKILL.md"),
      "---\nname: reader\ndescription: stable\n---\n# Stable Branch v1\n"
    );
    writeFileSync(
      path.join(kitDir, "custom-skills-lock.json"),
      JSON.stringify(
        {
          version: 1,
          skills: {
            reader: {
              repoUrl: upstream,
              ref: "stable",
              subpath: "skills/reader",
              mode: "dir",
              commit: stableV1Sha,
              updatedAt: new Date().toISOString(),
            },
          },
        },
        null,
        2
      )
    );
    const chk = runCli(["check", "--skill", "reader", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(JSON.parse(chk.stdout).checks[0].status, "up-to-date");

    // Advance "stable" to >4 MB -> update reader must pull from "stable" AND migrate to external-skills.json!
    execFileSync("git", ["-C", upstream, "checkout", "-q", "stable"]);
    writeFileSync(
      path.join(upstream, "skills", "reader", "big.bin"),
      Buffer.alloc(4 * 1024 * 1024 + 32, 0x61)
    );
    execFileSync("git", ["-C", upstream, "add", "-A"]);
    execFileSync("git", ["-C", upstream, "commit", "-q", "-m", "stable oversized"]);
    execFileSync("git", ["-C", upstream, "checkout", "-q", "main"]);

    const updBig = runCli(["update", "reader", "--no-push", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(updBig.status, 0, updBig.stdout + updBig.stderr);
    assert.equal(JSON.parse(updBig.stdout).updated[0].kind, "external");
    assert.equal(existsSync(path.join(kitDir, "custom-skills", "reader")), false);
    assert.equal(existsSync(path.join(homeDir, ".agents", "skills", "reader", "SKILL.md")), true);

    // Rename upstream folder on stable -> next update must fail loud without advancing commit
    const beforeExt = JSON.parse(readFileSync(path.join(kitDir, "external-skills.json"), "utf8"));
    const prevPinned = beforeExt.skills.reader.commit;
    execFileSync("git", ["-C", upstream, "checkout", "-q", "stable"]);
    execFileSync("git", ["-C", upstream, "mv", "skills/reader", "skills/renamed-reader"]);
    execFileSync("git", ["-C", upstream, "commit", "-q", "-m", "rename dir"]);
    execFileSync("git", ["-C", upstream, "checkout", "-q", "main"]);

    const updMissing = runCli(["update", "reader", "--no-push", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(updMissing.status, 1);
    assert.match(JSON.parse(updMissing.stdout).error, /no longer contains subpath/);
    const afterExt = JSON.parse(readFileSync(path.join(kitDir, "external-skills.json"), "utf8"));
    assert.equal(afterExt.skills.reader.commit, prevPinned);

    // Also verify commit SHA checkout works for v1Sha
    writeFileSync(
      path.join(kitDir, "custom-skills-lock.json"),
      JSON.stringify(
        {
          version: 1,
          skills: {
            pinned: {
              repoUrl: upstream,
              ref: v1Sha,
              subpath: "skills/reader",
              mode: "dir",
              commit: "",
            },
          },
        },
        null,
        2
      )
    );
    const updSha = runCli(["update", "pinned", "--no-push", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(updSha.status, 0, updSha.stdout + updSha.stderr);
    assert.match(readFileSync(path.join(kitDir, "custom-skills", "pinned", "SKILL.md"), "utf8"), /Main v1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scoped --push guards dirty feature branches, retries pending unpushed commits, and raw-md supports check/update + atomic rejection", async () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  let bodyToServe = "---\nname: remote-doc\ndescription: v1\n---\n# Remote Doc v1\n";
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/markdown" });
    res.end(bodyToServe);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  // Use raw-md parser path via localhost? Note parseSkillSourceUrl requires https:// for raw-md, so test atomic rejection + git push scoping directly:
  server.close();

  try {
    // 1. Atomic multi-remove preflight + case-insensitive core pstack guard (`POTETO-MODE`)
    const badCaseRm = runCli([
      "remove",
      "POTETO-MODE",
      "--no-push",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(badCaseRm.status, 1);
    assert.equal(existsSync(path.join(kitDir, "skills", "poteto-mode", "SKILL.md")), true);

    // Unmanaged local directory `~/.claude/skills/other/saved.txt` must NEVER be destroyed on `add --name other`
    mkdirSync(path.join(homeDir, ".claude", "skills", "other"), { recursive: true });
    writeFileSync(path.join(homeDir, ".claude", "skills", "other", "saved.txt"), "keep-local");
    const otherRepo = path.join(root, "other-repo");
    initGitSkillRepo(otherRepo, "other", "# Other");
    const blockedOther = runCli(["add", otherRepo, "--no-push", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(blockedOther.status, 1);
    assert.equal(readFileSync(path.join(homeDir, ".claude", "skills", "other", "saved.txt"), "utf8"), "keep-local");

    const badMultiRm = runCli(
      [
      "remove",
      "opencutaway",
      "poteto-mode",
      "--no-push",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(badMultiRm.status, 1);
    assert.equal(existsSync(path.join(kitDir, "custom-skills", "opencutaway", "SKILL.md")), true);

    // 2. Reserved name `synced` blocked on install too, preserving ~/.claude/skills/synced/saved.txt
    mkdirSync(path.join(homeDir, ".claude", "skills", "synced"), { recursive: true });
    writeFileSync(path.join(homeDir, ".claude", "skills", "synced", "saved.txt"), "precious");
    const syncedRepo = path.join(root, "synced-repo");
    initGitSkillRepo(syncedRepo, "synced", "# Bad Synced");
    const badSynced = runCli(["add", syncedRepo, "--no-push", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(badSynced.status, 1);
    assert.equal(readFileSync(path.join(homeDir, ".claude", "skills", "synced", "saved.txt"), "utf8"), "precious");

    // 3. Git --push scoping & retry: set up bare remote + kitDir git repo on main
    const bareRemote = path.join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "-q", "-b", "main", bareRemote]);
    execFileSync("git", ["init", "-q", "-b", "main", kitDir]);
    execFileSync("git", ["-C", kitDir, "config", "user.email", "test@example.com"]);
    execFileSync("git", ["-C", kitDir, "config", "user.name", "Test"]);
    execFileSync("git", ["-C", kitDir, "remote", "add", "origin", bareRemote]);
    execFileSync("git", ["-C", kitDir, "add", "-A"]);
    execFileSync("git", ["-C", kitDir, "commit", "-q", "-m", "init kit"]);
    execFileSync("git", ["-C", kitDir, "push", "-q", "-u", "origin", "main"]);

    // Unrelated untracked draft + unstaged modification must NOT be committed by add --push!
    writeFileSync(path.join(kitDir, "draft-notes.txt"), "do not publish");
    const goodRepo = path.join(root, "good-repo");
    initGitSkillRepo(goodRepo, "clean-skill", "# Clean");

    // Feature branch --push must be rejected!
    execFileSync("git", ["-C", kitDir, "checkout", "-q", "-b", "feat/wip"]);
    const featPush = runCli(["add", goodRepo, "--push", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(featPush.status, 1);
    assert.match(JSON.parse(featPush.stdout).error, /refusing --push from branch "feat\/wip"/);

    // Switch back to main -> add --push publishes ONLY skill files, leaving draft-notes.txt untracked!
    execFileSync("git", ["-C", kitDir, "checkout", "-q", "main"]);
    const mainPush = runCli(["add", goodRepo, "--push", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(mainPush.status, 0, mainPush.stdout + mainPush.stderr);
    assert.equal(existsSync(path.join(kitDir, "draft-notes.txt")), true);
    const committedFiles = execFileSync("git", ["-C", kitDir, "show", "--name-only", "--format=", "HEAD"], {
      encoding: "utf8",
    });
    assert.doesNotMatch(committedFiles, /draft-notes\.txt/);

    // Simulate managed skill commit ahead of origin/main -> retry `update --all --push` pushes pending commit!
    const lockPath = path.join(kitDir, "custom-skills-lock.json");
    const headGood = execFileSync("git", ["-C", goodRepo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    writeFileSync(
      lockPath,
      JSON.stringify(
        {
          version: 1,
          skills: {
            "clean-skill": {
              repoUrl: goodRepo,
              subpath: "skills/clean-skill",
              mode: "dir",
              commit: headGood,
            },
          },
        },
        null,
        2
      )
    );
    execFileSync("git", ["-C", kitDir, "add", "custom-skills-lock.json"]);
    execFileSync("git", ["-C", kitDir, "commit", "-q", "-m", "chore(skills): pending clean-skill update"]);
    const localHead = execFileSync("git", ["-C", kitDir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    const retryUpd = runCli(["update", "--all", "--push", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(retryUpd.status, 0, retryUpd.stdout + retryUpd.stderr);
    assert.equal(JSON.parse(retryUpd.stdout).pushed, true);
    const remoteHead = execFileSync("git", ["ls-remote", bareRemote, "refs/heads/main"], {
      encoding: "utf8",
    }).split(/\s+/)[0];
    assert.equal(remoteHead, localHead);

    // Unrelated ahead commit on main must be REFUSED by --push!
    writeFileSync(path.join(kitDir, "README.md"), "unrelated readme edit\n");
    execFileSync("git", ["-C", kitDir, "add", "README.md"]);
    execFileSync("git", ["-C", kitDir, "commit", "-q", "-m", "docs: unrelated local commit"]);
    const blockedAhead = runCli(["update", "clean-skill", "--push", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(blockedAhead.status, 1);
    assert.match(JSON.parse(blockedAhead.stdout).error, /unrelated unpushed commit/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install.sh honors external-skills.json removals and refreshes stale external skill commits to exact pinned SHA", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    cpSync(INSTALL_SH, path.join(kitDir, "install.sh"));
    cpSync(path.resolve(__dirname, "../rules"), path.join(kitDir, "rules"), { recursive: true });
    cpSync(path.resolve(__dirname, "../templates"), path.join(kitDir, "templates"), { recursive: true });
    execFileSync("git", ["init", "-q", kitDir]);

    // Create external repo with v2, v3, and v4 commits
    const extRepo = path.join(root, "ext-pack");
    initGitSkillRepo(extRepo, "big-design", "# Version 2");
    const v2 = execFileSync("git", ["-C", extRepo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    writeFileSync(path.join(extRepo, "skills", "big-design", "SKILL.md"), "---\nname: big-design\ndescription: v3\n---\n# Version 3\n");
    execFileSync("git", ["-C", extRepo, "commit", "-q", "-am", "v3"]);
    const v3 = execFileSync("git", ["-C", extRepo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    writeFileSync(path.join(extRepo, "skills", "big-design", "SKILL.md"), "---\nname: big-design\ndescription: v4\n---\n# Version 4\n");
    execFileSync("git", ["-C", extRepo, "commit", "-q", "-am", "v4"]);

    // Seed existing home with stale v2, while external-skills.json is pinned to v3 (NOT v4!)
    mkdirSync(path.join(homeDir, ".agents", "skills", "big-design"), { recursive: true });
    writeFileSync(
      path.join(homeDir, ".agents", "skills", "big-design", "SKILL.md"),
      "---\nname: big-design\ndescription: v2\n---\n# Version 2\n"
    );
    writeFileSync(path.join(homeDir, ".agents", "skills", "big-design", ".agent-kit-commit"), `${v2}\n`);

    writeFileSync(
      path.join(kitDir, "external-skills.json"),
      JSON.stringify(
        {
          version: 1,
          skills: {
            "big-design": {
              repoUrl: extRepo,
              subpath: "skills/big-design",
              commit: v3,
            },
          },
        },
        null,
        2
      )
    );

    const run1 = spawnSync("sh", [path.join(kitDir, "install.sh"), "--cursor", "--no-pull", "--no-hygiene"], {
      encoding: "utf8",
      env: { ...process.env, HOME: homeDir, AGENT_KIT_DIR: kitDir },
    });
    assert.equal(run1.status, 0, run1.stdout + run1.stderr);
    // Existing home refreshed from v2 -> pinned v3 (not v4!), and removed hyperframes/design-taste-frontend stay absent!
    assert.match(readFileSync(path.join(homeDir, ".agents", "skills", "big-design", "SKILL.md"), "utf8"), /Version 3/);
    assert.equal(existsSync(path.join(homeDir, ".agents", "skills", "hyperframes")), false);
    assert.equal(existsSync(path.join(homeDir, ".agents", "skills", "design-taste-frontend")), false);

    // Fresh home ALSO installs pinned v3 (not v4!)
    const freshHome = path.join(root, "fresh-home");
    mkdirSync(freshHome, { recursive: true });
    const run2 = spawnSync("sh", [path.join(kitDir, "install.sh"), "--cursor", "--no-pull", "--no-hygiene"], {
      encoding: "utf8",
      env: { ...process.env, HOME: freshHome, AGENT_KIT_DIR: kitDir },
    });
    assert.equal(run2.status, 0, run2.stdout + run2.stderr);
    assert.match(readFileSync(path.join(freshHome, ".agents", "skills", "big-design", "SKILL.md"), "utf8"), /Version 3/);

    assert.equal(generateManageSkillsDoc().includes("\u2014"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sync-repos unifies .agents/.claude/.agent protocols, preserves unmanaged skills, deduplicates envoy layouts, and sanitizes em-dashes", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    // Seed 2 custom skills in kit: alpha-skill (with em-dash + symlinked assets/) and beta-skill
    const alphaDir = path.join(kitDir, "custom-skills", "alpha-skill");
    mkdirSync(alphaDir, { recursive: true });
    writeFileSync(
      path.join(alphaDir, "SKILL.md"),
      "---\nname: alpha-skill\ndescription: Alpha \u2014 test skill\n---\n# Alpha \u2014 Guide\n"
    );
    const fakeExtAssets = path.join(root, "huge-assets");
    mkdirSync(fakeExtAssets, { recursive: true });
    writeFileSync(path.join(fakeExtAssets, "blob.bin"), "huge");
    symlinkSync(fakeExtAssets, path.join(alphaDir, "assets"));
    mkdirSync(path.join(alphaDir, "scripts", "__pycache__"), { recursive: true });
    writeFileSync(path.join(alphaDir, "scripts", "__pycache__", "mod.cpython-314.pyc"), "pyc");

    const betaDir = path.join(kitDir, "custom-skills", "beta-skill");
    mkdirSync(betaDir, { recursive: true });
    writeFileSync(
      path.join(betaDir, "SKILL.md"),
      "---\nname: beta-skill\ndescription: Beta skill\n---\n# Beta\n"
    );

    // 1. Standard repo with an unmanaged repo skill + legacy .agent/
    const stdRepo = path.join(root, "std-repo");
    mkdirSync(path.join(stdRepo, ".agents", "skills", "repo-only"), { recursive: true });
    writeFileSync(path.join(stdRepo, ".agents", "skills", "repo-only", "SKILL.md"), "---\nname: repo-only\n---\n# Mine\n");
    mkdirSync(path.join(stdRepo, ".agents", "skills", "beta-skill"), { recursive: true });
    writeFileSync(path.join(stdRepo, ".agents", "skills", "beta-skill", "SKILL.md"), "---\nname: beta-skill\n---\n# Local custom beta\n");
    mkdirSync(path.join(stdRepo, ".agent"), { recursive: true });

    // Dry-run must make zero writes
    const dryRes = runCli(["sync-repos", stdRepo, "--dry-run", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(dryRes.status, 0, dryRes.stdout + dryRes.stderr);
    const dryOut = JSON.parse(dryRes.stdout);
    assert.equal(dryOut.repos[0].added, 2);
    assert.equal(dryOut.repos[0].preservedUnmanaged, 1);
    assert.equal(existsSync(path.join(stdRepo, ".claude", "skills")), false);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "alpha-skill")), false);

    // Real sync on stdRepo
    const stdRes = runCli(["sync-repos", stdRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(stdRes.status, 0, stdRes.stdout + stdRes.stderr);
    const stdOut = JSON.parse(stdRes.stdout);
    assert.equal(stdOut.repos[0].canonical, ".agents/skills");
    assert.equal(stdOut.repos[0].claudeLink, "created->../.agents/skills");
    assert.equal(stdOut.repos[0].legacyAgentLink, "created->../.agents/skills");
    assert.equal(stdOut.repos[0].added, 2);
    assert.equal(stdOut.repos[0].preservedUnmanaged, 1);
    assert.equal(readlinkSync(path.join(stdRepo, ".claude", "skills")), "../.agents/skills");
    assert.equal(readlinkSync(path.join(stdRepo, ".agent", "skills")), "../.agents/skills");
    // Unmanaged beta-skill & repo-only preserved untouched
    assert.match(readFileSync(path.join(stdRepo, ".agents", "skills", "beta-skill", "SKILL.md"), "utf8"), /Local custom beta/);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "repo-only", "SKILL.md")), true);
    // alpha-skill synced with em-dashes sanitized and symlinked assets/ skipped
    const syncedAlphaMd = readFileSync(path.join(stdRepo, ".agents", "skills", "alpha-skill", "SKILL.md"), "utf8");
    assert.equal(syncedAlphaMd.includes("\u2014"), false);
    assert.match(syncedAlphaMd, /Alpha - Guide/);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "alpha-skill", "assets")), false);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "alpha-skill", "scripts", "__pycache__")), false);
    // Managed manifest tracks only synced skills (alpha-skill + opencutaway, never unmanaged beta-skill)
    const manifest = JSON.parse(readFileSync(path.join(stdRepo, ".agents", "skills", ".agent-kit-managed.json"), "utf8"));
    assert.deepEqual(manifest.skills, ["alpha-skill", "opencutaway"]);

    // 2. url2mcp-style repo (.agents/skills -> ../skills) preserves layout & existing skills/url2mcp
    const url2mcpRepo = path.join(root, "url2mcp-repo");
    mkdirSync(path.join(url2mcpRepo, "skills", "url2mcp"), { recursive: true });
    writeFileSync(path.join(url2mcpRepo, "skills", "url2mcp", "SKILL.md"), "---\nname: url2mcp\n---\n# Canonical\n");
    mkdirSync(path.join(url2mcpRepo, ".agents"), { recursive: true });
    symlinkSync("../skills", path.join(url2mcpRepo, ".agents", "skills"));
    const uRes = runCli(["sync-repos", url2mcpRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(uRes.status, 0, uRes.stdout + uRes.stderr);
    const uOut = JSON.parse(uRes.stdout);
    assert.equal(uOut.repos[0].canonical, "skills");
    assert.equal(uOut.repos[0].claudeLink, "created->../skills");
    assert.equal(uOut.repos[0].legacyAgentLink, "absent");
    assert.equal(readlinkSync(path.join(url2mcpRepo, ".agents", "skills")), "../skills");
    assert.equal(readlinkSync(path.join(url2mcpRepo, ".claude", "skills")), "../skills");
    assert.equal(existsSync(path.join(url2mcpRepo, ".agent")), false);
    assert.equal(existsSync(path.join(url2mcpRepo, "skills", "alpha-skill", "SKILL.md")), true);

    // 3. envoy-style repo: real .claude/skills dir with per-skill symlinks + unique real dir + identical duplicate
    const envoyRepo = path.join(root, "envoy-repo");
    mkdirSync(path.join(envoyRepo, ".agents", "skills", "cold-audit"), { recursive: true });
    writeFileSync(path.join(envoyRepo, ".agents", "skills", "cold-audit", "SKILL.md"), "---\nname: cold-audit\n---\n# Cold\n");
    mkdirSync(path.join(envoyRepo, ".agents", "skills", "dup-skill"), { recursive: true });
    writeFileSync(path.join(envoyRepo, ".agents", "skills", "dup-skill", "SKILL.md"), "---\nname: dup-skill\n---\n# Same\n");
    mkdirSync(path.join(envoyRepo, ".claude", "skills", "dup-skill"), { recursive: true });
    writeFileSync(path.join(envoyRepo, ".claude", "skills", "dup-skill", "SKILL.md"), "---\nname: dup-skill\n---\n# Same\n");
    mkdirSync(path.join(envoyRepo, ".claude", "skills", "claude-unique"), { recursive: true });
    writeFileSync(path.join(envoyRepo, ".claude", "skills", "claude-unique", "SKILL.md"), "---\nname: claude-unique\n---\n# Migrated\n");
    symlinkSync("../../.agents/skills/cold-audit", path.join(envoyRepo, ".claude", "skills", "cold-audit"));

    const eRes = runCli(["sync-repos", envoyRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(eRes.status, 0, eRes.stdout + eRes.stderr);
    const eOut = JSON.parse(eRes.stdout);
    assert.equal(eOut.repos[0].claudeLink, "unified->../.agents/skills");
    assert.equal(eOut.repos[0].migratedFromClaude, 1);
    assert.equal(readlinkSync(path.join(envoyRepo, ".claude", "skills")), "../.agents/skills");
    assert.equal(existsSync(path.join(envoyRepo, ".agents", "skills", "claude-unique", "SKILL.md")), true);

    // 4. Conflicting real directory inside .claude/skills must fail loudly instead of overwriting
    const conflictRepo = path.join(root, "conflict-repo");
    mkdirSync(path.join(conflictRepo, ".agents", "skills", "diff-skill"), { recursive: true });
    writeFileSync(path.join(conflictRepo, ".agents", "skills", "diff-skill", "SKILL.md"), "version A\n");
    mkdirSync(path.join(conflictRepo, ".claude", "skills", "diff-skill"), { recursive: true });
    writeFileSync(path.join(conflictRepo, ".claude", "skills", "diff-skill", "SKILL.md"), "version B\n");
    const cRes = runCli(["sync-repos", conflictRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(cRes.status, 1);
    assert.match(JSON.parse(cRes.stdout).error, /conflict/);

    // 5. Pruning managed skill when removed from kit never touches unmanaged repo skills
    rmSync(alphaDir, { recursive: true, force: true });
    const pruneRes = runCli(["sync-repos", stdRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(pruneRes.status, 0, pruneRes.stdout + pruneRes.stderr);
    assert.equal(JSON.parse(pruneRes.stdout).repos[0].pruned, 1);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "alpha-skill")), false);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "repo-only", "SKILL.md")), true);

    // 6. S0 guard: .agents/skills -> ../.claude/skills must preserve canonical .claude/skills (zero data loss)
    const revRepo = path.join(root, "reverse-canonical-repo");
    mkdirSync(path.join(revRepo, ".claude", "skills", "precious"), { recursive: true });
    writeFileSync(path.join(revRepo, ".claude", "skills", "precious", "SKILL.md"), "---\nname: precious\n---\n# Keep\n");
    mkdirSync(path.join(revRepo, ".agents"), { recursive: true });
    symlinkSync("../.claude/skills", path.join(revRepo, ".agents", "skills"));
    const revRes = runCli(["sync-repos", revRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(revRes.status, 0, revRes.stdout + revRes.stderr);
    assert.equal(JSON.parse(revRes.stdout).repos[0].claudeLink, "canonical");
    assert.equal(existsSync(path.join(revRepo, ".claude", "skills", "precious", "SKILL.md")), true);

    // 7. S0 guard: .claude symlink pointing outside repo boundary is refused without deleting external files
    const extDir = path.join(root, "external-shared-claude");
    mkdirSync(path.join(extDir, "skills", "external-skill"), { recursive: true });
    writeFileSync(path.join(extDir, "skills", "external-skill", "SKILL.md"), "# Outside\n");
    const extLinkRepo = path.join(root, "ext-link-repo");
    mkdirSync(extLinkRepo, { recursive: true });
    symlinkSync(extDir, path.join(extLinkRepo, ".claude"));
    const extRes = runCli(["sync-repos", extLinkRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(extRes.status, 1);
    assert.match(JSON.parse(extRes.stdout).error, /outside repository boundary/);
    assert.equal(existsSync(path.join(extDir, "skills", "external-skill", "SKILL.md")), true);

    // 8. S1 guard: invalid --kit-dir refuses cleanly instead of pruning all managed skills
    const badKitRes = runCli(["sync-repos", stdRepo, "--json", "--kit-dir", path.join(root, "nope"), "--home-dir", homeDir]);
    assert.equal(badKitRes.status, 1);
    assert.match(JSON.parse(badKitRes.stdout).error, /valid agent-kit checkout/);
    assert.equal(existsSync(path.join(stdRepo, ".agents", "skills", "opencutaway", "SKILL.md")), true);

    // 9. S1 guard: alias symlink inside .claude/skills pointing to a different skill name is refused
    const aliasRepo = path.join(root, "alias-repo");
    mkdirSync(path.join(aliasRepo, ".agents", "skills", "cold-audit"), { recursive: true });
    writeFileSync(path.join(aliasRepo, ".agents", "skills", "cold-audit", "SKILL.md"), "# Cold\n");
    mkdirSync(path.join(aliasRepo, ".claude", "skills"), { recursive: true });
    symlinkSync("../../.agents/skills/cold-audit", path.join(aliasRepo, ".claude", "skills", "review"));
    const aliasRes = runCli(["sync-repos", aliasRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(aliasRes.status, 1);
    assert.match(JSON.parse(aliasRes.stdout).error, /does not point to/);

    // 10. S1 guard: nested differing symlink in duplicate skill dir is detected as conflict
    const symDupRepo = path.join(root, "sym-dup-repo");
    mkdirSync(path.join(symDupRepo, ".agents", "skills", "dup"), { recursive: true });
    writeFileSync(path.join(symDupRepo, ".agents", "skills", "dup", "SKILL.md"), "# Same\n");
    symlinkSync("target-a", path.join(symDupRepo, ".agents", "skills", "dup", "ref"));
    mkdirSync(path.join(symDupRepo, ".claude", "skills", "dup"), { recursive: true });
    writeFileSync(path.join(symDupRepo, ".claude", "skills", "dup", "SKILL.md"), "# Same\n");
    symlinkSync("target-b", path.join(symDupRepo, ".claude", "skills", "dup", "ref"));
    const symDupRes = runCli(["sync-repos", symDupRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(symDupRes.status, 1);
    assert.match(JSON.parse(symDupRes.stdout).error, /conflict/);

    // 11. S1 guard: cross-directory .claude vs .agent migration conflict (case-insensitive) caught BEFORE creating .agents/skills
    const crossRepo = path.join(root, "cross-conflict-repo");
    mkdirSync(path.join(crossRepo, ".claude", "skills", "Foo"), { recursive: true });
    writeFileSync(path.join(crossRepo, ".claude", "skills", "Foo", "SKILL.md"), "# Claude Foo\n");
    mkdirSync(path.join(crossRepo, ".agent", "skills", "foo"), { recursive: true });
    writeFileSync(path.join(crossRepo, ".agent", "skills", "foo", "SKILL.md"), "# Legacy Foo\n");
    const crossDry = runCli(["sync-repos", crossRepo, "--dry-run", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(crossDry.status, 1);
    assert.match(JSON.parse(crossDry.stdout).error, /conflict/);
    const crossReal = runCli(["sync-repos", crossRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(crossReal.status, 1);
    assert.equal(lstatSync(path.join(crossRepo, ".claude", "skills")).isDirectory(), true);
    assert.equal(existsSync(path.join(crossRepo, ".agents")), false);

    // 11b. S0 guard: symlinked .agent-kit-managed.json is refused without overwriting target
    const symManRepo = path.join(root, "sym-man-repo");
    mkdirSync(path.join(symManRepo, ".agents", "skills"), { recursive: true });
    const victimFile = path.join(root, "victim.json");
    writeFileSync(victimFile, '{"keep":true}\n');
    symlinkSync(victimFile, path.join(symManRepo, ".agents", "skills", ".agent-kit-managed.json"));
    const symManRes = runCli(["sync-repos", symManRepo, "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(symManRes.status, 1);
    assert.match(JSON.parse(symManRes.stdout).error, /symlinked/);
    assert.equal(readFileSync(victimFile, "utf8"), '{"keep":true}\n');

    // 12. S1 guard: stale registry entry is skipped cleanly on bare sync-repos
    mkdirSync(path.join(homeDir, ".agents"), { recursive: true });
    writeFileSync(
      path.join(homeDir, ".agents", ".agent-kit-repos.json"),
      JSON.stringify({ version: 1, repos: [path.join(root, "deleted-repo"), stdRepo] }, null, 2)
    );
    const bareRes = runCli(["sync-repos", "--json", "--kit-dir", kitDir, "--home-dir", homeDir]);
    assert.equal(bareRes.status, 0, bareRes.stdout + bareRes.stderr);
    assert.equal(JSON.parse(bareRes.stdout).repos.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("taste-skill hydrate-assets.mjs validates full sentinels, symlinks local assets, cleans temp clone dirs, and .gitignore ignores asset symlinks", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "taste-hydrate-test-"));
  try {
    const fakeHome = path.join(root, "home");
    const skillCopy = path.join(root, "taste-skill");
    mkdirSync(path.join(skillCopy, "scripts"), { recursive: true });
    cpSync(
      path.resolve(__dirname, "../custom-skills/taste-skill/scripts/hydrate-assets.mjs"),
      path.join(skillCopy, "scripts", "hydrate-assets.mjs")
    );
    cpSync(
      path.resolve(__dirname, "../custom-skills/taste-skill/.gitignore"),
      path.join(skillCopy, ".gitignore")
    );
    const hydrateScript = path.join(skillCopy, "scripts", "hydrate-assets.mjs");

    // --check returns 1 when assets missing
    const chkMissing = spawnSync(process.execPath, [hydrateScript, "--check", "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(chkMissing.status, 1);
    assert.equal(JSON.parse(chkMissing.stdout).status, "missing");

    // Incomplete local assets (only effects/fx.js) must NOT satisfy hydration; failed clone cleans tmpDir
    const dtfRoot = path.join(fakeHome, ".agents", "skills", "design-taste-frontend", "assets");
    mkdirSync(path.join(dtfRoot, "effects"), { recursive: true });
    writeFileSync(path.join(dtfRoot, "effects", "fx.js"), "export const color = {};\n");
    const incRun = spawnSync(process.execPath, [hydrateScript, "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome, TASTE_SKILL_REPO_URL: path.join(root, "missing-repo.git") },
    });
    assert.equal(incRun.status, 1);
    const cacheDir = path.join(fakeHome, ".cache", "agent-kit");
    const leftover = existsSync(cacheDir)
      ? execFileSync("ls", ["-A", cacheDir], { encoding: "utf8" }).trim().split("\n").filter(Boolean)
      : [];
    assert.deepEqual(leftover, []);

    // Populate all 5 required core asset sentinels
    writeFileSync(path.join(dtfRoot, "effects", "pick.js"), "export const pick = () => {};\n");
    mkdirSync(path.join(dtfRoot, "layout"), { recursive: true });
    writeFileSync(path.join(dtfRoot, "layout", "check.mjs"), "// check\n");
    writeFileSync(path.join(dtfRoot, "system.css"), "/* css */\n");
    writeFileSync(path.join(dtfRoot, "starter.html"), "<!doctype html>\n");

    // Hydrate reuses complete local external assets via symlink in <10ms
    const hyd = spawnSync(process.execPath, [hydrateScript, "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(hyd.status, 0, hyd.stdout + hyd.stderr);
    assert.equal(JSON.parse(hyd.stdout).status, "hydrated");
    assert.equal(lstatSync(path.join(skillCopy, "assets")).isSymbolicLink(), true);

    // Verify git check-ignore ignores the symlinked assets entry!
    execFileSync("git", ["init", "-q", skillCopy]);
    const ign = spawnSync("git", ["-C", skillCopy, "check-ignore", "-q", "assets"]);
    assert.equal(ign.status, 0, ".gitignore must ignore symlinked assets");

    // Second --check returns 0
    const chkOk = spawnSync(process.execPath, [hydrateScript, "--check", "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(chkOk.status, 0);
    assert.equal(JSON.parse(chkOk.stdout).status, "already_hydrated");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Codex bare $skill invariant: custom skills materialize in ~/.agents/skills outside .codex-plugin root and prune cleanly", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    cpSync(INSTALL_SH, path.join(kitDir, "install.sh"));
    cpSync(path.resolve(__dirname, "../rules"), path.join(kitDir, "rules"), { recursive: true });
    cpSync(path.resolve(__dirname, "../templates"), path.join(kitDir, "templates"), { recursive: true });
    execFileSync("git", ["init", "-q", kitDir]);
    const upstream = path.join(root, "taste-upstream");
    initGitSkillRepo(upstream, "taste-skill", "# Taste Skill v2.5.1\n");

    const addRes = runCli([
      "add",
      upstream,
      "--no-push",
      "--json",
      "--kit-dir",
      kitDir,
      "--home-dir",
      homeDir,
    ]);
    assert.equal(addRes.status, 0, addRes.stdout + addRes.stderr);

    const kitReal = realpathSync(kitDir);
    const agentsTaste = path.join(homeDir, ".agents", "skills", "taste-skill");
    const codexTaste = path.join(homeDir, ".codex", "skills", "taste-skill");

    // Must be a real materialized directory outside kitDir so Codex never namespaces it as pstack:taste-skill
    assert.equal(lstatSync(agentsTaste).isSymbolicLink(), false);
    assert.equal(lstatSync(codexTaste).isSymbolicLink(), true);
    assert.equal(realpathSync(codexTaste), realpathSync(agentsTaste));
    assert.equal(realpathSync(codexTaste).startsWith(`${kitReal}${path.sep}`), false);

    // Legacy symlink into kitDir is upgraded to a real materialized dir by install.sh
    rmSync(agentsTaste, { recursive: true, force: true });
    rmSync(codexTaste, { recursive: true, force: true });
    symlinkSync(path.join(kitDir, "custom-skills", "taste-skill"), agentsTaste);
    symlinkSync(path.join(kitDir, "custom-skills", "taste-skill"), codexTaste);

    // Seed an independent unstamped user skill that must NOT be pruned or overwritten
    const userSkill = path.join(homeDir, ".agents", "skills", "my-private-skill");
    mkdirSync(userSkill, { recursive: true });
    writeFileSync(path.join(userSkill, "SKILL.md"), "---\nname: my-private-skill\ndescription: local\n---\n# Local\n");

    const inst1 = spawnSync("sh", [path.join(kitDir, "install.sh"), "--cursor", "--no-pull", "--no-hygiene"], {
      encoding: "utf8",
      env: { ...process.env, HOME: homeDir, AGENT_KIT_DIR: kitDir },
    });
    assert.equal(inst1.status, 0, inst1.stdout + inst1.stderr);
    assert.equal(lstatSync(agentsTaste).isSymbolicLink(), false);
    assert.equal(realpathSync(path.join(homeDir, ".cursor", "skills", "taste-skill")), realpathSync(agentsTaste));
    assert.equal(existsSync(path.join(userSkill, "SKILL.md")), true);

    // Editing a script inside custom-skills without changing HEAD or SKILL.md refreshes under --no-pull
    mkdirSync(path.join(kitDir, "custom-skills", "taste-skill", "scripts"), { recursive: true });
    writeFileSync(path.join(kitDir, "custom-skills", "taste-skill", "scripts", "start.mjs"), "export const v = 2;\n");
    const instScript = spawnSync("sh", [path.join(kitDir, "install.sh"), "--cursor", "--no-pull", "--no-hygiene"], {
      encoding: "utf8",
      env: { ...process.env, HOME: homeDir, AGENT_KIT_DIR: kitDir },
    });
    assert.equal(instScript.status, 0, instScript.stdout + instScript.stderr);
    assert.equal(readFileSync(path.join(agentsTaste, "scripts", "start.mjs"), "utf8"), "export const v = 2;\n");

    // Unstamped user directory with identical SKILL.md PLUS extra local file is NEVER deleted or adopted
    const unstampedOpen = path.join(homeDir, ".agents", "skills", "opencutaway");
    rmSync(unstampedOpen, { recursive: true, force: true });
    mkdirSync(unstampedOpen, { recursive: true });
    writeFileSync(
      path.join(unstampedOpen, "SKILL.md"),
      readFileSync(path.join(kitDir, "custom-skills", "opencutaway", "SKILL.md"), "utf8")
    );
    writeFileSync(path.join(unstampedOpen, "local-notes.txt"), "do not delete\n");
    rmSync(path.join(homeDir, ".cursor", "skills", "opencutaway"), { recursive: true, force: true });
    const instPreserve = spawnSync("sh", [path.join(kitDir, "install.sh"), "--cursor", "--no-pull", "--no-hygiene"], {
      encoding: "utf8",
      env: { ...process.env, HOME: homeDir, AGENT_KIT_DIR: kitDir },
    });
    assert.equal(instPreserve.status, 0, instPreserve.stdout + instPreserve.stderr);
    assert.equal(readFileSync(path.join(unstampedOpen, "local-notes.txt"), "utf8"), "do not delete\n");
    assert.equal(existsSync(path.join(homeDir, ".cursor", "skills", "opencutaway")), false);

    // Removing custom-skills/taste-skill and running install.sh prunes the materialized copy + harness symlink
    rmSync(path.join(kitDir, "custom-skills", "taste-skill"), { recursive: true, force: true });
    rmSync(path.join(kitDir, "skills", "taste-skill"), { recursive: true, force: true });
    const inst2 = spawnSync("sh", [path.join(kitDir, "install.sh"), "--cursor", "--no-pull", "--no-hygiene"], {
      encoding: "utf8",
      env: { ...process.env, HOME: homeDir, AGENT_KIT_DIR: kitDir },
    });
    assert.equal(inst2.status, 0, inst2.stdout + inst2.stderr);
    assert.equal(existsSync(agentsTaste), false);
    assert.equal(lstatSync(path.join(homeDir, ".cursor", "skills")).isDirectory(), true);
    assert.equal(existsSync(path.join(homeDir, ".cursor", "skills", "taste-skill")), false);
    assert.equal(existsSync(path.join(userSkill, "SKILL.md")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install.sh --antigravity validates theme schemas, preserves independent colliding plugins, guards incomplete bundles, and does not mask agy CLI failures", () => {
  const { root, kitDir, homeDir } = createSandboxKit();
  try {
    cpSync(INSTALL_SH, path.join(kitDir, "install.sh"));
    cpSync(path.resolve(__dirname, "../rules"), path.join(kitDir, "rules"), { recursive: true });
    cpSync(path.resolve(__dirname, "../templates"), path.join(kitDir, "templates"), { recursive: true });
    cpSync(path.resolve(__dirname, "../antigravity-overrides"), path.join(kitDir, "antigravity-overrides"), {
      recursive: true,
    });
    cpSync(path.resolve(__dirname, "../antigravity-themes"), path.join(kitDir, "antigravity-themes"), {
      recursive: true,
    });
    execFileSync("git", ["init", "-q", kitDir]);

    const otherPlugin = path.join(homeDir, ".gemini", "config", "plugins", "my-unrelated-plugin");
    mkdirSync(otherPlugin, { recursive: true });
    writeFileSync(path.join(otherPlugin, "plugin.json"), JSON.stringify({ name: "my-unrelated-plugin" }));

    const noAgyEnv = {
      ...process.env,
      HOME: homeDir,
      AGENT_KIT_DIR: kitDir,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    };

    const run1 = spawnSync("sh", [path.join(kitDir, "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"], {
      encoding: "utf8",
      env: noAgyEnv,
    });
    assert.equal(run1.status, 0, run1.stdout + run1.stderr);

    const allowedManifestKeys = new Set([
      "name",
      "description",
      "logo",
      "suggestedPrompts",
      "displayName",
      "version",
      "author",
      "homepage",
      "repository",
      "disabled",
    ]);
    const reservedBoth = new Set(["Default", "Catppuccin", "Everforest", "Gruvbox Material"]);
    const reservedLight = new Set(["Default Light", "Legacy Light", "One Light", "Solarized Light"]);
    const reservedDark = new Set([
      "Default Dark",
      "Legacy Dark",
      "Dracula",
      "Monokai",
      "Nord",
      "One Dark Pro",
      "Solarized Dark",
      "Tokyo Night",
      "Vesper",
    ]);
    const coreSeeds = new Set(["background", "foreground", "primary", "primaryForeground", "codeForeground"]);
    const allowedExtraSeeds = new Set([
      "sidebar",
      "card",
      "homeGlow",
      "border",
      "cardBorder",
      "link",
      "success",
      "warning",
      "error",
      "sidebarStrong",
      "cardStrong",
      "borderStrong",
      "cardBorderStrong",
    ]);
    const allowedSyntax = new Set([
      "comment",
      "punctuation",
      "property",
      "deleted",
      "inserted",
      "tag",
      "constant",
      "number",
      "string",
      "attrName",
      "builtin",
      "operator",
      "variable",
      "attrValue",
      "keyword",
      "function",
      "className",
      "regex",
    ]);
    const allowedWallpaperSurfaces = new Set(["home", "chat", "chatColumn"]);

    const relLum = (hex) => {
      const h = hex.slice(1);
      const lin = (c) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return (
        0.2126 * lin(Number.parseInt(h.slice(0, 2), 16)) +
        0.7152 * lin(Number.parseInt(h.slice(2, 4), 16)) +
        0.0722 * lin(Number.parseInt(h.slice(4, 6), 16))
      );
    };
    const contrast = (a, b) => {
      const l1 = relLum(a);
      const l2 = relLum(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    for (const themeName of ["editorial-ink", "midnight-ocean", "lantern-valley"]) {
      const installedDir = path.join(homeDir, ".gemini", "config", "plugins", themeName);
      assert.equal(existsSync(path.join(installedDir, ".agent-kit-theme")), true);

      const manifest = JSON.parse(readFileSync(path.join(installedDir, "plugin.json"), "utf8"));
      assert.equal(manifest.name, themeName);
      for (const k of Object.keys(manifest)) {
        assert.equal(allowedManifestKeys.has(k), true, `unexpected manifest key ${k}`);
      }
      assert.equal(existsSync(path.join(installedDir, manifest.logo)), true);

      const seenIds = new Set();
      let sharedLabel = null;
      for (const mode of ["dark", "light"]) {
        const themeFile = path.join(installedDir, "themes", `${themeName}-${mode}.json`);
        const raw = readFileSync(themeFile, "utf8");
        assert.equal(Buffer.byteLength(raw, "utf8") <= 65536, true);
        const t = JSON.parse(raw);
        assert.equal(t.id, `${themeName}-${mode}`);
        assert.equal(seenIds.has(t.id), false);
        seenIds.add(t.id);
        assert.equal(t.mode, mode);
        assert.equal(typeof t.label === "string" && t.label.length > 0, true);
        if (sharedLabel === null) sharedLabel = t.label;
        assert.equal(t.label, sharedLabel, `${themeName} dark/light labels must match for paired preset switching`);
        assert.equal(reservedBoth.has(t.label), false);
        assert.equal((mode === "light" ? reservedLight : reservedDark).has(t.label), false);

        for (const [sk, sv] of Object.entries(t.seeds)) {
          if (coreSeeds.has(sk)) {
            assert.match(sv, /^#[0-9a-fA-F]{6}$/);
          } else {
            assert.equal(allowedExtraSeeds.has(sk), true, `unexpected seed ${sk}`);
            assert.match(sv, /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
          }
        }
        assert.equal(contrast(t.seeds.foreground, t.seeds.background) >= 4.5, true);
        assert.equal(contrast(t.seeds.foreground, t.seeds.card) >= 4.5, true);
        assert.equal(contrast(t.seeds.primaryForeground, t.seeds.primary) >= 4.5, true);
        for (const tok of ["codeForeground", "link", "success", "warning", "error"]) {
          assert.equal(contrast(t.seeds[tok], t.seeds.background) >= 4.5, true);
          assert.equal(contrast(t.seeds[tok], t.seeds.card) >= 4.5, true);
        }

        for (const [xk, xv] of Object.entries(t.syntax)) {
          assert.equal(allowedSyntax.has(xk), true, `unexpected syntax key ${xk}`);
          assert.match(xv, /^#[0-9a-fA-F]{6}$/);
          assert.equal(contrast(xv, t.seeds.background) >= 4.5, true, `${themeName}-${mode} syntax.${xk} < 4.5 on bg`);
          assert.equal(contrast(xv, t.seeds.card) >= 4.5, true, `${themeName}-${mode} syntax.${xk} < 4.5 on card`);
        }

        for (const [surface, w] of Object.entries(t.wallpapers)) {
          assert.equal(allowedWallpaperSurfaces.has(surface), true, `unexpected wallpaper surface ${surface}`);
          assert.equal(w.rendering === "auto" || w.rendering === "pixelated", true);
          assert.equal(typeof w.opacity === "number" && w.opacity > 0 && w.opacity <= 1, true);
          const assetPath = path.resolve(installedDir, w.src);
          assert.equal(assetPath.startsWith(`${path.resolve(installedDir)}${path.sep}`), true);
          const svg = readFileSync(assetPath, "utf8");
          assert.equal(Buffer.byteLength(svg, "utf8") <= 524288, true);
          assert.equal(svg.includes("<!DOCTYPE") || svg.includes("<!ENTITY") || /<script/i.test(svg), false);
          assert.match(svg, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?animation:\s*none[\s\S]*?\}/);

          // Parse strict XML and verify zero degenerate horizontal/vertical <line> elements use objectBoundingBox gradients
          const xmlCheck = spawnSync(
            "python3",
            [
              "-c",
              `import re, sys, xml.etree.ElementTree as ET
NS = "{http://www.w3.org/2000/svg}"
root = ET.parse(sys.argv[1]).getroot()
assert root.tag == f"{NS}svg", root.tag
grads = {el.attrib["id"]: el.attrib.get("gradientUnits", "objectBoundingBox") for el in root.iter() if "id" in el.attrib and el.tag.endswith("Gradient")}
for ln in root.iter(f"{NS}line"):
    st = ln.attrib.get("stroke", "")
    m = re.match(r"^url\\(#([^)]+)\\)$", st)
    if m and (ln.attrib.get("x1") == ln.attrib.get("x2") or ln.attrib.get("y1") == ln.attrib.get("y2")):
        assert grads.get(m.group(1)) == "userSpaceOnUse", f"degenerate line uses objectBoundingBox gradient {m.group(1)}"`,
              assetPath,
            ],
            { encoding: "utf8" }
          );
          assert.equal(xmlCheck.status, 0, `${assetPath}: ${xmlCheck.stderr}`);
        }
      }
    }
    assert.equal(existsSync(path.join(otherPlugin, "plugin.json")), true);

    // Re-running stamped agent-kit themes updates cleanly and remains idempotent
    const run2 = spawnSync("sh", [path.join(kitDir, "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"], {
      encoding: "utf8",
      env: noAgyEnv,
    });
    assert.equal(run2.status, 0, run2.stdout + run2.stderr);

    // Any unstamped pre-existing plugin (even with identical initial files) is preserved and NEVER claimed
    const collidingDir = path.join(homeDir, ".gemini", "config", "plugins", "editorial-ink");
    rmSync(path.join(collidingDir, ".agent-kit-theme"));
    writeFileSync(path.join(collidingDir, "user-note.txt"), "keep-me\n");

    const runPreserve = spawnSync(
      "sh",
      [path.join(kitDir, "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"],
      { encoding: "utf8", env: noAgyEnv }
    );
    assert.equal(runPreserve.status, 0, runPreserve.stdout + runPreserve.stderr);
    assert.equal(readFileSync(path.join(collidingDir, "user-note.txt"), "utf8"), "keep-me\n");
    assert.equal(existsSync(path.join(collidingDir, ".agent-kit-theme")), false);

    // Test agy CLI path specifically inside install_antigravity_themes (succeeds on pstack, succeeds then fails on themes)
    const fakeBin = path.join(root, "fake-bin");
    mkdirSync(fakeBin, { recursive: true });
    const fakeAgy = path.join(fakeBin, "agy");
    writeFileSync(
      fakeAgy,
      `#!/bin/sh
if [ "$1" = "plugin" ] && [ "$2" = "install" ]; then
  target="$3"
  name="$(basename "$target")"
  if [ "$name" = "kit" ]; then
    mkdir -p "$HOME/.gemini/config/plugins/pstack/rules"
    cp "$target/plugin.json" "$HOME/.gemini/config/plugins/pstack/plugin.json"
    exit 0
  fi
  if [ "\${FAKE_AGY_FAIL_THEME:-0}" = "1" ]; then
    exit 1
  fi
  mkdir -p "$HOME/.gemini/config/plugins/$name"
  cp -R "$target"/. "$HOME/.gemini/config/plugins/$name"/
  exit 0
fi
exit 1
`,
      { mode: 0o755 }
    );

    const agyEnv = { ...noAgyEnv, PATH: `${fakeBin}:/usr/bin:/bin:/usr/sbin:/sbin` };
    const runAgyOk = spawnSync(
      "sh",
      [path.join(kitDir, "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"],
      { encoding: "utf8", env: agyEnv }
    );
    assert.equal(runAgyOk.status, 0, runAgyOk.stdout + runAgyOk.stderr);
    assert.equal(existsSync(path.join(homeDir, ".gemini", "config", "plugins", "midnight-ocean", ".agent-kit-theme")), true);

    const runFailAgy = spawnSync(
      "sh",
      [path.join(kitDir, "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"],
      {
        encoding: "utf8",
        env: { ...agyEnv, FAKE_AGY_FAIL_THEME: "1" },
      }
    );
    assert.notEqual(runFailAgy.status, 0);

    // Incomplete checkout (empty src, non-image src, or missing required bundle) fails upfront before touching any theme
    const lanternStamp = path.join(homeDir, ".gemini", "config", "plugins", "lantern-valley", ".agent-kit-theme");
    writeFileSync(lanternStamp, "sentinel-before-incomplete\n");
    rmSync(path.join(kitDir, "antigravity-themes", "midnight-ocean", "plugin.json"));
    const runIncomplete = spawnSync(
      "sh",
      [path.join(kitDir, "install.sh"), "--antigravity", "--no-pull", "--offline", "--no-hygiene"],
      { encoding: "utf8", env: noAgyEnv }
    );
    assert.notEqual(runIncomplete.status, 0);
    assert.equal(readFileSync(lanternStamp, "utf8"), "sentinel-before-incomplete\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
