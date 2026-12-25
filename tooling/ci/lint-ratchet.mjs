#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';

const ROOT = process.cwd();
export const LINTABLE = /\.(?:[cm]?[jt]sx?)$/u;
export const CONFIG = '.oxlintrc.json';
export const PLUGIN_DIR = 'tooling/lint';
export const STARTS = 'tooling/lint/ratchet.json';

const git = (args, opts = {}) =>
  execFileSync('git', args, { cwd: opts.cwd ?? ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const gitOr = (args, fallback = null, opts = {}) => {
  try {
    return git(args, opts);
  } catch {
    return fallback;
  }
};
const show = (ref, path) => gitOr(['show', `${ref}:${path}`]);

export function changedFiles(base, head) {
  const out = git(['diff', '--name-status', '-M', base, head]);
  const files = [];
  for (const line of out.split('\n').filter(Boolean)) {
    const [status, a, b] = line.split('\t');
    const s = status[0];
    if (s === 'R') files.push({ base: a, head: b });
    else if (s === 'A') files.push({ base: null, head: a });
    else if (s === 'D') files.push({ base: a, head: null });
    else files.push({ base: a, head: a });
  }
  return files.filter((f) => LINTABLE.test(f.head ?? f.base));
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

function rulesFrom(ref, dir) {
  const configText = show(ref, CONFIG);
  if (!configText) return null;
  const listing = gitOr(['ls-tree', '-r', '--name-only', ref, '--', PLUGIN_DIR], '');
  for (const path of listing.split('\n').filter(Boolean)) {
    const text = show(ref, path);
    if (text === null) continue;
    mkdirSync(dirname(join(dir, 'rules', path)), { recursive: true });
    writeFileSync(join(dir, 'rules', path), text);
  }
  const config = JSON.parse(configText);
  delete config.$schema;
  config.jsPlugins = (config.jsPlugins ?? []).map((p) => join(dir, 'rules', p));
  const starts = show(ref, STARTS);
  return { config, starts: starts ? JSON.parse(starts) : {} };
}

const POSITIVE_INT = /^[1-9]\d*$/u;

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

export function lintSide(files, config, dir, oxlint, found = {}) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, CONFIG), JSON.stringify(config));
  const paths = [];
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    paths.push(path);
  }
  const counts = {};
  if (!paths.length) return counts;
  const run = spawnSync(oxlint, ['-c', CONFIG, '--format', 'json', '--report-unused-disable-directives', ...oxlintThreadArgs(), ...paths], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GARDEN_TREE: ROOT },
  });
  let parsed;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(0, 800)}`);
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

export function compare(base, head, starts, added = new Set(), excused = new Set()) {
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
    const fails = !excused.has(rule) && (rose || newFiles.length > 0);
    const files = fails ? inFiles((f) => newFiles.includes(f) || (head[rule][f] ?? 0) > (base[rule]?.[f] ?? 0)) : [];
    rows.push({ rule, was, now, fails, newFiles: fails ? newFiles : [], files, excused: excused.has(rule) });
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
        : r.newFiles?.length
          ? `**FAILS: in file(s) this change adds**: ${r.newFiles.join(', ')}`
          : r.now > r.was
            ? `**FAILS: +${r.now - r.was}** in ${r.files.join(', ')}`
            : r.now < r.was
              ? `fell ${r.now - r.was}`
              : 'held';
    lines.push(`| ${r.rule} | ${r.was} | ${r.now} | ${status} |`);
  }
  if (!rows.length) lines.push('| (no findings on either side) | 0 | 0 | held |');
  return lines.join('\n');
}

export const MAIN_FETCH_TTL_MS = 60_000;

export function mainRef({ cwd = ROOT, env = process.env, now = Date.now(), ttlMs = MAIN_FETCH_TTL_MS } = {}) {
  const gitIn = (args) => gitOr(args, null, { cwd });
  if (env.GITHUB_ACTIONS && env.GITHUB_REPOSITORY) {
    const url = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY}`;
    if (gitIn(['fetch', '--no-tags', '--quiet', url, '+refs/heads/main:refs/lint-ratchet/main']) === null) return null;
    return 'refs/lint-ratchet/main';
  }
  if (gitIn(['remote', 'get-url', 'origin']) === null) return 'origin/main';
  if (!env.CI) {
    const rel = gitIn(['rev-parse', '--git-path', 'FETCH_HEAD'])?.trim();
    const fh = rel ? resolve(cwd, rel) : null;
    const mtimeMs = fh ? (statSync(fh, { throwIfNoEntry: false })?.mtimeMs ?? 0) : 0;
    if (fh && now - mtimeMs < ttlMs) {
      try {
        if (/\tbranch 'main' of /u.test(readFileSync(fh, 'utf8'))) {
          const cached = gitIn(['rev-parse', '--verify', 'origin/main^{commit}'])?.trim();
          if (cached) return cached;
        }
      } catch {}
    }
  }
  if (gitIn(['fetch', '--no-tags', '--quiet', 'origin', 'main']) === null) return null;
  return gitIn(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'])?.trim() ?? null;
}

export function run(argv = process.argv.slice(2)) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const main = arg('--rules-ref') ?? mainRef();
  if (!main) {
    console.error("✖ lint-ratchet: cannot fetch main from the repository; main's rules are what a change is judged by");
    return 1;
  }
  const head = arg('--head') ?? 'HEAD';
  const base = arg('--base') ?? gitOr(['merge-base', head, main])?.trim();
  if (!base) {
    console.error(`✖ lint-ratchet: no merge base between ${head} and ${main}; fetch main and run again`);
    return 1;
  }
  const oxlint = join(ROOT, 'node_modules', '.bin', 'oxlint');
  if (!existsSync(oxlint)) {
    console.error('✖ lint-ratchet: node_modules/.bin/oxlint is missing; run pnpm install');
    return 1;
  }
  const files = restoredFiles(changedFiles(base, head), deletedOn(base));
  const dir = mkdtempSync(join(tmpdir(), 'lint-ratchet-'));
  try {
    const rules = rulesFrom(main, dir);
    if (!rules) {
      console.log(`lint-ratchet: ${main} has no ${CONFIG} yet, nothing to judge with`);
      return 0;
    }
    const read = (ref, key) =>
      Object.fromEntries(
        files
          .filter((f) => f[key])
          .flatMap((f) => {
            const text = show(key === 'base' ? (f.baseRef ?? ref) : ref, f[key]);
            return text === null ? [] : [[f[key], text]];
          }),
      );
    const started = Date.now();
    const found = {};
    const baseCounts = lintSide(read(base, 'base'), rules.config, join(dir, 'base'), oxlint);
    const headFiles = read(head, 'head');
    const headConfig = show(head, CONFIG);
    const onMain = enabledRules(JSON.parse(show(main, CONFIG)));
    const fresh = headConfig ? newRules(JSON.parse(show(base, CONFIG) ?? '{}'), JSON.parse(headConfig)).filter((r) => !onMain.has(r)) : [];
    const headCounts = excuseUnused(lintSide(headFiles, rules.config, join(dir, 'head'), oxlint, found), headFiles, fresh);
    const added = new Set(files.filter((f) => !f.base).map((f) => f.head));
    const verdict = compare(baseCounts, headCounts, rules.starts, added, new Set(fresh.map((r) => `suppression/${r}`)));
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
      return 1;
    }
    return backlog.length ? 1 : 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (isEntry(import.meta.url)) process.exit(run());
