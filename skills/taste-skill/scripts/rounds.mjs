import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HARD_MAX_ROUNDS = 2;
const SKIP_DIR = /^(node_modules|\.git|\.taste-skill|\.next|\.astro|\.svelte-kit|\.cache)$/;
const BUILD_DIR = /^(dist|build|out|coverage|shots|\.vercel|\.output)$/;
const SRC_EXT = /\.(m?js|cjs|jsx|tsx?|vue|svelte|astro|css|scss|html?|json|mdx?)$/i;
const TEXT_EXT = /\.(html?|m?js|cjs|css|scss|jsx|tsx?|vue|svelte|astro|json|mdx?)$/i;
const COOLDOWN_AFTER_CLOSE_MS = 10 * 60 * 1000; // 10 min post-close cooldown prevents in-session bypass, resets for later turns
const STALE_OPEN_MS = 2 * 60 * 60 * 1000;       // 2h idle open build expires cleanly
const LOCK_STALE_MS = 15000;

export const slash = p => String(p).split(path.sep).join('/');

export function maxRounds() {
  return HARD_MAX_ROUNDS;
}

export function clampRounds(requested) {
  const n = Number(requested);
  if (!Number.isFinite(n) || n < 1) return HARD_MAX_ROUNDS;
  return Math.max(1, Math.min(HARD_MAX_ROUNDS, Math.floor(n)));
}

const readJson = (f, d = null) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; }
};

function writeJsonAtomic(f, v) {
  const dir = path.dirname(f);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.json`);
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1) + '\n');
  fs.renameSync(tmp, f);
}

export function effectiveMaxRounds(ctx) {
  if (ctx && ctx.dotDir) {
    const marker = readJson(path.join(ctx.dotDir, 'build.json'), null);
    if (marker && marker.rounds !== undefined) return clampRounds(marker.rounds);
  }
  return HARD_MAX_ROUNDS;
}

const sleepSync = ms => {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { const t = Date.now() + ms; while (Date.now() < t) { /* spin */ } }
};

export function withDirLock(lockBaseDir, lockName, fn) {
  fs.mkdirSync(lockBaseDir, { recursive: true });
  const lockDir = path.join(lockBaseDir, `.lock-${lockName}`);
  let acquired = false;
  // Wait past LOCK_STALE_MS (640 * 25ms = 16s) so stale locks are reclaimed deterministically before proceeding
  for (let i = 0; i < 640; i++) {
    try {
      fs.mkdirSync(lockDir);
      acquired = true;
      break;
    } catch {
      try {
        const st = fs.statSync(lockDir);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch { /* unlocked concurrently */ }
      sleepSync(25);
    }
  }
  if (!acquired) {
    try { fs.rmSync(lockDir, { recursive: true, force: true }); fs.mkdirSync(lockDir); acquired = true; } catch { /* last-resort contended */ }
  }
  try {
    return fn();
  } finally {
    if (acquired) {
      try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch { /* ok */ }
    }
  }
}

function withPageLock(dotDir, pageKey, fn) {
  const hash = crypto.createHash('sha1').update(String(pageKey)).digest('hex').slice(0, 10);
  return withDirLock(path.join(dotDir, 'rounds'), hash, fn);
}

const isUrl = s => typeof s === 'string' && /^https?:\/\//i.test(s);

function cleanUrlKey(raw) {
  try {
    const u = new URL(raw);
    const host = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname) ? 'localhost' : u.hostname.toLowerCase();
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    let p = decodeURIComponent(u.pathname || '/').replace(/\/index\.html?$/i, '/');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return `url://${host}:${port}${p || '/'}${u.search || ''}${u.hash || ''}`;
  } catch {
    return `url://${String(raw).trim()}`;
  }
}

function ancestors(startDir, limit = 3) {
  const home = path.resolve(os.homedir() || '/'), tmp = path.resolve(os.tmpdir() || '/tmp');
  const out = [];
  let cur = path.resolve(startDir);
  for (let i = 0; i < limit; i++) {
    out.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur || parent === home || parent === tmp || parent === '/') break;
    cur = parent;
  }
  return out;
}

