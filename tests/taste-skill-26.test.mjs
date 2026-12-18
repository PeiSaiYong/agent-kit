import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  TASTE_CORE_26_REQUIRED_FILES,
  parseSkillSourceUrl,
  verifyCodexCloudPublishOutput,
} from "../scripts/ak-skill.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(HERE, "..");
const AK_SKILL = path.join(KIT_DIR, "scripts", "ak-skill.mjs");
const KIT_TASTE_DIR = path.join(KIT_DIR, "custom-skills", "taste-skill");
const HYDRATE_SCRIPT = path.join(KIT_TASTE_DIR, "scripts", "hydrate-assets.mjs");
const LOOK_SCRIPT = path.join(KIT_TASTE_DIR, "scripts", "look.mjs");

test("parseSkillSourceUrl handles GitHub /releases, /releases/tag/<tag>, and /commit/<sha>", () => {
  const rel = parseSkillSourceUrl("https://github.com/Leonxlnx/taste-skill/releases");
  assert.equal(rel.kind, "git");
  assert.equal(rel.repoUrl, "https://github.com/Leonxlnx/taste-skill.git");
  assert.equal(rel.ref, null);
  assert.equal(rel.subpath, "");

  const tag = parseSkillSourceUrl("https://github.com/Leonxlnx/taste-skill/releases/tag/v2.6.0");
  assert.equal(tag.kind, "git");
  assert.equal(tag.repoUrl, "https://github.com/Leonxlnx/taste-skill.git");
  assert.equal(tag.ref, "v2.6.0");
  assert.equal(tag.refKind, "tag");
  assert.equal(tag.subpath, "");

  const sha = parseSkillSourceUrl("https://github.com/Leonxlnx/taste-skill/commit/bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb");
  assert.equal(sha.kind, "git");
  assert.equal(sha.ref, "bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb");
  assert.equal(sha.subpath, "");
});

test("verifyCodexCloudPublishOutput accepts only standalone lines matching the exact expected version", () => {
  const relId = verifyCodexCloudPublishOutput(
    "Updated plugin.\nCLOUD_RELEASE_VERIFIED:splugrel_6b226574b7e0819185acc45e16e78d7b:2.6.0\n",
    "2.6.0",
    "taste-skill",
    "plugins_test",
    true
  );
  assert.equal(relId, "splugrel_6b226574b7e0819185acc45e16e78d7b");

  // Rejects version prefix match (2.6.01 !== 2.6.0) and inline prose on the same line via subprocess
  const badCheck = spawnSync(
    process.execPath,
    [
      "-e",
      `import(${JSON.stringify(AK_SKILL)}).then(m => m.verifyCodexCloudPublishOutput(process.argv[1], "2.6.0", "taste-skill", "plugins_test", true))`,
      "CLOUD_RELEASE_VERIFIED:splugrel_6b226574b7e0819185acc45e16e78d7b:2.6.01",
    ],
    { encoding: "utf8" }
  );
  assert.notEqual(badCheck.status, 0);

  const inlineCheck = spawnSync(
    process.execPath,
    [
      "-e",
      `import(${JSON.stringify(AK_SKILL)}).then(m => m.verifyCodexCloudPublishOutput(process.argv[1], "2.6.0", "taste-skill", "plugins_test", true))`,
      "Note: CLOUD_RELEASE_VERIFIED:splugrel_6b226574b7e0819185acc45e16e78d7b:2.6.0 ok",
    ],
    { encoding: "utf8" }
  );
  assert.notEqual(inlineCheck.status, 0);
});

