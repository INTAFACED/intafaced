#!/usr/bin/env node
/**
 * LINT RATCHET: a pull request may not add lint findings, rule by rule, in the files it touches.
 *
 * For the files the change touches (added, modified, renamed, deleted; lintable extensions), it lints each file as it was
 * at the merge base and as it is at the head, with MAIN's `.oxlintrc.json`, main's garden plugin (tooling/lint/**) and
 * main's tooling/lint/ratchet.json, read with `git show`, so a change cannot loosen the rules it is judged by. It counts
 * findings per rule over those files on each side, prints the table (into the job summary on CI), and fails when a rule's
 * count is higher at the head than at the base, printing each new finding's line, message and fix.
 *
 * There is no baseline file: main's own code is the baseline, so the count tightens by itself and a function moved from
 * one touched file to another does not fail (its finding leaves one file and arrives in the other).
 *
 * Every rule enforces. A suppression (`oxlint-disable…` / `eslint-disable…`) is counted too, as `suppression/<rule>`, one
 * per rule it names, and `suppression/(every rule)` for one that names none: silencing a finding never gets past the
 * ratchet. In a test file only a suppression that can silence a garden rule counts (it names one, or names none); others
 * there stay free. ratchet.json `fixes` maps a rule (or its
 * plugin, or `suppression`) to the fix printed under each new finding. Rules in
 * ratchet.json `failInAddedFiles` replaced tests that judged the files a change ADDS: any finding in an added file
 * fails, even when a removal elsewhere pays for it, as the test did.
 *
 * A rule the change turns on (in its own `.oxlintrc.json`, against its merge base's) lands at zero: the whole tree at the head is
 * linted with the head's config and any finding of that rule fails, so no rule lands with a backlog (garden plan v2's one
 * rule, project-state#4359: "A new rule lands with every old case fixed by script or given a reasoned per-line
 * suppression in the same PR"; t3code lints its whole tree at error). A reasoned suppression is not a finding.
 *
 * Usage:
 *   node tooling/ci/lint-ratchet.mjs                    merge base with main .. HEAD (an automatic revert of X: X^ .. HEAD)
 *   node tooling/ci/lint-ratchet.mjs --base <ref> --head <ref> [--rules-ref <ref>] [--json]
 * Main is fetched fresh first (mainRef): on GitHub Actions from the repository's URL into refs/lint-ratchet/main, never
 * read from origin/main, which code the change ran earlier in the job could move; on the Mac from `origin`, so the push-time
 * run judges with the rules CI will.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { autoRevertOf } from './exact-revert.mjs';

const ROOT = process.cwd();
export const LINTABLE = /\.(?:[cm]?[jt]sx?)$/u;
export const CONFIG = '.oxlintrc.json';
export const PLUGIN_DIR = 'tooling/lint';
export const STARTS = 'tooling/lint/ratchet.json';

const git = (args, opts = {}) =>
  execFileSync('git', args, { cwd: opts.cwd ?? ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const gitOr = (args, fallback = null) => {
  try {
    return git(args);
  } catch {
    return fallback;
  }
};
const show = (ref, path) => gitOr(['show', `${ref}:${path}`]);

/** The touched files between two commits: [{ base: path|null, head: path|null }], renames paired. */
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

/** The touched files with each base side read at `from` (an automatic revert's X^) instead of the merge base: a file's
 *  head path, when `from` holds it. `from` null: the files as they are. */
export function restoredFrom(files, from, has = (ref, path) => show(ref, path) !== null) {
  if (!from) return files;
  return files
    .map((f) => {
      const path = f.head ?? f.base;
      return { base: has(from, path) ? path : null, head: f.head };
    })
    .filter((f) => f.base || f.head);
}

/** How long after main deleted a file a change may add it back as a restore (row d76's 90 days, project-state#4594). */
export const RESTORE_DAYS = 90;
/** The touched files with each test file this change adds at a path main deleted within RESTORE_DAYS read, on its base
 *  side, as main last held it (`baseRef`, the deleting commit's parent): putting back a test a purge cut wrongly carries the findings
 *  it had and adds none, as an automatic revert's files are judged against the code they restore (restoredFrom). A
 *  restore that adds a finding still fails; a file never on main, and product code (main-bisect's exact revert alone
 *  restores that: restoredFrom), is judged as added. `deletedAt(path)`: the commit on
 *  the base's history that deleted `path` within the window, else null. */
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

/** `garden(no-double-cast)` → `garden/no-double-cast`; a diagnostic with no code is an unused suppression. A message that
 * starts with `[kind]` is counted as `<rule>[kind]`, so one rule holding several kinds is still ratcheted kind by kind. */