function hasActiveBuildDot(dir) {
  const dot = path.join(dir, '.taste-skill');
  if (!fs.existsSync(dot)) return false;
  if (fs.existsSync(path.join(dot, 'build.json'))) return true;
  const g = readJson(path.join(dot, 'gate.json'), null);
  return !!(g && typeof g.start === 'string' && /^(active|fail|error)$/.test(g.status || ''));
}

function hasProjectStateDot(dir) {
  const dot = path.join(dir, '.taste-skill');
  if (!fs.existsSync(dot)) return false;
  return ['build.json', 'build.done.json', 'gate.json', 'rounds'].some(name => fs.existsSync(path.join(dot, name)));
}

export function resolveRoundContext({ target, cwd = process.cwd(), root = null, outDir = null, skillDir = null, projDir: explicitProj = null }) {
  const resolvedSkill = skillDir ? path.resolve(skillDir) : null;
  let file = null;
  if (!isUrl(target)) {
    const rawPath = /^file:/i.test(target) ? fileURLToPath(target) : target;
    file = path.resolve(cwd, rawPath);
    try { if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html'); } catch { /* missing */ }
  }

  // Never write round markers inside the skill folder itself (e.g. benchmarking assets/starter.html)
  if (file && resolvedSkill && (file === resolvedSkill || file.startsWith(resolvedSkill + path.sep))) {
    if (outDir) {
      const resolvedOut = path.resolve(cwd, outDir);
      if (!resolvedOut.startsWith(resolvedSkill + path.sep) && resolvedOut !== resolvedSkill) {
        const rel = slash(path.relative(resolvedSkill, file));
        return { skip: false, projDir: resolvedOut, dotDir: path.join(resolvedOut, '.taste-skill-rounds'), pageKey: rel, file, url: null };
      }
    }
    return { skip: true, projDir: null, dotDir: null, pageKey: slash(file), file, url: null };
  }

  let projDir = explicitProj ? path.resolve(explicitProj) : null;
  if (!projDir) {
    const startSearch = file ? path.dirname(file) : path.resolve(cwd);
    const innerToOuter = [...ancestors(startSearch, 3), ...ancestors(cwd, 2)].filter((d, i, a) => a.indexOf(d) === i);
    // Prefer an active armed build (innermost first, matching gate.mjs findProject), else outermost project state dir
    const active = innerToOuter.find(hasActiveBuildDot);
    const anyState = [...innerToOuter].reverse().find(hasProjectStateDot);
    if (active) projDir = active;
    else if (anyState) projDir = anyState;
    else if (file) {
      const resolvedCwd = path.resolve(cwd);
      const inCwd = file === resolvedCwd || file.startsWith(resolvedCwd + path.sep);
      const cwdIsProj = inCwd && (fs.existsSync(path.join(resolvedCwd, 'package.json')) || fs.existsSync(path.join(resolvedCwd, '.git')));
      projDir = cwdIsProj ? resolvedCwd : (root ? path.resolve(cwd, root) : path.dirname(file));
    } else {
      projDir = path.resolve(cwd);
    }
  }

  const dotDir = path.join(projDir, '.taste-skill');
  let pageKey;
  if (isUrl(target)) pageKey = cleanUrlKey(target);
  else {
    const rel = slash(path.relative(projDir, file));
    pageKey = (!rel || rel.startsWith('..') || path.isAbsolute(rel)) ? slash(file) : rel;
  }
  return { skip: false, projDir, dotDir, pageKey, file, url: isUrl(target) ? target : null };
}

function pageRoundFile(dotDir, pageKey) {
  const slug = String(pageKey).replace(/^url:\/\//, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'page';
  const hash = crypto.createHash('sha1').update(String(pageKey)).digest('hex').slice(0, 8);
  return path.join(dotDir, 'rounds', `${slug}-${hash}.json`);
}

function isExpired(entry, now = Date.now()) {
  if (!entry || typeof entry !== 'object') return true;
  const closedTs = Date.parse(entry.closedAt || entry.updatedAt || '');
  if (entry.closed) return !Number.isFinite(closedTs) || (now - closedTs > COOLDOWN_AFTER_CLOSE_MS);
  const updatedTs = Date.parse(entry.updatedAt || '');
  return !Number.isFinite(updatedTs) || (now - updatedTs > STALE_OPEN_MS);
}

// Local file reference walk for fast, page-scoped content fingerprinting (<20ms)
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m => [m[1].toLowerCase(), m[3] ?? m[4] ?? m[5]]));
const isLocalRef = r => r && !/^(https?:|data:|blob:|mailto:|tel:|#|javascript:|\/\/)/i.test(r.trim());
const stripRef = r => decodeURIComponent(r.trim().split(/[?#]/)[0]);
const jsRefs = t => [...t.matchAll(/\b(?:import|export)\s*(?:[\w*{}\s,$]+\s*from\s*)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)].map(m => m[1] || m[2]).filter(r => /^\.{0,2}\//.test(r));
const cssRefs = t => [...t.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)|url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m => m[1] || m[2]);

function refsOf(file, text, root) {
  const out = [], dir = path.dirname(file), ext = path.extname(file).toLowerCase();
  const add = r => { if (!isLocalRef(r)) return; try { const s = stripRef(r); if (s) out.push(s.startsWith('/') ? path.join(root, s) : path.resolve(dir, s)); } catch { /* bad escape */ } };
  if (ext === '.html' || ext === '.htm') {
    for (const m of text.matchAll(/<(link|script|img|source|video|audio|iframe|image|use)\b[^>]*>/gi)) {
      const a = attrs(m[0]);
      if (m[1].toLowerCase() === 'link' && !/stylesheet|modulepreload|preload|icon|manifest/i.test(a.rel || '')) continue;
      for (const k of ['src', 'href', 'poster', 'xlink:href']) if (a[k]) add(a[k]);
      if (a.srcset) for (const s of a.srcset.split(',')) add(s.trim().split(/\s+/)[0]);
    }
    for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) if (!/\bsrc\s*=/.test(m[1])) for (const r of jsRefs(m[2])) add(r);
    for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) for (const r of cssRefs(m[1])) add(r);
  } else if (/^\.(m?js)$/.test(ext)) for (const r of jsRefs(text)) add(r);
  else if (ext === '.css') for (const r of cssRefs(text)) add(r);
  return out;
}

function walkFiles(page, root) {
  const seen = new Set([page]), queue = [page];
  while (queue.length && seen.size < 600) {
    const f = queue.shift();
    if (!/\.(html?|m?js|css)$/i.test(f)) continue;
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const r of refsOf(f, t, root)) {
      try { if (!seen.has(r) && fs.existsSync(r) && fs.statSync(r).isFile()) { seen.add(r); queue.push(r); } } catch { /* skip */ }
    }
  }
  return [...seen];
}

function scanProjectSources(proj) {
  const out = [];
  const go = (d, depth) => {
    if (out.length >= 3000 || depth > 8) return;
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIR.test(e.name) && !BUILD_DIR.test(e.name)) go(p, depth + 1); }
      else if (SRC_EXT.test(e.name) && !/^(package-lock|pnpm-lock|yarn)\b/.test(e.name)) out.push(p);
    }
  };
  for (const d of ['src', 'app', 'pages', 'components', 'lib', 'public']) go(path.join(proj, d), 0);
  try {
    for (const e of fs.readdirSync(proj, { withFileTypes: true })) {
      if (e.isFile() && SRC_EXT.test(e.name) && !/lock/i.test(e.name)) out.push(path.join(proj, e.name));
      else if (!out.length && e.isDirectory() && !SKIP_DIR.test(e.name) && !/^shots$/i.test(e.name)) go(path.join(proj, e.name), 6);
    }
  } catch { /* none */ }
  return out;
}

