#!/usr/bin/env node
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntry } from '../scripts/is-entry.mjs';

const ROOT = process.cwd();
export const LINTABLE = /\.(?:[cm]?[jt]sx?)$/u;
export const CONFIG = '.oxlintrc.json';
export const PLUGIN_DIR = 'tooling/lint';
export const STARTS = 'tooling/lint/ratchet.json';
const COMMIT_SHA = /^[0-9a-f]{40,64}$/iu;
const READY_VERSION = 1;
/** As in the pre-push hook: a phase file that is missing, broken or says anything else is as strict as the launch. */
const { PHASE } = await import('./phase.mjs').catch(() => ({}));
const building = PHASE === 'building';

/**
 * Code style: until the launch (phase.mjs; project-state decision PR #6094) these are counted and told, and stop nobody. Each says why it can't hide a fault. Every other rule stops as before,
 * also the ones on types (`any`, a cast, `!`) and a variable or a parameter that nobody uses: that can be an order nobody waited for, or a fee left out.
 */
export const STYLE = {
  'eslint/max-params': 'it counts parameters and reads none of them; their types and the tests of what they do stay',
  'eslint/no-unused-vars[import]': 'an import or a type that nobody uses does nothing when the code runs',
  'unicorn/no-useless-spread': 'the copy it finds holds the same values as what it copies',
  'unicorn/prefer-string-starts-ends-with': 'both ways of asking give the same answer',
};
/** What `run` ends with: a finding too many, or no verdict at all. Both are red in CI. */
export const RED = 1;
export const NO_VERDICT = 2;