export const ruleOf = (d) => {
  if (!d.code) return /^Unused .*directive/u.test(d.message ?? '') ? 'unused-suppression' : 'unknown';
  const m = /^([\w-]+)\((.+)\)$/u.exec(d.code);
  const rule = m ? `${m[1]}/${m[2]}` : d.code;
  const kind = /^\[([\w-]+)\] /u.exec(d.message ?? '');
  return kind ? `${rule}[${kind[1]}]` : rule;
};

/** A test file: only its suppressions that can silence a garden rule are counted (countedIn). */
export const TEST_FILE = /(?:^|\/)(?:tests?|testing|__tests__|fixtures)\/|\.(?:test|spec|pw)\.[cm]?[jt]sx?$/u;
const DIRECTIVE = /(?:\/\/|\/\*)\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?(?=[\s*]|$)([^\n]*)/gu;

/** The suppressions in one file's text: [{ rule: 'suppression/<rule>', line }], one per rule a directive names. */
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

/** Whether a suppression in this file counts: every one outside tests; in a test file, one naming a garden rule or none. */
export const countedIn = (file, rule) =>
  !TEST_FILE.test(file) || rule.startsWith('suppression/garden/') || rule === 'suppression/(every rule)';

/** The fix printed under a new finding: ratchet.json `fixes` by rule, then by plugin. */
export const fixOf = (rule, fixes = {}) => fixes[rule.replace(/\[[\w-]+\]$/u, '')] ?? fixes[rule.split('/')[0]];

/** Writes main's config and plugin into dir/rules and returns the config text with the plugin path made absolute. */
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

/** Lints one side's files (path → text) with the config, from a tree of their own; returns { rule: { file: count } },
 * with each finding's line and text in `found` (rule → file → [{ line, text }]). */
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
  const run = spawnSync(oxlint, ['-c', CONFIG, '--format', 'json', '--report-unused-disable-directives', ...paths], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    // A rule that compares a file with its untouched neighbours (garden/no-copied-journey-function) reads them here.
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

/** The rules a config turns on, top level and in its overrides, by the name a finding carries (ruleOf, kind dropped). */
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

/** The rules the head's config turns on that main's does not. */
export function newRules(mainConfig, headConfig) {
  const was = enabledRules(mainConfig);
  return [...enabledRules(headConfig)].filter((r) => !was.has(r)).sort();
}

/** Every finding of `rules` in the whole tree at `cwd`, linted with its own config: [{ rule, file, line, text }]. */
export function wholeTree(oxlint, rules, cwd = ROOT) {
  const run = spawnSync(oxlint, ['-c', CONFIG, '--format', 'json'], {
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

/** Main's config doesn't know a rule this change turns on, so it reads that rule's suppressions as unused: they are
 * taken off the head's `unused-suppression` count, file by file (each directive naming only such rules). */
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

/** The verdict: one row per rule seen on either side, and the rules that rose. */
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
    // A suppression of a rule this change turns on is how an old case lands without a fix (wholeTree), so it is excused.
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

/**
 * Main as it is now, the rules a change is judged by, fetched fresh on CI and on the Mac alike: a branch cut before main
 * gained a rule otherwise passed the push-time run on a stale origin/main and failed CI's minutes later. On the Mac it is
 * fetched from `origin` and read by its fetched commit (FETCH_HEAD is this worktree's own, so builders pushing at once on
 * one repository never share a ref); a repository with no `origin` remote has only its own origin/main. null: the fetch
 * failed, and nothing is judged with rules that may be old.
 */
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
  // main-bisect's proven revert of X is judged against X^, the code it restores (exact-revert.mjs autoRevertOf), over
  // the files it touches: a culprit that deleted code today's rules count can still be reverted (project-state#3635).
  const restored = autoRevertOf(process.env, main, git);
  const from = restored ? `${restored}^` : base;
  if (restored)
    console.log(
      `lint-ratchet: main-bisect's automatic revert of ${restored.slice(0, 10)}, judged against ${restored.slice(0, 10)}^, the code it restores`,
    );
  const files = restored ? restoredFrom(changedFiles(base, head), from) : restoredFiles(changedFiles(base, head), deletedOn(base));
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
    const baseCounts = lintSide(read(from, 'base'), rules.config, join(dir, 'base'), oxlint);
    const headFiles = read(head, 'head');
    const headConfig = restored ? null : show(head, CONFIG);
    // New against the merge base and not yet in main's config: a rule main already enforces was judged when it landed there.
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

if (import.meta.url === `file://${process.argv[1]}`) process.exit(run());