export async function computeContentFp(ctx, resolvedRootDir = null) {
  if (!ctx || ctx.skip) return 'untracked';
  const fp = crypto.createHash('sha1');
  fp.update(ctx.pageKey + '\0');
  const rootDir = resolvedRootDir ? path.resolve(ctx.projDir || process.cwd(), resolvedRootDir) : (ctx.file ? path.dirname(ctx.file) : ctx.projDir);
  const walked = ctx.file && fs.existsSync(ctx.file) ? walkFiles(ctx.file, rootDir) : [];
  const files = [...new Set([...walked, ...(ctx.url && ctx.projDir ? scanProjectSources(ctx.projDir) : [])])].sort();
  for (const f of files) {
    try {
      const st = fs.statSync(f);
      const rel = ctx.projDir ? slash(path.relative(ctx.projDir, f)) : slash(f);
      fp.update(rel + '\0');
      if (TEXT_EXT.test(f) && st.size < 2e6) fp.update(fs.readFileSync(f));
      else fp.update(`${st.size}:${Math.round(st.mtimeMs)}`);
      fp.update('\0');
    } catch { /* vanished */ }
  }
  if (ctx.url) {
    try {
      const res = await fetch(ctx.url, { signal: AbortSignal.timeout(1500), headers: { 'cache-control': 'no-cache' } });
      const body = await res.text();
      fp.update('url-body\0' + body + '\0');
    } catch { /* dev server not up yet or unreachable */ }
  }
  return fp.digest('hex').slice(0, 16);
}

