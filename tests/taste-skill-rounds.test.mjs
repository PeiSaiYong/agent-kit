import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  clampRounds,
  maxRounds,
  resolveRoundContext,
  computeContentFp,
  beginConsistencyRound,
  finishConsistencyRound,
  beginGateRound,
  closePageRounds,
} from '../custom-skills/taste-skill/scripts/rounds.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const SKILL = path.join(REPO, 'custom-skills', 'taste-skill');
const CONSISTENCY = path.join(SKILL, 'scripts', 'consistency.mjs');
const GATE = path.join(SKILL, 'scripts', 'gate.mjs');

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('clampRounds enforces hard 2-round maximum regardless of higher requested values', () => {
  assert.equal(maxRounds(), 2);
  assert.equal(clampRounds(5), 2);
  assert.equal(clampRounds(10), 2);
  assert.equal(clampRounds(2), 2);
  assert.equal(clampRounds(1), 1);
  assert.equal(clampRounds(undefined), 2);
});

test('shared per-page 2-round state machine across consistency.mjs and gate.mjs + multi-page isolation', async () => {
  const dir = mkTmp('ts-rounds-unit-');
  try {
    const indexFile = path.join(dir, 'index.html');
    const aboutFile = path.join(dir, 'about.html');
    fs.writeFileSync(indexFile, '<!doctype html><html><body><h1>Home v1</h1></body></html>\n');
    fs.writeFileSync(aboutFile, '<!doctype html><html><body><h1>About v1</h1></body></html>\n');

    fs.mkdirSync(path.join(dir, '.taste-skill'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.taste-skill', 'build.json'), JSON.stringify({ page: 'index.html', rounds: 5, start: new Date().toISOString() }));

    const idxCtx = resolveRoundContext({ target: indexFile, cwd: dir, skillDir: SKILL });
    const abtCtx = resolveRoundContext({ target: aboutFile, cwd: dir, skillDir: SKILL });
    assert.equal(idxCtx.pageKey, 'index.html');
    assert.equal(abtCtx.pageKey, 'about.html');

    // Round 1 on index.html via consistency.mjs
    const fp1 = await computeContentFp(idxCtx);
    const r1 = beginConsistencyRound(idxCtx, fp1);
    assert.equal(r1.allowed, true);
    assert.equal(r1.round, 1);
    assert.equal(r1.max, 2);

    const fakeRepPath = path.join(dir, '.taste-skill', 'consistency', 'report.json');
    fs.mkdirSync(path.dirname(fakeRepPath), { recursive: true });
    fs.writeFileSync(fakeRepPath, JSON.stringify({
      pageKey: 'index.html',
      contentFp: fp1,
      widths: [{ width: 1440, screens: 2, findings: [] }, { width: 390, screens: 3, findings: [] }],
      sweep: { widths: [1280, 1152, 1024, 896, 768], findings: [] },
      narrow: { width: 320, findings: [] },
      hidden: { screens: 4 },
      counts: { FAIL: 2, WARN: 1 },
    }));
    finishConsistencyRound(idxCtx, {
      crashedAll: false,
      reportPath: fakeRepPath,
      outDir: path.dirname(fakeRepPath),
      counts: { FAIL: 2, WARN: 1 },
      meta: { kind: 'software', category: 'tool', primary: 'Start trial', root: '', fullModules: true },
    });

    // Duplicate consistency.mjs call on unchanged FP1 is blocked immediately
    const dup = beginConsistencyRound(idxCtx, fp1);
    assert.equal(dup.allowed, false);
    assert.equal(dup.reason, 'unchanged');
    assert.equal(dup.round, 1);

    // Calling gate.mjs on unchanged FP1 stays in Round 1 and reuses consistency report
    const g1 = beginGateRound(idxCtx, fp1, { opts: { kind: 'software', category: 'tool', primary: 'Start trial', root: null } });
    assert.equal(g1.allowed, true);
    assert.equal(g1.round, 1);
    assert.ok(g1.reuseConsistency && g1.reuseConsistency.report);

    // Edit index.html -> Round 2 of 2
    fs.writeFileSync(indexFile, '<!doctype html><html><body><h1>Home v2</h1></body></html>\n');
    const fp2 = await computeContentFp(idxCtx);
    assert.notEqual(fp1, fp2);
    const r2 = beginConsistencyRound(idxCtx, fp2);
    assert.equal(r2.allowed, true);
    assert.equal(r2.round, 2);
    finishConsistencyRound(idxCtx, { crashedAll: false, reportPath: fakeRepPath, outDir: path.dirname(fakeRepPath), counts: { FAIL: 1, WARN: 0 }, meta: { kind: 'software', category: 'tool', primary: 'Start trial', root: '', fullModules: true } });

    // Edit index.html again -> Round 3 attempt via consistency.mjs is hard-capped & closes build.json
    fs.writeFileSync(indexFile, '<!doctype html><html><body><h1>Home v3</h1></body></html>\n');
    const fp3 = await computeContentFp(idxCtx);
    const r3 = beginConsistencyRound(idxCtx, fp3);
    assert.equal(r3.allowed, false);
    assert.equal(r3.reason, 'cap');
    assert.equal(r3.round, 2);
    assert.equal(fs.existsSync(path.join(dir, '.taste-skill', 'build.json')), false);
    assert.equal(fs.existsSync(path.join(dir, '.taste-skill', 'build.done.json')), true);

    // Subsequent gate.mjs attempt on index.html is also closed
    const g3 = beginGateRound(idxCtx, fp3);
    assert.equal(g3.allowed, false);
    assert.equal(g3.reason, 'closed');

    // Meanwhile about.html is completely independent and still gets its own 2 rounds
    const afp1 = await computeContentFp(abtCtx);
    const ar1 = beginConsistencyRound(abtCtx, afp1);
    assert.equal(ar1.allowed, true);
    assert.equal(ar1.round, 1);
    closePageRounds(abtCtx, 'pass', { FAIL: 0, WARN: 0 });
    const ar2 = beginConsistencyRound(abtCtx, afp1);
    assert.equal(ar2.allowed, false);
    assert.equal(ar2.reason, 'closed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('edge cases: nested dist/, sibling edits with package.json, --rounds 1, bounded crash retries, early hook, bad --root, and cross-page --out rejection', async () => {
  const dir = mkTmp('ts-rounds-edges-');
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"demo"}\n');
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
    const distIdx = path.join(dir, 'dist', 'index.html');
    const distAbt = path.join(dir, 'dist', 'about.html');
    fs.writeFileSync(distIdx, '<!doctype html><html><body><h1>Dist Home</h1></body></html>\n');
    fs.writeFileSync(distAbt, '<!doctype html><html><body><h1>Dist About v1</h1></body></html>\n');

    // Arm dist/index.html with --rounds 1 at project root
    fs.mkdirSync(path.join(dir, '.taste-skill'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.taste-skill', 'build.json'), JSON.stringify({ page: 'dist/index.html', root: 'dist', rounds: 1, start: new Date().toISOString() }));
    // Simulate output-only nested dist/.taste-skill/consistency - must NOT hijack project root
    fs.mkdirSync(path.join(dir, 'dist', '.taste-skill', 'consistency'), { recursive: true });

    const ctx = resolveRoundContext({ target: distIdx, cwd: dir, root: 'dist', skillDir: SKILL });
    assert.equal(ctx.projDir, dir);
    assert.equal(ctx.pageKey, 'dist/index.html');

    // Invalid --root on consistency.mjs exits 2 BEFORE allocating Round 1
    const badRoot = spawnSync(process.execPath, [CONSISTENCY, distIdx, '--root', path.join(dir, 'nonexistent-sub')], { cwd: dir, encoding: 'utf8' });
    assert.equal(badRoot.status, 2);

    // Editing sibling dist/about.html must NOT change dist/index.html's contentFp
    const fpBefore = await computeContentFp(ctx, 'dist');
    fs.writeFileSync(distAbt, '<!doctype html><html><body><h1>Dist About v2</h1></body></html>\n');
    const fpAfterSibling = await computeContentFp(ctx, 'dist');
    assert.equal(fpBefore, fpAfterSibling);

    // First-round crash grants 1 retry only, then stops retrying on crash #2
    const c1 = beginConsistencyRound(ctx, fpBefore);
    assert.equal(c1.allowed, true);
    assert.equal(c1.max, 1);
    finishConsistencyRound(ctx, { tracked: true, crashedAll: true });
    const cRetry = beginConsistencyRound(ctx, fpBefore);
    assert.equal(cRetry.allowed, true);
    assert.equal(cRetry.round, 1);
    finishConsistencyRound(ctx, { tracked: true, crashedAll: true });
    const cThirdCrash = beginConsistencyRound(ctx, fpBefore);
    assert.equal(cThirdCrash.allowed, false); // 2 crashes in a row -> no unlimited retries

    // Test cross-page report reuse rejection + early hook exemption on dist/about.html (with rounds: 2)
    fs.writeFileSync(path.join(dir, '.taste-skill', 'build.json'), JSON.stringify({ page: 'dist/about.html', root: 'dist', rounds: 2, start: new Date().toISOString() }));
    const abtCtx = resolveRoundContext({ target: distAbt, cwd: dir, root: 'dist', skillDir: SKILL });
    const afp1 = await computeContentFp(abtCtx, 'dist');
    const ar1 = beginConsistencyRound(abtCtx, afp1);
    assert.equal(ar1.allowed, true);
    const wrongRep = path.join(dir, 'shared-report.json');
    fs.writeFileSync(wrongRep, JSON.stringify({
      pageKey: 'dist/index.html', // wrong page!
      contentFp: afp1,
      widths: [{ width: 1440, screens: 1, findings: [] }, { width: 390, screens: 1, findings: [] }],
      sweep: { widths: [], findings: [] },
      narrow: { width: 320, findings: [] },
      hidden: { screens: 2 },
    }));
    finishConsistencyRound(abtCtx, { tracked: true, crashedAll: false, reportPath: wrongRep, outDir: dir, counts: { FAIL: 0, WARN: 0 }, meta: { kind: 'software', category: '', primary: '', root: path.join(dir, 'dist'), fullModules: true } });
    const ag1 = beginGateRound(abtCtx, afp1, { opts: { kind: 'software', category: '', primary: '', root: path.join(dir, 'dist') } });
    assert.equal(ag1.reuseConsistency, null); // rejected mismatched pageKey report!

    // Edit dist/about.html and fire an early Stop hook -> must NOT advance round to 2
    fs.writeFileSync(distAbt, '<!doctype html><html><body><h1>Dist About v3</h1></body></html>\n');
    const afp2 = await computeContentFp(abtCtx, 'dist');
    const earlyHook = beginGateRound(abtCtx, afp2, { early: true });
    assert.equal(earlyHook.allowed, true);
    assert.equal(earlyHook.early, true);
    assert.equal(earlyHook.round, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('live Chrome: .mo-cr counter-rolls produces zero cut-text false positives and Round 3 exits in <1s', () => {
  const dir = mkTmp('ts-live-cap-');
  const prof = mkTmp('ts-chrome-prof-');
  try {
    // Symlink assets if available from ~/.agents/skills/taste-skill/assets so counter-rolls moment CSS/JS loads live
    const installedAssets = path.join(os.homedir(), '.agents', 'skills', 'taste-skill', 'assets');
    if (fs.existsSync(installedAssets)) {
      fs.symlinkSync(installedAssets, path.join(dir, 'assets'));
    }

    const writePage = (headline, price) => {
      fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html>
<html lang="en" data-type="software" data-radius="soft" data-buttons="solid">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="page-type" content="software">
  <meta name="site-kind" content="software">
  <title>Ledgerline - Invoice automation for accounting firms</title>
  <meta name="description" content="Automated invoice matching for 400 accounting practices.">
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #f8f8f6; color: #141413; }
    main > section { min-height: 100vh; box-sizing: border-box; padding: 80px 64px; display: flex; align-items: center; }
    .wrap { width: 100%; max-width: 1200px; margin: 0 auto; }
    .mo-cr { display: inline-flex; align-items: baseline; white-space: pre; font-size: 64px; font-weight: 700; }
    .mo-cr__col { display: inline-block; height: 1em; line-height: 1; overflow: hidden; vertical-align: top; font-variant-numeric: tabular-nums; }
    .mo-cr__strip { display: block; }
    .mo-cr__strip span { display: block; height: 1em; line-height: 1; }
    .mo-cr__ch { display: inline-block; line-height: 1; white-space: pre; }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 32px; }
  </style>
</head>
<body>
  <main>
    <section class="hero" id="top">
      <div class="wrap">
        <h1>${headline}</h1>
        <p>Reconciles supplier statements across 14 currencies in 3 minutes.</p>
        <div class="stats">
          <div>
            <p class="t-stat mo-cr" aria-label="${price}"><span class="mo-cr__ch" aria-hidden="true">$</span><span class="mo-cr__col" aria-hidden="true"><span class="mo-cr__strip"><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span></span></span><span class="mo-cr__col" aria-hidden="true"><span class="mo-cr__strip"><span>9</span><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span></span></span></p>
            <p>monthly per practice</p>
          </div>
        </div>
      </div>
    </section>
  </main>
</body>
</html>\n`);
    };

    // Arm gate (even passing --rounds 5 must clamp to 2)
    const arm = spawnSync(process.execPath, [GATE, '--start', 'index.html', '--kind', 'software', '--rounds', '5'], { cwd: dir, encoding: 'utf8' });
    assert.equal(arm.status, 0, arm.stderr);
    assert.match(arm.stdout, /2 rounds/);

    // Round 1: run consistency.mjs across 1440,390 with --quick --json
    writePage('Invoice matching for accounting firms, v1', '$49');
    const run1 = spawnSync(process.execPath, [CONSISTENCY, 'index.html', '--quick', '--widths', '1440,390', '--no-sweep', '--no-tiles', '--no-hidden', '--profile', prof, '--json'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const rep1 = JSON.parse(run1.stdout);
    assert.equal(rep1.round, 1);
    assert.equal(rep1.maxRounds, 2);

    // Assert zero cut-text / overlap-text / orphan findings on .mo-cr
    const allFindings = rep1.widths.flatMap(w => w.findings);
    const crCut = allFindings.filter(f => (f.check === 'cut-text' || f.check === 'overlap-text' || f.check === 'orphan') && /mo-cr/.test(f.sel || '') || /mo-cr/.test(f.msg || ''));
    assert.deepEqual(crCut, [], `Expected zero .mo-cr cut-text findings, got: ${JSON.stringify(crCut)}`);

    // Unchanged rerun of consistency.mjs exits immediately (<1.5s) with capped: true, capReason: 'unchanged'
    const tDup = Date.now();
    const runDup = spawnSync(process.execPath, [CONSISTENCY, 'index.html', '--quick', '--widths', '1440,390', '--profile', prof, '--json'], { cwd: dir, encoding: 'utf8', timeout: 15000 });
    assert.equal(runDup.status, 0);
    assert.ok(Date.now() - tDup < 2000, `Duplicate unchanged run took too long: ${Date.now() - tDup}ms`);
    const repDup = JSON.parse(runDup.stdout);
    assert.equal(repDup.capped, true);
    assert.equal(repDup.capReason, 'unchanged');

    // Round 2: edit page and run consistency.mjs
    writePage('Invoice matching for accounting firms, v2', '$49');
    const run2 = spawnSync(process.execPath, [CONSISTENCY, 'index.html', '--quick', '--widths', '1440,390', '--no-sweep', '--no-tiles', '--no-hidden', '--profile', prof, '--json'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const rep2 = JSON.parse(run2.stdout);
    assert.equal(rep2.round, 2);
    assert.equal(rep2.maxRounds, 2);

    // Round 3 attempt: edit page again -> both consistency.mjs and gate.mjs must hard-stop in <2s without launching Chrome!
    writePage('Invoice matching for accounting firms, v3', '$49');
    const t3 = Date.now();
    const run3 = spawnSync(process.execPath, [CONSISTENCY, 'index.html', '--quick', '--widths', '1440,390', '--profile', prof], { cwd: dir, encoding: 'utf8', timeout: 15000 });
    assert.equal(run3.status, 0);
    assert.ok(Date.now() - t3 < 2000, `Round 3 consistency cap took too long: ${Date.now() - t3}ms`);
    assert.match(run3.stdout, /ROUND CAP REACHED \(2 of 2/);

    const tg3 = Date.now();
    const gate3 = spawnSync(process.execPath, [GATE, 'index.html'], { cwd: dir, encoding: 'utf8', timeout: 15000 });
    assert.equal(gate3.status, 0);
    assert.ok(Date.now() - tg3 < 2000, `Round 3 gate cap took too long: ${Date.now() - tg3}ms`);
    assert.match(gate3.stdout, /GATE: (OPEN|OFF)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(prof, { recursive: true, force: true });
  }
});