const git = (args, opts = {}) =>
  execFileSync('git', args, { cwd: opts.cwd ?? ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const gitOr = (args, fallback = null, opts = {}) => {
  try {
    return git(args, opts);
  } catch {
    return fallback;
  }
};
const gitAsync = (args, opts = {}) =>
  new Promise((resolvePromise, reject) => {
    execFile('git', args, { cwd: opts.cwd ?? ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolvePromise(stdout),
    );
  });
const gitOrAsync = (args, fallback = null, opts = {}) => gitAsync(args, opts).catch(() => fallback);

export function resolveCommit(ref, cwd = ROOT) {
  const sha = git(['rev-parse', '--verify', `${ref}^{commit}`], { cwd }).trim();
  if (!COMMIT_SHA.test(sha)) throw new Error(`cannot resolve ${JSON.stringify(ref)} to a commit SHA`);
  return sha;
}

export function readBlobs(specs, cwd = ROOT) {
  if (!specs.length) return [];
  if (specs.some((s) => s.includes('\n'))) {
    return specs.map((spec) => {
      try {
        return execFileSync('git', ['cat-file', 'blob', spec], {
          cwd,
          encoding: 'utf8',
          maxBuffer: 256 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        const msg = String(e.stderr ?? e.message ?? '');
        if (/Not a valid object name|does not exist|exists on disk, but not in/u.test(msg)) return null;
        throw e;
      }
    });
  }
  const buf = execFileSync('git', ['cat-file', '--batch'], {
    cwd,
    input: `${specs.join('\n')}\n`,
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const out = [];
  let offset = 0;
  for (let i = 0; i < specs.length; i++) {
    const nl = buf.indexOf(0x0a, offset);
    if (nl === -1) throw new Error(`git cat-file --batch: truncated header at entry ${i}`);
    const header = buf.subarray(offset, nl).toString('utf8');
    offset = nl + 1;
    if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
      out.push(null);
      continue;
    }
    const parts = header.split(' ');
    const type = parts[1];
    const size = Number(parts[2]);
    if (!Number.isInteger(size) || size < 0 || offset + size > buf.length) {
      throw new Error(`git cat-file --batch: invalid header ${JSON.stringify(header)}`);
    }
    out.push(type === 'blob' ? buf.subarray(offset, offset + size).toString('utf8') : null);
    offset += size + 1;
  }
  return out;
}

export function gitCommonDir(cwd = ROOT) {
  if (process.env.GIT_COMMON_DIR) return resolve(cwd, process.env.GIT_COMMON_DIR);
  if (!process.env.GIT_DIR) {
    const dotGit = join(cwd, '.git');
    try {
      const st = statSync(dotGit);
      if (st.isDirectory()) return dotGit;
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
        if (m) {
          const gitDir = resolve(cwd, m[1].trim());
          const commonFile = join(gitDir, 'commondir');
          return existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, 'utf8').trim()) : gitDir;
        }
      }
    } catch {}
  }
  const out = gitOr(['rev-parse', '--git-common-dir'], null, { cwd })?.trim();
  return out ? resolve(cwd, out) : null;
}

function parseNameStatusZ(out) {
  const tokens = out.split('\0');
  const files = [];
  for (let i = 0; i < tokens.length;) {
    const status = tokens[i++];
    if (!status) break;
    const s = status[0];
    if (s === 'R' || s === 'C') {
      const a = tokens[i++];
      const b = tokens[i++];
      if (a === undefined || b === undefined) throw new Error(`git diff -z: truncated ${status} entry`);
      files.push(s === 'R' ? { base: a, head: b } : { base: null, head: b });
    } else {
      const a = tokens[i++];
      if (a === undefined) throw new Error(`git diff -z: truncated ${status} entry`);
      if (s === 'A') files.push({ base: null, head: a });
      else if (s === 'D') files.push({ base: a, head: null });
      else files.push({ base: a, head: a });
    }
  }
  return files.filter((f) => LINTABLE.test(f.head ?? f.base));
}

export function changedFiles(base, head, cwd = ROOT) {
  return parseNameStatusZ(git(['diff', '-z', '--name-status', '-M', base, head], { cwd }));
}

export const RESTORE_DAYS = 90;
export function restoredFiles(files, deletedAt) {
  return files.map((f) => {
    if (f.base || !f.head || !TEST_FILE.test(f.head)) return f;
    const c = deletedAt(f.head);
    return c ? { base: f.head, head: f.head, baseRef: `${c}^` } : f;
  });
}
const deletedOn = (base) => (path) => {
  const [sha, at] = (gitOr(['log', '-1', '--diff-filter=D', '--format=%H%x09%at', base, '--', path]) ?? '').trim().split('\t');
  return sha && Date.now() / 1000 - Number(at) <= RESTORE_DAYS * 86400 ? sha : null;
};

export const ruleOf = (d) => {
  if (!d.code) return /^Unused .*directive/u.test(d.message ?? '') ? 'unused-suppression' : 'unknown';
  const m = /^([\w-]+)\((.+)\)$/u.exec(d.code);
  const rule = m ? `${m[1]}/${m[2]}` : d.code;
  if (rule === 'eslint/no-unused-vars' && /^(?:Identifier|Type) '[^']*' is imported but never used/u.test(d.message ?? ''))
    return `${rule}[import]`;
  const kind = /^\[([\w-]+)\] /u.exec(d.message ?? '');
  return kind ? `${rule}[${kind[1]}]` : rule;
};

export const TEST_FILE = /(?:^|\/)(?:tests?|testing|__tests__|fixtures)\/|\.(?:test|spec|pw)\.[cm]?[jt]sx?$/u;
const DIRECTIVE = /(?:\/\/|\/\*)\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?(?=[\s*]|$)([^\n]*)/gu;

export function suppressionsOf(text) {
  const out = [];
  for (const m of text.matchAll(DIRECTIVE)) {
    const line = text.slice(0, m.index).split('\n').length;
    const names = m[1]
      .split('*/')[0]
      .split(/\s--\s|\s--$/u)[0]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const name of names.length ? names : ['(every rule)'])
      out.push({ rule: `suppression/${name.replace(/^@typescript-eslint\//u, 'typescript/')}`, line });
  }
  return out;
}

export const countedIn = (file, rule) =>
  !TEST_FILE.test(file) || rule.startsWith('suppression/garden/') || rule === 'suppression/(every rule)';

export const fixOf = (rule, fixes = {}) => fixes[rule.replace(/\[[\w-]+\]$/u, '')] ?? fixes[rule.split('/')[0]];

async function rulesTreeOids(commitSha, cwd = ROOT) {
  const out = await gitAsync(['ls-tree', '-z', commitSha, '--', CONFIG, PLUGIN_DIR], { cwd });
  let configOid = null;
  let pluginOid = null;
  for (const entry of out.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const [mode, type, oid] = entry.slice(0, tab).split(' ');
    const path = entry.slice(tab + 1);
    if (path === CONFIG) {
      if (type !== 'blob' || mode === '120000') throw new Error(`${CONFIG} at ${commitSha} is not a plain file`);
      configOid = oid;
    } else if (path === PLUGIN_DIR) {
      pluginOid = oid;
    }
  }
  return configOid ? { configOid, pluginOid } : null;
}

function extractRulesArchive(commitSha, paths, dest, cwd = ROOT) {
  mkdirSync(dest, { recursive: true });
  const tarBuf = execFileSync('git', ['archive', '--format=tar', commitSha, '--', ...paths], {
    cwd,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  execFileSync('tar', ['-xf', '-', '-C', dest], { input: tarBuf, stdio: ['pipe', 'ignore', 'pipe'] });
}

function collectManifestFiles(rootDir, rel = '', out = []) {
  const current = rel ? join(rootDir, rel) : rootDir;
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    if (!rel && entry.name === '.ready') continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    const childAbs = join(current, entry.name);
    if (entry.isDirectory()) {
      collectManifestFiles(rootDir, childRel, out);
    } else if (entry.isFile()) {
      out.push({ path: childRel, size: statSync(childAbs).size });
    }
  }
  if (!rel) out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

function writeReadyManifest(dir, oids) {
  const files = collectManifestFiles(dir);
  writeFileSync(
    join(dir, '.ready'),
    JSON.stringify({ version: READY_VERSION, configOid: oids.configOid, pluginOid: oids.pluginOid ?? null, files }),
  );
}

function isInsideDir(rootDir, targetPath) {
  const absRoot = resolve(rootDir);
  const absTarget = resolve(targetPath);
  return absTarget.startsWith(`${absRoot}${sep}`);
}

export function validateRulesDir(rulesDir, oids) {
  try {
    const manifest = JSON.parse(readFileSync(join(rulesDir, '.ready'), 'utf8'));
    if (
      manifest?.version !== READY_VERSION ||
      manifest.configOid !== oids.configOid ||
      manifest.pluginOid !== (oids.pluginOid ?? null) ||
      !Array.isArray(manifest.files) ||
      manifest.files.length === 0
    ) {
      return null;
    }

    const listed = new Set();
    for (const entry of manifest.files) {
      if (typeof entry?.path !== 'string' || !entry.path || isAbsolute(entry.path) || !Number.isInteger(entry.size) || entry.size < 0) {
        return null;
      }
      const abs = join(rulesDir, entry.path);
      if (!isInsideDir(rulesDir, abs)) return null;
      const st = statSync(abs);
      if (!st.isFile() || st.size !== entry.size) return null;
      listed.add(entry.path);
    }
    if (!listed.has(CONFIG)) return null;

    const configPath = join(rulesDir, CONFIG);
    const configStat = statSync(configPath);
    if (!configStat.isFile() || configStat.size === 0) return null;
    const configText = readFileSync(configPath, 'utf8');
    const rawConfig = JSON.parse(configText);

    const jsPlugins = [];
    for (const plugin of rawConfig.jsPlugins ?? []) {
      if (typeof plugin !== 'string' || !plugin) return null;
      const pluginAbs = resolve(rulesDir, plugin);
      if (!isInsideDir(rulesDir, pluginAbs)) return null;
      const pluginStat = statSync(pluginAbs);
      if (!pluginStat.isFile() || pluginStat.size === 0) return null;
      jsPlugins.push(pluginAbs);
    }

    const startsPath = join(rulesDir, STARTS);
    let starts = {};
    if (listed.has(STARTS) || existsSync(startsPath)) {
      const startsStat = statSync(startsPath);
      if (!startsStat.isFile() || startsStat.size === 0) return null;
      starts = JSON.parse(readFileSync(startsPath, 'utf8'));
    }

    const config = { ...rawConfig };
    delete config.$schema;
    config.jsPlugins = jsPlugins;
    return { config, rawConfig, configText, starts, cacheDir: rulesDir };
  } catch {
    return null;
  }
}

export async function rulesFrom(ref, fallbackDir, cwd = ROOT) {
  const commitSha = resolveCommit(ref, cwd);
  const oids = await rulesTreeOids(commitSha, cwd);
  if (!oids) return null;
  const archivePaths = oids.pluginOid ? [CONFIG, PLUGIN_DIR] : [CONFIG];
  const hash = createHash('sha256')
    .update(`${oids.configOid}:${oids.pluginOid ?? 'none'}`)
    .digest('hex')
    .slice(0, 24);

  const common = gitCommonDir(cwd);
  if (common) {
    const cacheRoot = join(common, 'intafaced-lint-rules');
    const cacheDir = join(cacheRoot, hash);
    const cached = validateRulesDir(cacheDir, oids);
    if (cached) return cached;

    try {
      mkdirSync(cacheRoot, { recursive: true });
      const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const stage = join(cacheRoot, `.tmp-${nonce}`);
      try {
        extractRulesArchive(commitSha, archivePaths, stage, cwd);
        writeReadyManifest(stage, oids);
        if (!validateRulesDir(stage, oids)) {
          throw new Error(`extracted lint rules at ${commitSha} failed validation`);
        }
        if (existsSync(cacheDir)) {
          const broken = join(cacheRoot, `.broken-${nonce}`);
          try {
            renameSync(cacheDir, broken);
            rmSync(broken, { recursive: true, force: true });
          } catch {}
        }
        try {
          renameSync(stage, cacheDir);
        } catch {
          const raced = validateRulesDir(cacheDir, oids);
          if (raced) return raced;
          throw new Error('rules cache rename failed');
        }
        const loaded = validateRulesDir(cacheDir, oids);
        if (loaded) return loaded;
      } finally {
        rmSync(stage, { recursive: true, force: true });
      }
    } catch {}
  }

  const fallbackRulesDir = join(fallbackDir, 'rules');
  extractRulesArchive(commitSha, archivePaths, fallbackRulesDir, cwd);
  writeReadyManifest(fallbackRulesDir, oids);
  const loaded = validateRulesDir(fallbackRulesDir, oids);
  if (!loaded) throw new Error(`extracted lint rules at ${commitSha} failed validation`);
  return loaded;
}

const POSITIVE_INT = /^[1-9]\d*$/u;

/**
 * The linter of this checkout, or null. A light clone without packages brings the pinned version alone, once for all of its worktrees:
 * on 26 and 27 December 2026 the linter was all that stopped 15 of 391 changes, 23 minutes each until their next green push.
 * CI has the packages, and never takes this way.
 */
export function oxlintHere({ root = ROOT, env = process.env, bring = npmInstall } = {}) {
  const own = join(root, 'node_modules', '.bin', 'oxlint');
  if (existsSync(own)) return own;
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies?.oxlint;
  const shared = gitCommonDir(root);
  if (env.CI || !shared || !/^\d+\.\d+\.\d+$/u.test(version ?? '')) return null;
  const dir = join(shared, 'intafaced-oxlint', version);
  const oxlint = join(dir, 'node_modules', '.bin', 'oxlint');
  if (existsSync(oxlint)) return oxlint;
  mkdirSync(dirname(dir), { recursive: true });
  // Beside its place first: one that broke off halfway, or two at once, never leave a half linter there.
  const fresh = mkdtempSync(`${dir}-`);
  try {
    if (bring(fresh, `oxlint@${version}`)) renameSync(fresh, dir);
  } catch (e) {
    if (!existsSync(oxlint)) throw e;
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
  return existsSync(oxlint) ? oxlint : null;
}

function npmInstall(dir, what) {
  const args = ['install', '--prefix', dir, '--no-audit', '--no-fund', '--no-package-lock', '--ignore-scripts', '--loglevel=error', what];
  return spawnSync('npm', args, { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'], timeout: 60_000 }).status === 0;
}

export function oxlintThreadArgs(env = process.env) {
  if (env.CI) return [];
  const explicit = env.OXLINT_THREADS?.trim();
  if (explicit) {
    if (!POSITIVE_INT.test(explicit))
      throw new Error(`OXLINT_THREADS must be a whole number of at least 1, or unset; it is ${JSON.stringify(env.OXLINT_THREADS)}`);
    return [`--threads=${explicit}`];
  }
  const local = env.INTAFACED_LOCAL_JOBS?.trim();
  if (local) {
    if (!POSITIVE_INT.test(local))
      throw new Error(
        `INTAFACED_LOCAL_JOBS must be a whole number of at least 1, or unset; it is ${JSON.stringify(env.INTAFACED_LOCAL_JOBS)}`,
      );
    return ['--threads=1'];
  }
  return ['--threads=2'];
}

/**
 * CI has the machine to itself and lints both sides at once. Elsewhere the head goes first and alone, and the base only when the head holds
 * a finding at all: 42 of the 43 changes before 28 December 2026 held none, and then nothing can have risen.
 */
export function lintSidePlan(env = process.env, bothSides = true) {
  return { parallel: bothSides && Boolean(env.CI), threadArgs: oxlintThreadArgs(env) };
}

function prepareLintDir(files, config, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, CONFIG), JSON.stringify(config));
  const paths = [];
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    paths.push(path);
  }
  return paths;
}

function collectLintCounts(files, stdout, stderr, status, found) {
  const counts = {};
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${status}): ${(stderr || stdout || '').slice(0, 800)}`);
  }
  for (const d of parsed.diagnostics ?? []) {
    const rule = ruleOf(d);
    const file = String(d.filename).split('\\').join('/');
    counts[rule] ??= {};
    counts[rule][file] = (counts[rule][file] ?? 0) + 1;
    ((found[rule] ??= {})[file] ??= []).push({ line: d.labels?.[0]?.span?.line, text: [d.message, d.help].filter(Boolean).join(' ') });
  }
  for (const [file, text] of Object.entries(files)) {
    for (const s of suppressionsOf(text).filter((x) => countedIn(file, x.rule))) {
      counts[s.rule] ??= {};
      counts[s.rule][file] = (counts[s.rule][file] ?? 0) + 1;
      ((found[s.rule] ??= {})[file] ??= []).push({ line: s.line, text: 'a suppression silences this rule here' });
    }
  }
  return counts;
}

export function lintSide(files, config, dir, oxlint, found = {}) {
  const paths = prepareLintDir(files, config, dir);
  if (!paths.length) return {};
  const run = spawnSync(oxlint, ['-c', CONFIG, '--format', 'json', '--report-unused-disable-directives', ...oxlintThreadArgs(), ...paths], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GARDEN_TREE: ROOT },
  });
  return collectLintCounts(files, run.stdout, run.stderr, run.status, found);
}

export async function lintSideAsync(files, config, dir, oxlint, found = {}, threadArgs = oxlintThreadArgs()) {
  const paths = prepareLintDir(files, config, dir);
  if (!paths.length) return {};
  const { stdout, stderr, status } = await new Promise((resolvePromise, reject) => {
    const child = spawn(oxlint, ['-c', CONFIG, '--format', 'json', '--report-unused-disable-directives', ...threadArgs, ...paths], {
      cwd: dir,
      env: { ...process.env, GARDEN_TREE: ROOT },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (c) => outChunks.push(c));
    child.stderr.on('data', (c) => errChunks.push(c));
    child.on('error', reject);
    child.on('close', (code) =>
      resolvePromise({
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        status: code,
      }),
    );
  });
  return collectLintCounts(files, stdout, stderr, status, found);
}

export function enabledRules(config) {
  const on = (v) => !['off', 0, 'allow'].includes(Array.isArray(v) ? v[0] : v);
  const name = (r) => (r.includes('/') ? r : `eslint/${r}`).replace(/^@typescript-eslint\//u, 'typescript/');
  return new Set(
    [config?.rules ?? {}, ...(config?.overrides ?? []).map((o) => o.rules ?? {})].flatMap((rules) =>
      Object.entries(rules)
        .filter(([, v]) => on(v))
        .map(([r]) => name(r)),
    ),
  );
}

export function newRules(mainConfig, headConfig) {
  const was = enabledRules(mainConfig);
  return [...enabledRules(headConfig)].filter((r) => !was.has(r)).sort();
}

export function wholeTree(oxlint, rules, cwd = ROOT) {
  const run = spawnSync(oxlint, ['-c', CONFIG, '--format', 'json', ...oxlintThreadArgs()], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GARDEN_TREE: cwd },
  });
  let parsed;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(0, 800)}`);
  }
  const wanted = new Set(rules);
  return (parsed.diagnostics ?? [])
    .map((d) => ({
      rule: ruleOf(d).replace(/\[[\w-]+\]$/u, ''),
      file: String(d.filename).split('\\').join('/'),
      line: d.labels?.[0]?.span?.line,
      text: d.message,
    }))
    .filter((f) => wanted.has(f.rule));
}

export function excuseUnused(counts, files, fresh) {
  const own = new Set(fresh.map((r) => `suppression/${r}`));
  for (const [file, text] of Object.entries(files)) {
    const lines = new Map();
    for (const s of suppressionsOf(text)) lines.set(s.line, (lines.get(s.line) ?? true) && own.has(s.rule));
    const n = [...lines.values()].filter(Boolean).length;
    if (n && counts['unused-suppression']?.[file]) counts['unused-suppression'][file] = Math.max(0, counts['unused-suppression'][file] - n);
  }
  return counts;
}

const sum = (byFile) => Object.values(byFile ?? {}).reduce((a, b) => a + b, 0);

export function compare(base, head, starts, added = new Set(), excused = new Set(), told = building ? STYLE : {}) {
  const rows = [];
  for (const rule of [...new Set([...Object.keys(base), ...Object.keys(head)])].sort()) {
    const was = sum(base[rule]);
    const now = sum(head[rule]);
    const rose = now > was;
    const inFiles = (keep) =>
      Object.keys(head[rule] ?? {})
        .filter((f) => (head[rule][f] ?? 0) > 0 && keep(f))
        .sort();
    const newFiles = (starts.failInAddedFiles ?? []).includes(rule) ? inFiles((f) => added.has(f)) : [];
    const onlyTold = Object.hasOwn(told, rule);
    const fails = !excused.has(rule) && !onlyTold && (rose || newFiles.length > 0);
    const files = fails || (onlyTold && rose) ? inFiles((f) => newFiles.includes(f) || (head[rule][f] ?? 0) > (base[rule]?.[f] ?? 0)) : [];
    rows.push({ rule, was, now, fails, newFiles: fails ? newFiles : [], files, excused: excused.has(rule), onlyTold });
  }
  return { rows, failing: rows.filter((r) => r.fails) };
}

export function table({ rows }, nFiles) {
  const lines = [
    `Lint ratchet: ${nFiles} touched file(s), linted at the merge base and at the head with main's rules.`,
    '',
    '| rule | base | head | status |',
    '|---|---:|---:|---|',
  ];
  for (const r of rows) {
    const status =
      r.excused && r.now > r.was
        ? `rose ${r.now - r.was}: suppressions of a rule this change turns on`
        : r.onlyTold && r.now > r.was
          ? `rose ${r.now - r.was} in ${r.files.join(', ')}: code style, stops nobody until the launch`
          : r.newFiles?.length
            ? `**FAILS: in file(s) this change adds**: ${r.newFiles.join(', ')}`
            : r.now > r.was
              ? `**FAILS: +${r.now - r.was}** in ${r.files.join(', ')}`
              : r.now < r.was
                ? `fell ${r.now - r.was}`
                : 'held';
    lines.push(`| ${r.rule} | ${r.was} | ${r.now} | ${status} |`);
  }
  if (!rows.length) lines.push('| (no findings at the head) | 0 | 0 | held |');
  return lines.join('\n');
}

export function mainRef() {
  if (process.env.GITHUB_ACTIONS && process.env.GITHUB_REPOSITORY) {
    const url = `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}`;
    if (gitOr(['fetch', '--no-tags', '--quiet', url, '+refs/heads/main:refs/lint-ratchet/main']) === null) return null;
    return 'refs/lint-ratchet/main';
  }
  if (gitOr(['remote', 'get-url', 'origin']) === null) return 'origin/main';
  if (gitOr(['fetch', '--no-tags', '--quiet', 'origin', 'main']) === null) return null;
  return gitOr(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'])?.trim() ?? null;
}

export async function run(argv = process.argv.slice(2), { bring = npmInstall } = {}) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const main = arg('--rules-ref') ?? mainRef();
  if (!main) {
    console.error("✖ lint-ratchet: cannot fetch main from the repository; main's rules are what a change is judged by");
    return NO_VERDICT;
  }
  let rulesSha;
  try {
    rulesSha = resolveCommit(main);
  } catch (e) {
    console.error(`✖ lint-ratchet: cannot resolve rules ref ${main} to a commit (${e.message})`);
    return NO_VERDICT;
  }
  const head = arg('--head') ?? 'HEAD';
  const dir = mkdtempSync(join(tmpdir(), 'lint-ratchet-'));
  // A run whose time is up never reaches its own end.
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.once('exit', clean);
  try {
    const oxlint = oxlintHere({ bring });
    if (!oxlint) {
      if (bring === npmInstall) console.error('✖ lint-ratchet: node_modules/.bin/oxlint is missing; run pnpm install');
      return NO_VERDICT;
    }
    const explicitBase = arg('--base');
    const [rules, base] = await Promise.all([
      rulesFrom(rulesSha, dir),
      explicitBase ? Promise.resolve(explicitBase) : gitOrAsync(['merge-base', head, rulesSha]).then((s) => s?.trim() ?? null),
    ]);
    if (!base) {
      console.error(`✖ lint-ratchet: no merge base between ${head} and ${main}; fetch main and run again`);
      return NO_VERDICT;
    }
    if (!rules) {
      console.log(`lint-ratchet: ${main} has no ${CONFIG} yet, nothing to judge with`);
      return 0;
    }

    const files = changedFiles(base, head);

    const baseSpecs = [];
    const headSpecs = [];
    for (const f of files) {
      if (f.base) baseSpecs.push({ path: f.base, spec: `${base}:${f.base}` });
      if (f.head) headSpecs.push({ path: f.head, spec: `${head}:${f.head}` });
    }
    const blobs = readBlobs([...baseSpecs.map((x) => x.spec), ...headSpecs.map((x) => x.spec), `${head}:${CONFIG}`]);
    const baseFiles = {};
    for (let i = 0; i < baseSpecs.length; i++) {
      if (blobs[i] === null) throw new Error(`cannot read base blob ${baseSpecs[i].spec}`);
      baseFiles[baseSpecs[i].path] = blobs[i];
    }
    const headOffset = baseSpecs.length;
    const headFiles = {};
    for (let i = 0; i < headSpecs.length; i++) {
      if (blobs[headOffset + i] === null) throw new Error(`cannot read head blob ${headSpecs[i].spec}`);
      headFiles[headSpecs[i].path] = blobs[headOffset + i];
    }
    const headConfig = blobs[headOffset + headSpecs.length];

    const started = Date.now();
    const found = {};
    let fresh = [];
    if (headConfig && headConfig !== rules.configText) {
      const onMain = enabledRules(rules.rawConfig);
      const headParsed = JSON.parse(headConfig);
      if ([...enabledRules(headParsed)].some((r) => !onMain.has(r))) {
        const baseConfigText = base === rulesSha ? rules.configText : readBlobs([`${base}:${CONFIG}`])[0];
        fresh = newRules(JSON.parse(baseConfigText ?? '{}'), headParsed).filter((r) => !onMain.has(r));
      }
    }

    const hasBase = Object.keys(baseFiles).length > 0;
    const hasHead = Object.keys(headFiles).length > 0;
    const plan = lintSidePlan(process.env, hasBase && hasHead);
    let baseCounts;
    let rawHeadCounts;
    if (plan.parallel) {
      [baseCounts, rawHeadCounts] = await Promise.all([
        lintSideAsync(baseFiles, rules.config, join(dir, 'base'), oxlint, {}, plan.threadArgs),
        lintSideAsync(headFiles, rules.config, join(dir, 'head'), oxlint, found, plan.threadArgs),
      ]);
    } else {
      rawHeadCounts = await lintSideAsync(headFiles, rules.config, join(dir, 'head'), oxlint, found, plan.threadArgs);
      const clean = Object.keys(rawHeadCounts).length === 0;
      baseCounts = clean ? {} : await lintSideAsync(baseFiles, rules.config, join(dir, 'base'), oxlint, {}, plan.threadArgs);
    }

    const headCounts = excuseUnused(rawHeadCounts, headFiles, fresh);
    const judge = (judged) => {
      const added = new Set(judged.filter((f) => !f.base).map((f) => f.head));
      return compare(baseCounts, headCounts, rules.starts, added, new Set(fresh.map((r) => `suppression/${r}`)));
    };
    let verdict = judge(files);
    // A test that comes back is judged by what it was. That can only pay for a finding, never add one, and to ask costs a walk through the
    // whole history for each new test (1.4 to 2.3 s): so only a red verdict asks.
    if (verdict.failing.length) {
      const restored = restoredFiles(files, deletedOn(base));
      const back = restored.filter((f) => f.baseRef);
      const texts = readBlobs(back.map((f) => `${f.baseRef}:${f.base}`));
      const were = Object.fromEntries(back.map((f, i) => [f.base, texts[i] ?? '']));
      const counts = await lintSideAsync(were, rules.config, join(dir, 'restored'), oxlint, {}, plan.threadArgs);
      for (const [rule, byFile] of Object.entries(counts)) Object.assign((baseCounts[rule] ??= {}), byFile);
      verdict = judge(restored);
    }
    const backlog = fresh.length ? wholeTree(oxlint, fresh) : [];
    if (fresh.length)
      console.log(
        `lint-ratchet: this change turns on ${fresh.join(', ')}; the whole tree at the head holds ${backlog.length} finding(s) of it`,
      );
    const text = table(verdict, files.length) + `\n\n(${Date.now() - started} ms)`;
    if (argv.includes('--json')) console.log(JSON.stringify({ files: files.length, ...verdict, ms: Date.now() - started }));
    else console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
    if (backlog.length) {
      console.error(
        `✖ lint-ratchet: a rule lands at zero findings: fix every old case by script, or give it a reasoned per-line suppression, in this change (project-state#4359, the one rule).`,
      );
      for (const f of backlog.slice(0, 20)) console.error(`  ${f.file}:${f.line}  ${f.rule}: ${f.text}`);
      if (backlog.length > 20) console.error(`  ... and ${backlog.length - 20} more`);
    }
    if (verdict.failing.length) {
      for (const r of verdict.failing) {
        console.error(
          r.newFiles.length
            ? `✖ lint-ratchet: ${r.rule} fires in file(s) this change adds (${r.newFiles.join(', ')}).`
            : `✖ lint-ratchet: ${r.rule} rose from ${r.was} to ${r.now} in the touched files (${r.files.join(', ')}); a finding removed elsewhere in them pays for one added.`,
        );
        for (const f of r.files) for (const d of (found[r.rule]?.[f] ?? []).slice(0, 10)) console.error(`  ${f}:${d.line}  ${d.text}`);
        const fix = fixOf(r.rule, rules.starts.fixes);
        if (fix) console.error(`  fix: ${fix}`);
      }
      return RED;
    }
    return backlog.length ? RED : 0;
  } catch (e) {
    console.error(`✖ lint-ratchet: ${e instanceof Error ? e.message : String(e)}`);
    return NO_VERDICT;
  } finally {
    clean();
  }
}

/**
 * `--within <seconds>`, for the push hook: the same verdict, or none when the time is up. A clone without the linter gets it in the
 * background, for its next push.
 */
async function runWithin(seconds, args) {
  const late = new Promise((done) => {
    setTimeout(() => done(NO_VERDICT), seconds * 1000).unref();
  }).then((code) => (console.error(`✖ lint-ratchet: no verdict after ${seconds} s`), code));
  const bringLater = () => {
    spawn(process.execPath, [fileURLToPath(import.meta.url), '--bring'], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
    console.error('✖ lint-ratchet: this clone has no linter yet; it comes now, for the next push');
  };
  // Nothing here waits for the network: what a light clone hasn't fetched is no verdict either.
  process.env.GIT_NO_LAZY_FETCH = '1';
  return Promise.race([run(args, { bring: bringLater }), late]);
}

if (isEntry(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === '--bring') process.exit(oxlintHere() ? 0 : NO_VERDICT);
  process.exit(args[0] === '--within' ? await runWithin(Number(args[1]), args.slice(2)) : await run(args));
}