test("hydrate-assets.mjs answers --help, upgrades stale cache symlinks and .taste-core-2.6 dirs, and refuses unknown non-empty dirs", () => {
  const helpRun = spawnSync(process.execPath, [HYDRATE_SCRIPT, "--help"], { encoding: "utf8" });
  assert.equal(helpRun.status, 0);
  assert.match(helpRun.stdout, /Usage: node scripts\/hydrate-assets\.mjs/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taste-hydrate-26-"));
  try {
    const fakeHome = path.join(root, "home");
    const skillCopy = path.join(root, "taste-skill");
    fs.mkdirSync(path.join(skillCopy, "scripts"), { recursive: true });
    fs.cpSync(HYDRATE_SCRIPT, path.join(skillCopy, "scripts", "hydrate-assets.mjs"));
    const copyHydrate = path.join(skillCopy, "scripts", "hydrate-assets.mjs");

    const populateSentinels = (dir) => {
      fs.mkdirSync(path.join(dir, "effects"), { recursive: true });
      fs.mkdirSync(path.join(dir, "layout"), { recursive: true });
      fs.writeFileSync(path.join(dir, "effects", "fx.js"), "export const color = {};\n");
      fs.writeFileSync(path.join(dir, "effects", "pick.js"), "export const pick = () => {};\n");
      fs.writeFileSync(path.join(dir, "layout", "check.mjs"), "// check\n");
      fs.writeFileSync(path.join(dir, "system.css"), "/* css */\n");
      fs.writeFileSync(path.join(dir, "starter.html"), "<!doctype html>\n");
    };

    // 1. Stale cache symlink (pointing to old 952435f63ace slot) must report missing on --check and upgrade to fresh dtfRoot
    const oldCache = path.join(fakeHome, ".cache", "agent-kit", "taste-skill-assets-952435f63ace", "assets");
    populateSentinels(oldCache);
    fs.symlinkSync(oldCache, path.join(skillCopy, "assets"));

    const chkStale = spawnSync(process.execPath, [copyHydrate, "--check", "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(chkStale.status, 1);
    assert.equal(JSON.parse(chkStale.stdout).status, "missing");

    const freshDtf = path.join(fakeHome, ".agents", "skills", "design-taste-frontend", "assets");
    populateSentinels(freshDtf);
    const upg1 = spawnSync(process.execPath, [copyHydrate, "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(upg1.status, 0, upg1.stdout + upg1.stderr);
    assert.equal(fs.readlinkSync(path.join(skillCopy, "assets")), freshDtf);

    // 2. Partial .taste-core-2.6 directory upgrades cleanly to full symlink
    fs.unlinkSync(path.join(skillCopy, "assets"));
    fs.mkdirSync(path.join(skillCopy, "assets", "fonts"), { recursive: true });
    fs.writeFileSync(path.join(skillCopy, "assets", ".taste-core-2.6"), "2.6.0\n");
    const upg2 = spawnSync(process.execPath, [copyHydrate, "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(upg2.status, 0, upg2.stdout + upg2.stderr);
    assert.equal(fs.lstatSync(path.join(skillCopy, "assets")).isSymbolicLink(), true);

    // 3. Arbitrary non-empty assets/ directory WITHOUT .taste-core-2.6 is refused safely
    fs.unlinkSync(path.join(skillCopy, "assets"));
    fs.mkdirSync(path.join(skillCopy, "assets"), { recursive: true });
    fs.writeFileSync(path.join(skillCopy, "assets", "user-file.txt"), "do not delete\n");
    const refused = spawnSync(process.execPath, [copyHydrate, "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(refused.status, 1);
    assert.equal(fs.existsSync(path.join(skillCopy, "assets", "user-file.txt")), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ak-skill sync-cloud --dry-run hermetically packages Taste Skill 2.6.0 with taste-copywriting and all 27 core asset files", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "taste-cloud-home-"));
  try {
    const assetsRoot = path.join(fakeHome, ".agents", "skills", "design-taste-frontend", "assets");
    for (const relFile of TASTE_CORE_26_REQUIRED_FILES) {
      const dst = path.join(assetsRoot, relFile);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, "fixture\n");
    }

    const res = spawnSync(
      process.execPath,
      [AK_SKILL, "--home-dir", fakeHome, "--kit-dir", KIT_DIR, "sync-cloud", "taste-skill", "--dry-run", "--json"],
      { encoding: "utf8" }
    );
    assert.equal(res.status, 0, res.stdout + res.stderr);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.action, "sync-cloud (dry-run)");
    assert.equal(payload.plugins.length, 1);
    const p = payload.plugins[0];
    assert.equal(p.target, "taste-skill");
    assert.equal(p.version, "2.6.0");
    assert.equal(p.includesCopywriting, true);
    assert.equal(p.coreAssetGroups, 8);
    assert.ok(p.zipBytes > 500_000 && p.zipBytes < 10_000_000, `unexpected zipBytes: ${p.zipBytes}`);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

function hasLocalChromeBinary() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return true;
  const macPaths = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ];
  if (macPaths.some((p) => fs.existsSync(p))) return true;
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
    const which = spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" });
    if (which.status === 0 && which.stdout.trim()) return true;
  }
  return false;
}

test("live Taste Skill 2.6 style.mjs and look.mjs run hermetically from repository checkout across desktop and phone viewports", (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "taste-26-live-"));
  try {
    // Hermetic copy of repository custom-skills/taste-skill skipping any assets symlink so nothing writes outside work
    const skillCopy = path.join(work, "skill-copy");
    fs.cpSync(KIT_TASTE_DIR, skillCopy, {
      recursive: true,
      filter: (src) => path.basename(src) !== "assets",
    });
    fs.rmSync(path.join(skillCopy, "assets"), { recursive: true, force: true });
    for (const slug of ["figtree", "familjen-grotesk", "instrument-sans", "public-sans"]) {
      const fdir = path.join(skillCopy, "assets", "fonts", slug);
      fs.mkdirSync(fdir, { recursive: true });
      fs.writeFileSync(path.join(fdir, "font.css"), "/* font */\n");
      fs.writeFileSync(path.join(fdir, "OFL.txt"), "OFL\n");
      fs.writeFileSync(path.join(fdir, "latin.woff2"), "woff2");
    }
    const siteDir = path.join(work, "site");
    fs.mkdirSync(siteDir, { recursive: true });

    const draw = spawnSync(
      process.execPath,
      [path.join(skillCopy, "scripts", "style.mjs"), "software", "invoice reconciliation for accounting practices, book a demo"],
      { cwd: siteDir, encoding: "utf8", timeout: 30000 }
    );
    assert.equal(draw.status, 0, draw.stdout + draw.stderr);
    assert.ok(draw.stdout.trim().length > 20);

    if (!hasLocalChromeBinary()) {
      t.skip("Chrome/Chromium binary not installed on host; skipping look.mjs browser capture");
      return;
    }

    fs.writeFileSync(
      path.join(siteDir, "index.html"),
      `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Ledgerline - Invoice matching for accounting practices</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #fbfaf7; color: #161615; }
    header, main { max-width: 1120px; margin: 0 auto; padding: 28px 24px; }
    h1 { font-size: clamp(2rem, 4.5vw, 3.5rem); line-height: 1.08; margin: 0 0 16px; max-width: 16ch; }
    p { font-size: 1.125rem; line-height: 1.5; max-width: 52ch; margin: 0 0 24px; }
    a.cta { display: inline-block; padding: 14px 22px; background: #161615; color: #fbfaf7; text-decoration: none; border-radius: 6px; font-weight: 600; }
  </style>
</head>
<body>
  <header><nav aria-label="Primary"><a href="#how">How it works</a></nav></header>
  <main>
    <section id="opening">
      <h1>Match supplier invoices across 14 currencies</h1>
      <p>Built for accounting practices closing monthly books without manual spreadsheet checks.</p>
      <a class="cta" href="#demo">Book a live demo</a>
    </section>
  </main>
</body>
</html>\n`
    );

    const look = spawnSync(process.execPath, [LOOK_SCRIPT, "index.html", "--kind", "software", "--quick", "--json"], {
      cwd: siteDir,
      encoding: "utf8",
      timeout: 60000,
    });
    assert.ok(look.status === 0 || look.status === 1, `unexpected look exit ${look.status}: ${look.stderr}`);
    const report = JSON.parse(look.stdout);
    assert.equal(report.format, "taste-look/1");
    assert.equal(report.views.length, 2);
    assert.equal(fs.existsSync(path.join(siteDir, ".taste-skill", "look", "overview.jpg")), true);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