function closeSinglePageBuildIfMatching(ctx, max) {
  if (!ctx || !ctx.dotDir) return;
  try {
    const markerFile = path.join(ctx.dotDir, 'build.json');
    const stateFile = path.join(ctx.dotDir, 'gate.json');
    const marker = readJson(markerFile, null);
    if (!marker || typeof marker !== 'object') return;
    const mKey = marker.url ? cleanUrlKey(marker.url) : (typeof marker.page === 'string' && marker.page ? slash(marker.page) : 'index.html');
    if (mKey !== ctx.pageKey) return;
    withDirLock(ctx.dotDir, 'gate-json', () => {
      const state = readJson(stateFile, {}) || {};
      Object.assign(state, { start: marker.start || state.start || new Date().toISOString(), status: 'open', openTold: true, round: max, max, at: new Date().toISOString() });
      writeJsonAtomic(stateFile, state);
    });
    try { fs.renameSync(markerFile, path.join(ctx.dotDir, 'build.done.json')); }
    catch { try { fs.copyFileSync(markerFile, path.join(ctx.dotDir, 'build.done.json')); fs.rmSync(markerFile, { force: true }); } catch { /* ok */ } }
  } catch { /* non-fatal */ }
}

export function readPageRound(ctx) {
  if (!ctx || ctx.skip || !ctx.dotDir) return null;
  const file = pageRoundFile(ctx.dotDir, ctx.pageKey);
  const entry = readJson(file, null);
  return isExpired(entry) ? null : entry;
}

export function clearGateToken(ctx) {
  if (!ctx || ctx.skip || !ctx.dotDir) return;
  withPageLock(ctx.dotDir, ctx.pageKey, () => {
    const file = pageRoundFile(ctx.dotDir, ctx.pageKey);
    const entry = readJson(file, null);
    if (entry && entry.gateToken) {
      delete entry.gateToken;
      writeJsonAtomic(file, entry);
    }
  });
}

export function beginConsistencyRound(ctx, contentFp) {
  const max = effectiveMaxRounds(ctx);
  if (!ctx || ctx.skip) return { allowed: true, tracked: false, round: 1, max };
  return withPageLock(ctx.dotDir, ctx.pageKey, () => {
    const file = pageRoundFile(ctx.dotDir, ctx.pageKey);
    const nowIso = new Date().toISOString();
    let entry = readJson(file, null);
    if (isExpired(entry)) entry = null;

    const token = process.env.TASTE_GATE_TOKEN || '';
    if (token && entry && entry.gateToken && token === entry.gateToken) {
      delete entry.gateToken;
      entry.updatedAt = nowIso;
      writeJsonAtomic(file, entry);
      return { allowed: true, tracked: false, fromGate: true, round: entry.round || 1, max };
    }

    if (entry && entry.closed) {
      return { allowed: false, tracked: true, reason: 'closed', round: entry.round || max, max, entry };
    }
    if (!entry || entry.round === 0) {
      const priorCrashes = entry ? (entry.crashes || 0) : 0;
      entry = { pageKey: ctx.pageKey, round: 1, max, prevFp: null, lastFp: contentFp, directCallsInRound: 1, gateRanInRound: false, closed: false, crashes: priorCrashes, updatedAt: nowIso };
      writeJsonAtomic(file, entry);
      return { allowed: true, tracked: true, round: 1, max, entry };
    }
    entry.max = max;
    if (entry.lastFp === contentFp) {
      if ((entry.directCallsInRound || 0) >= 1 || entry.gateRanInRound) {
        return { allowed: false, tracked: true, reason: 'unchanged', round: entry.round, max, entry };
      }
      entry.directCallsInRound = 1;
      entry.updatedAt = nowIso;
      writeJsonAtomic(file, entry);
      return { allowed: true, tracked: true, round: entry.round, max, entry };
    }
    if ((entry.round || 1) >= max) {
      entry.closed = true;
      entry.closedReason = 'cap';
      entry.closedAt = nowIso;
      entry.updatedAt = nowIso;
      writeJsonAtomic(file, entry);
      closeSinglePageBuildIfMatching(ctx, max);
      return { allowed: false, tracked: true, reason: 'cap', round: max, max, entry };
    }
    entry = {
      ...entry,
      round: (entry.round || 1) + 1,
      max,
      prevFp: entry.lastFp,
      lastFp: contentFp,
      directCallsInRound: 1,
      gateRanInRound: false,
      lastReport: null,
      lastOutDir: null,
      lastMeta: null,
      updatedAt: nowIso,
    };
    writeJsonAtomic(file, entry);
    return { allowed: true, tracked: true, round: entry.round, max, entry };
  });
}

