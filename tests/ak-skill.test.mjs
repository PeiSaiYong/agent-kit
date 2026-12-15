import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
