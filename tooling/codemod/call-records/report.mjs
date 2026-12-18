#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { portInFlight } from './index.mjs';
import { findSites } from './sites.mjs';
import { toolShape } from './tool-forms.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);
const here = (f) => join(REPO, 'tooling/codemod/call-records', f);
const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' });

export function reasonOf(why) {
  const rules = [
    [/no refusal reader this file can import/, 'service has no exported refusal reader (one file per service)'],
    [/which depends on @intafaced\/contracts, so contracts can't import it/, 'schema from a package that depends on contracts (it stays)'],
    [/reads process\.env, so its schema changes/, "schema picked by the service's settings (one record: field optional, handler refuses)"],
    [/comes from @intafaced\/[a-z-]+, wh|is not declared/, 'answer or input schema from another package or generic'],
    [/named by a template/, 'service or call named by a template'],
    [/has a record form its callers move to one by one/, 'tool kept while a caller is left (each caller named under its own reason)'],
    [
      /call name passed through a wrapper|another caller of its wrapper|but its wrapper/,
      'wrapper that takes its call name (named, with its reason)',
    ],
    [/sends one input value to \d+ records/, 'one input sent to each of a closed set of calls'],
    [/builds the schema/, "schema built by the caller's own function"],
    [/own schema checks the answer/, 'caller schema checks the answer (.refine and the like)'],
    [/no accepted input found|no refused input/, 'no sample inputs'],
    [/can't be exported|cannot be exported/, exportReason],
    [/has no procedure/, 'procedure the codemod cannot find'],
    [/two procedures under one path/, 'two procedures under one path (a switch router)'],
    [/clashes with another/, 'helper name clash (in its record file and its sub-area file)'],
    [/an import cycle/, 'record that would close an import cycle between two contracts files'],
    [/is not a declaration in/, 'helper the closure cannot follow'],
    [/scopedProcedure with a scope or options/, 'scopedProcedure scope or options a record cannot copy'],
    [/which a record cannot name|does not map to a record's/, 'door access a record cannot name (Pre::CoachRun, Settle, ...)'],
    [/guard \S+ kept by hand/, 'guard kept by hand (named, with its reason)'],
    [/guard .*chained/, 'guard chained with .use()'],
    [/guard /, 'guard a record cannot name'],
    [/no \.output\(\)/, 'no answer schema in the router'],
    [/takes no input|as a (query|mutation)/, 'caller disagrees with the router (input or kind)'],
    [/already exports|mounted from a record/, 'record name or file clash'],
  ];
  const kind = rules.find(([re]) => re.test(why))?.[1] ?? 'other';
  return typeof kind === 'function' ? kind(why) : kind;
}

const EXPORT_CONSTRUCTS = [
  [/\.refine\/\.superRefine/, '.refine'],
  [/transform \(a value computed/, 'transform'],
  [/uses lookaround or backreferences/, 'regex lookaround'],
  [/z\.lazy/, 'z.lazy'],
  [/Date object/, 'Date'],
  [/z\.unknown|z\.any/, 'z.unknown or z.any'],
  [/optional root/, 'optional root'],
];
function exportReason(why) {
  const found = EXPORT_CONSTRUCTS.filter(([re]) => re.test(why)).map(([, name]) => name);
  return `record can't be exported as written${found.length ? `: ${found.join(' + ')}` : ''}`;
}

export function helperFindings(sites, found = new Map(), key = (s) => `${s.file}:${s.line}`) {
  const left = new Map(found);
  const counted = new Set();
  for (const s of sites) {
    if ((!s.wrapper && !toolShape(s)) || s.node?.type === 'Property') continue;
    const n = left.get(key(s)) ?? 0;
    if (n === 0) continue;
    left.set(key(s), n - 1);
    counted.add(s);
  }
  return { counted, helperCallers: [...left.values()].reduce((a, b) => a + b, 0) };
}

export function wrapperSenders(sites, counted = new Set()) {
  const by = new Map();
  for (const s of sites) {
    if (!s.wrapper) continue;
    const w = by.get(s.wrapper.key) ?? by.set(s.wrapper.key, { sites: 0, findings: 1 }).get(s.wrapper.key);
    w.sites += 1;
    if (s.node?.type === 'Property' || counted.has(s)) w.findings += 1;
  }
  return [...by.values()].reduce((a, w) => a + w.findings - w.sites, 0);
}

const toolCallers = (sites, counted) => [...sites].filter((s) => toolShape(s) && !counted.has(s)).length;

const deletedAt = (service) => git('log', '--diff-filter=D', '-1', '--format=%H', '--', `services/${service}/src/router.ts`).trim();

export function howToPlan(service, root = REPO, deleted = deletedAt) {
  const inFlight = portInFlight(service, root);
  if (inFlight) return { refused: inFlight };
  if (existsSync(join(root, 'services', service, 'src/router.ts')) || existsSync(join(root, 'services', service, 'src/index.ts')))
    return {};
  if (existsSync(join(root, 'crates', service, 'src/door/calls.rs'))) {
    const rev = deleted(service);
    return rev
      ? { door: `crates/${service}`, fromRev: `${rev}^` }
      : { refused: `crates/${service} has a door but git has no commit deleting services/${service}` };
  }
  return undefined;
}

const services = () =>
  readdirSync(join(REPO, 'services'))
    .filter((d) => d.startsWith('svc-'))
    .concat(readdirSync(join(REPO, 'crates')).filter((d) => d.startsWith('svc-')))
    .filter((d, i, all) => all.indexOf(d) === i)
    .filter((d) => howToPlan(d) !== undefined)
    .sort();

function plan(service, write, how = howToPlan(service) ?? {}) {
  const door = how.door ? ['--door', how.door, '--from-rev', how.fromRev] : [];
  const json = join(tmpdir(), `call-records-report-${process.pid}-${service}.json`);
  const run = spawnSync(
    'node',
    [here('index.mjs'), '--module', service.slice(4), '--service', service, '--json', json, ...door, ...(write ? ['--write'] : [])],
    {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (run.status !== 0) return { error: (run.stderr || run.stdout).split('\n').find((l) => /Error/.test(l)) ?? `exit ${run.status}` };
  return JSON.parse(readFileSync(json, 'utf8'));
}

const count = (rows) => rows.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});

const putBack = () => {
  git('checkout', '--', 'apps', 'services', 'packages/contracts');
  git('clean', '-fdq', '--', 'apps', 'services', 'packages/contracts/src', 'packages/contracts/procedures');
};

export function deep(rows, runOne = runService, checkOne = checksAfter, restore = putBack) {
  for (const row of rows) {
    if (!row.planned) continue;
    try {
      const s = runOne(row);
      if (s.error) {
        row.runError = s.error;
        row.wouldMove = 0;
        continue;
      }
      row.wouldMove = s.rewritten;
      row.records = s.records;
      row.left = count(s.hand.map((h) => reasonOf(h.why)));
      Object.assign(row, checkOne());
    } finally {
      restore();
    }
  }
}

function runService(row) {
  const json = join(tmpdir(), `call-records-report-run-${process.pid}-${row.service}.json`);
  const door = row.door ? ['--door', row.door, '--from-rev', row.fromRev] : [];
  const r = spawnSync('node', [here('run.mjs'), '--module', row.service.slice(4), '--service', row.service, ...door, '--summary', json], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0 || !existsSync(json))
    return { error: `${r.stderr}\n${r.stdout}`.split('\n').find((l) => /^\w*Error: /.test(l)) ?? `exit ${r.status}` };
  return JSON.parse(readFileSync(json, 'utf8'));
}

function checksAfter() {
  const touched = new Set(
    git('status', '--porcelain', '--', 'apps')
      .split('\n')
      .map((l) => l.slice(3))
      .filter(Boolean),
  );
  let typeErrors = 0;
  let untouchedTypeErrors = 0;
  for (const app of readdirSync(join(REPO, 'apps'))) {
    if (!existsSync(join(REPO, 'apps', app, 'tsconfig.json'))) continue;
    const r = spawnSync('node', [join(REPO, 'tooling', 'scripts', 'tsc.mjs'), '--noEmit', '-p', '.'], {
      cwd: join(REPO, 'apps', app),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    for (const line of (r.stdout ?? '').split('\n')) {
      const m = /^([^(]+)\(\d+,\d+\): error TS/.exec(line);
      if (!m) continue;
      if (touched.has(`apps/${app}/${m[1]}`)) typeErrors++;
      else untouchedTypeErrors++;
    }
  }
  const scan = spawnSync('node', ['tooling/ci/secret-scan.mjs'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const secretLiterals = (scan.stderr ?? '')
    .split('\n')
    .filter((line) => /^\s+\[[^\]]+\] (packages\/contracts\/|apps\/|services\/)/.test(line)).length;
  return { typeErrors, untouchedTypeErrors, secretLiterals };
}

export function chosen(all, argv) {
  if (!argv.includes('--service')) return { rows: all };
  const only = (argv[argv.indexOf('--service') + 1] ?? '').split(',').filter(Boolean);
  const unknown = only.filter((s) => !all.includes(s));
  if (!only.length || unknown.length)
    return { error: `--service takes names from: ${all.join(', ')} (not: ${unknown.join(', ') || 'none given'})` };
  return { rows: all.filter((s) => only.includes(s)), only };
}

function main() {
  const argv = process.argv.slice(2);
  const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : undefined;
  const dirty = git('status', '--porcelain', '--', 'apps', 'services', 'packages/contracts').trim();
  if (argv.includes('--deep') && dirty) {
    console.error(`commit or put back these first, so the report can put back exactly what it wrote:\n${dirty}`);
    process.exit(1);
  }
  const pick = chosen(services(), argv);
  if (pick.error) {
    console.error(pick.error);
    process.exit(1);
  }
  const nodes = new Map();
  for (const s of findSites(REPO)) if (!nodes.has(s.node)) nodes.set(s.node, s);
  const named = count([...nodes.values()].map((s) => s.module ?? ''));
  const rows = pick.rows.map((service) => {
    const how = howToPlan(service);
    const found = named[service.slice(4)] ?? 0;
    if (how.refused) return { service, sites: found, refused: how.refused };
    if (how.door && !found) return { service, door: how.door, sites: 0, planned: 0, records: 0, left: {} };
    const s = plan(service, false, how);
    if (s.error && /no src\/router\.ts|no create\*Router function/.test(s.error)) return { service, sites: found, noTrpcRouter: true };
    if (s.error) return { service, sites: found, error: s.error };
    return {
      service,
      ...(how.door ? { door: how.door, fromRev: how.fromRev } : {}),
      sites: s.sites,
      planned: s.rewritten,
      records: s.records.length,
      left: count(s.hand.map((h) => reasonOf(h.why))),
    };
  });
  if (pick.only) {
    if (argv.includes('--deep')) deep(rows);
    const report = { at: new Date().toISOString(), head: git('rev-parse', 'HEAD').trim(), only: pick.only, services: rows };
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ services: rows }, null, 2));
    return;
  }
  const planned = new Set(rows.map((r) => r.service.slice(4)));
  const noService = {};
  for (const s of nodes.values()) {
    if (s.module && planned.has(s.module)) continue;
    const why = s.module
      ? `names a call where the service goes, which no service is (a client bound to one service, given the call's name first: "${s.module}")`
      : `names no service: ${s.problem ?? s.shape}`;
    noService[why] = (noService[why] ?? 0) + 1;
  }
  const failed = rows.filter((r) => r.error && !r.noTrpcRouter);
  if (failed.length === rows.length || failed.length > rows.length / 2) {
    console.error(`the codemod could not plan ${failed.length} of ${rows.length} services (run \`pnpm install\` first):`);
    for (const r of failed.slice(0, 5)) console.error(`  ${r.service}: ${r.error}`);
    process.exit(1);
  }
  if (argv.includes('--deep')) deep(rows);
  const totals = { sites: 0, planned: 0, ...(argv.includes('--deep') ? { wouldMove: 0 } : {}), left: {}, refused: {}, noService };
  for (const r of rows) {
    if (r.refused || r.error) {
      totals.refused[r.service] = { sites: r.sites, why: r.refused ?? r.error };
      continue;
    }
    totals.sites += r.sites ?? 0;
    totals.planned += r.planned ?? 0;
    if ('wouldMove' in totals) totals.wouldMove += r.wouldMove ?? 0;
    for (const [k, n] of Object.entries(r.left ?? {})) totals.left[k] = (totals.left[k] ?? 0) + n;
  }
  const ox = spawnSync(
    join(REPO, 'node_modules/.bin/oxlint'),
    ['-c', join(REPO, '.oxlintrc.json'), '--format', 'json', 'apps', 'packages'],
    {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    },
  );
  if (ox.status !== 0 && ox.status !== 1) {
    console.error(`oxlint did not run (exit ${ox.status}): ${(ox.stderr || '').split('\n')[0]}`);
    process.exit(1);
  }
  const shapes = {};
  const found = new Map();
  for (const d of JSON.parse(ox.stdout || '{"diagnostics":[]}').diagnostics ?? []) {
    if (!/no-call-by-name/.test(d.code ?? '')) continue;
    const helper = d.message.startsWith("a helper given the call's name");
    if (helper) {
      const at = `${join(REPO, d.filename)}:${d.labels?.[0]?.span?.line}`;
      found.set(at, (found.get(at) ?? 0) + 1);
    }
    const k = helper
      ? 'helper given the call name'
      : (/^`([^`]+)`/.exec(d.message)?.[1] ?? (/keyed by the call's name/.test(d.message) ? 'hand schema keyed by a call name' : 'other'));
    shapes[k] = (shapes[k] ?? 0) + 1;
  }
  totals.ruleFindings = Object.values(shapes).reduce((a, b) => a + b, 0);
  totals.byShape = shapes;
  const refusedSites = Object.values(totals.refused).reduce((a, r) => a + r.sites, 0);
  const noServiceSites = Object.values(noService).reduce((a, b) => a + b, 0);
  const sites = [...nodes.values()];
  const { counted, helperCallers } = helperFindings(sites, found);
  totals.wrapperSenders = wrapperSenders(sites, counted);
  totals.toolCallers = toolCallers(sites, counted);
  totals.helperCallers = helperCallers;
  totals.unnamed =
    totals.ruleFindings - totals.sites - refusedSites - noServiceSites - totals.wrapperSenders + totals.toolCallers - totals.helperCallers;
  const report = { at: new Date().toISOString(), head: git('rev-parse', 'HEAD').trim(), totals, services: rows };
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ totals }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