export function finishConsistencyRound(ctx, { tracked = true, crashedAll = false, reportPath = null, outDir = null, counts = null, meta = null } = {}) {
  if (!ctx || ctx.skip || !tracked) return;
  withPageLock(ctx.dotDir, ctx.pageKey, () => {
    const file = pageRoundFile(ctx.dotDir, ctx.pageKey);
    const entry = readJson(file, null);
    if (!entry || isExpired(entry)) return;
    const nowIso = new Date().toISOString();
    if (crashedAll) {
      const crashes = (entry.crashes || 0) + 1;
      if (crashes < 2) {
        if (entry.round <= 1 && !entry.gateRanInRound) {
          Object.assign(entry, { round: 0, lastFp: null, directCallsInRound: 0, crashes, updatedAt: nowIso });
          writeJsonAtomic(file, entry);
          return;
        }
        if (entry.round > 1 && !entry.gateRanInRound && entry.prevFp) {
          Object.assign(entry, { round: entry.round - 1, lastFp: entry.prevFp, directCallsInRound: 1, crashes, updatedAt: nowIso });
          writeJsonAtomic(file, entry);
          return;
        }
      }
      entry.crashes = crashes;
      entry.updatedAt = nowIso;
      writeJsonAtomic(file, entry);
      return;
    }
    Object.assign(entry, { crashes: 0, lastReport: reportPath, lastOutDir: outDir, lastCounts: counts, lastMeta: meta, updatedAt: nowIso });
    writeJsonAtomic(file, entry);
  });
}

function canReuseForGate(entry, opts, quick, pageKey, contentFp) {
  if (!entry || !entry.lastReport || !entry.lastMeta || !fs.existsSync(entry.lastReport)) return null;
  const m = entry.lastMeta;
  if (!m.fullModules) return null;
  if ((m.kind || '') !== (opts.kind || '') || (m.category || '') !== (opts.category || '') || (m.primary || '') !== (opts.primary || '')) return null;
  const wantRoot = opts.root ? path.resolve(opts.root) : '';
  const gotRoot = m.root ? path.resolve(m.root) : '';
  if (wantRoot !== gotRoot) return null;
  const rep = readJson(entry.lastReport, null);
  if (!rep || !Array.isArray(rep.widths) || (rep.notCheckedAt && rep.notCheckedAt.length)) return null;
  if (rep.pageKey !== pageKey || rep.contentFp !== contentFp) return null;
  const okWidth = w => rep.widths.some(x => x.width === w && !x.failed && x.screens > 0);
  if (!okWidth(1440) || !okWidth(390)) return null;
  if (!rep.narrow || !(rep.narrow.width > 0 && rep.narrow.width <= 320) || !rep.hidden) return null;
  if (!quick && !rep.sweep) return null;
  return { report: rep, outDir: entry.lastOutDir };
}

export function beginGateRound(ctx, contentFp, { early = false, quick = false, opts = {} } = {}) {
  const max = effectiveMaxRounds(ctx);
  if (!ctx || ctx.skip) return { allowed: true, round: 1, max, gateToken: '', reuseConsistency: null };
  return withPageLock(ctx.dotDir, ctx.pageKey, () => {
    const file = pageRoundFile(ctx.dotDir, ctx.pageKey);
    const nowIso = new Date().toISOString();
    let entry = readJson(file, null);
    if (isExpired(entry)) entry = null;

    if (entry && entry.closed) {
      return { allowed: false, reason: 'closed', round: entry.round || max, max, entry, gateToken: '', reuseConsistency: null };
    }
    const gateToken = crypto.randomBytes(12).toString('hex');
    if (early) {
      const reuseConsistency = entry && entry.lastFp === contentFp ? canReuseForGate(entry, opts, quick, ctx.pageKey, contentFp) : null;
      if (entry) {
        if (!reuseConsistency) entry.gateToken = gateToken;
        entry.updatedAt = nowIso;
        writeJsonAtomic(file, entry);
      } else {
        writeJsonAtomic(file, { pageKey: ctx.pageKey, round: 0, max, prevFp: null, lastFp: null, directCallsInRound: 0, gateRanInRound: false, closed: false, crashes: 0, gateToken, updatedAt: nowIso });
      }
      return { allowed: true, early: true, round: entry ? entry.round : 0, max, entry, gateToken: reuseConsistency ? '' : gateToken, reuseConsistency };
    }
    if (!entry || entry.round === 0) {
      const priorCrashes = entry ? (entry.crashes || 0) : 0;
      entry = { pageKey: ctx.pageKey, round: 1, max, prevFp: null, lastFp: contentFp, directCallsInRound: 0, gateRanInRound: true, closed: false, crashes: priorCrashes, gateToken, updatedAt: nowIso };
      writeJsonAtomic(file, entry);
      return { allowed: true, round: 1, max, entry, gateToken, reuseConsistency: null };
    }
    entry.max = max;
    if (entry.lastFp === contentFp) {
      const reuseConsistency = canReuseForGate(entry, opts, quick, ctx.pageKey, contentFp);
      entry.gateRanInRound = true;
      if (!reuseConsistency) entry.gateToken = gateToken;
      entry.updatedAt = nowIso;
      writeJsonAtomic(file, entry);
      return { allowed: true, round: entry.round, max, entry, gateToken: reuseConsistency ? '' : gateToken, reuseConsistency };
    }
    if ((entry.round || 1) >= max) {
      entry.closed = true;
      entry.closedReason = 'cap';
      entry.closedAt = nowIso;
      entry.updatedAt = nowIso;
      writeJsonAtomic(file, entry);
      return { allowed: false, reason: 'cap', round: max, max, entry, gateToken: '', reuseConsistency: null };
    }
    entry = {
      ...entry,
      round: (entry.round || 1) + 1,
      max,
      prevFp: entry.lastFp,
      lastFp: contentFp,
      directCallsInRound: 0,
      gateRanInRound: true,
      gateToken,
      lastReport: null,
      lastOutDir: null,
      lastMeta: null,
      updatedAt: nowIso,
    };
    writeJsonAtomic(file, entry);
    return { allowed: true, round: entry.round, max, entry, gateToken, reuseConsistency: null };
  });
}

export function closePageRounds(ctx, reason = 'done', counts = null) {
  if (!ctx || ctx.skip || !ctx.dotDir) return;
  const max = effectiveMaxRounds(ctx);
  withPageLock(ctx.dotDir, ctx.pageKey, () => {
    const file = pageRoundFile(ctx.dotDir, ctx.pageKey);
    const nowIso = new Date().toISOString();
    let entry = readJson(file, null);
    if (isExpired(entry)) {
      entry = { pageKey: ctx.pageKey, round: max, max, lastFp: null, directCallsInRound: 0, gateRanInRound: true };
    }
    delete entry.gateToken;
    Object.assign(entry, { closed: true, closedReason: reason, closedAt: nowIso, updatedAt: nowIso });
    if (counts) entry.lastCounts = counts;
    writeJsonAtomic(file, entry);
  });
}
