#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { autoRevertOf } from './exact-revert.mjs';

export const FILE = 'tooling/ci/ceilings.json';
const GUARD = 'tooling/ci/ceilings.mjs';
const STEP = 'guard=tooling/ci/ceilings.mjs';
const CODE = ['ts', 'tsx', 'mts', 'cts', 'js', 'mjs', 'cjs', 'rs'].map((e) => `:(icase)*.${e}`);
const NOT_TESTS = [
  ...['test', 'tests', '__tests__', 'e2e', 'journey', 'journeys', 'fixture', 'fixtures', '__mocks__', 'testdata', 'bench', 'benches'].map(
    (d) => `:(exclude,glob)**/${d}/**`,
  ),
  ...['*.test.*', '*.spec.*', '*.pw.*', '*.e2e.*', '*_test.rs', '*/tests.rs'].map((p) => `:(exclude)${p}`),
];
export const NUMBERS = {
  'comment lines': {
    run: 'project-state#4689',
    pattern: '^[[:space:]]*(//|/\\*|\\*)',
    paths: [...CODE, ...NOT_TESTS],
    fix: 'delete comments: code that needs one says it in a name',
  },
  suppressions: {
    run: 'project-state#4689',
    pattern: '#\\[allow\\(|(oxlint|eslint)-disable|@ts-(ignore|expect-error|nocheck)',
    paths: CODE,
    fix: 'fix the finding instead of silencing it',
  },
  'product lines': {
    run: 'project-state#4690',
    pattern: null,
    paths: [...CODE, ...NOT_TESTS],
    fix: 'delete code: dead files and exports first (tooling/ci/dead-code.mjs lists them)',
  },
  'test cases': {
    run: 'project-state#4594',
    pattern: '^[[:space:]]*(it|test)(\\.[[:alnum:]_]+)*[[:space:]]*[(<`]',
    paths: ['test', 'spec'].flatMap((k) => ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'].map((e) => `:(icase)*.${k}.${e}`)),
    fix: 'delete a case the 90-day rule frees (tooling/ci/test-catches.json lists the ones that stay)',
  },
  'wire bytes': {
    run: 'project-state#4570',
    dist: 'apps/customer/dist',
    fix: "cut what the Customer app's first open loads (index.html's scripts, preloads and styles, and their static imports): load it later or delete it",
  },
  'CI time': {
    run: 'project-state#4566',
    measured: 'tooling/ci/ci-time.mjs',
    fix: "find which gate or tooling test grew (the Doctrine gates step's per-gate times, or a Tooling tests shard's per-file times, in its log): make it faster; splitting it across more jobs moves no time off this sum",
  },
  'phone desk cold frame': {
    run: 'project-state#4570',
    measured: 'tooling/ci/phone-cold.mjs',
    fix: "find what the desk's first open at phone size now waits on (the bench's largest responses and each open above): load it after the live price, or cut it",
  },
  'Rust p99': {
    run: 'project-state#4572',
    measured: 'tooling/ci/rust-p99.mjs',
    fix: "find what made svc-dex's calls slower (each round's per-call lines above): the order journal's in-place sync first",
  },
  'F2 survivors': {
    run: 'project-state#4531',
    measured: 'tooling/ci/f2-survivors.mjs',
    fix: "make the step's test catch its plant again: the plant's diff shows the fault, and the test must fail on it",
  },
  'markdown lines': {
    run: 'project-state#4691',
    pattern: null,
    paths: [':(icase)*.md'],
    fix: 'cut prose: a rule a check holds needs no page',
  },
};

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error || r.status > 1 || r.stderr.trim())
    throw new Error(`git ${args.slice(0, 2).join(' ')}: ${r.error?.message ?? r.stderr.trim()}`);
  return r;
}

export function coldOpen(dist) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const at = (t, a) => new RegExp(`\\s${a}="([^"]*)"`).exec(t)?.[1];
  const queue = [...html.matchAll(/<(?:script|link)\b[^>]*>/g)]
    .map(([t]) =>
      t.startsWith('<script') ? at(t, 'src') : /^(?:modulepreload|stylesheet)$/.test(at(t, 'rel') ?? '') ? at(t, 'href') : null,
    )
    .filter((u) => u?.startsWith('/') && !u.startsWith('//'));
  const seen = new Set(['/index.html']);
  while (queue.length) {
    const u = queue.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    if (u.endsWith('.js'))
      for (const m of readFileSync(join(dist, u), 'utf8').matchAll(/(?:\bimport|\bfrom)\s*["']([^"']+\.js)["']/g))
        queue.push(posix.join(posix.dirname(u), m[1]));
  }
  const brotli = (u) => brotliCompressSync(readFileSync(join(dist, u)), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  return [...seen].reduce((s, u) => s + brotli(u), 0);
}

export function count(n, { ref = 'HEAD', cwd = process.cwd(), built = false } = {}) {
  if (n.measured) return undefined;
  if (n.dist) return built && existsSync(join(cwd, n.dist, 'index.html')) ? coldOpen(join(cwd, n.dist)) : undefined;
  const how = n.pattern === null ? ['-e', ''] : ['-E', '-e', n.pattern];
  return git(['grep', '-c', '-a', ...how, ref, '--', ...n.paths], cwd)
    .stdout.split('\n')
    .filter(Boolean)
    .reduce((s, l) => s + Number(l.slice(l.lastIndexOf(':') + 1)), 0);
}

export function invalid(c) {
  if (!c || typeof c.numbers !== 'object' || c.numbers === null) return `${FILE} has no "numbers" object`;
  const bad = Object.entries(c.numbers).filter(([, v]) => ![v?.max, v?.room].every((x) => Number.isSafeInteger(x) && x >= 0));
  return bad.length ? `${FILE}: ${bad.map(([k]) => k).join(', ')} need a whole-number max and room` : null;
}

export function judge(counts, ceilings, own, base = null) {
  const out = [];
  for (const [name, c] of Object.entries(ceilings.numbers)) {
    const n = counts[name];
    if (n === undefined && (NUMBERS[name]?.dist || NUMBERS[name]?.measured)) continue;
    if (n === undefined) out.push(`${name}: ${FILE} holds a ceiling for it, but ceilings.mjs counts no such number`);
    else if (n > c.max && (base === null || n > base[name]))
      out.push(
        `${name}: ${n.toLocaleString('en')} is over its ceiling of ${c.max.toLocaleString('en')} (+${(n - c.max).toLocaleString('en')}): ${NUMBERS[name].fix}; the ceiling never rises (project-state#4696)`,
      );
  }
  if (!own) return out;
  const bad = invalid(own);
  if (bad) return [...out, `this change leaves ${bad}; a ceiling only falls`];
  for (const [name, c] of Object.entries(own.numbers)) {
    const was = ceilings.numbers[name];
    if (was && c.max > was.max)
      out.push(`${name}: this change raises its ceiling in ${FILE} from ${was.max} to ${c.max}; a ceiling only falls`);
    else if (was && c.max < was.max && counts[name] > c.max)
      out.push(`${name}: this change lowers its ceiling to ${c.max}, under its count of ${counts[name]}; run --tighten on it again`);
  }
  for (const name of Object.keys(ceilings.numbers))
    if (!own.numbers[name]) out.push(`${name}: this change drops its ceiling from ${FILE}; a ceiling only falls`);
  return out;
}

export function tighten(counts, ceilings) {
  const numbers = Object.fromEntries(
    Object.entries(ceilings.numbers).map(([k, c]) => [k, counts[k] === undefined ? c : { ...c, max: Math.min(c.max, counts[k] + c.room) }]),
  );
  return { ...ceilings, numbers };
}

const shown = (path) => {
  try {
    return git(['show', `HEAD:${path}`]).stdout;
  } catch {
    return null;
  }
};

function main(argv) {
  const at = argv.indexOf('--ceilings');
  const baseAt = argv.indexOf('--base');
  const baseRef = baseAt >= 0 ? argv[baseAt + 1] : null;
  const ref = argv.includes('--ref') ? argv[argv.indexOf('--ref') + 1] : 'HEAD';
  const built = argv.includes('--built');
  const counts = Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, count(n, { ref, built })]));
  if (argv.includes('--json')) {
    const c = JSON.parse(git(['show', `${ref}:${FILE}`]).stdout);
    return void console.log(JSON.stringify({ ref: git(['rev-parse', ref]).stdout.trim(), counts, ceilings: c.numbers }, null, 2));
  }
  const ownText = shown(FILE);
  const ceilings = JSON.parse(at >= 0 ? readFileSync(argv[at + 1], 'utf8') : ownText);
  const broken = invalid(ceilings);
  if (broken) throw new Error(broken);
  if (argv.includes('--tighten')) {
    writeFileSync(FILE, `${JSON.stringify(tighten(counts, ceilings), null, 2)}\n`);
    return void console.log(`${FILE}: each ceiling at most its count + room`);
  }
  for (const [k, c] of Object.entries(ceilings.numbers))
    console.log(`${k}: ${counts[k]?.toLocaleString('en') ?? 'not counted'} of ceiling ${c.max.toLocaleString('en')}`);
  const found = [];
  let own = null;
  if (at >= 0) {
    if (shown(GUARD) === null) found.push(`this change deletes ${GUARD}; a ceiling only falls`);
    if (!(shown('.github/workflows/ci.yml') ?? '').split('\n').some((l) => l.trim() === STEP))
      found.push(`this change takes the Ceilings step (${STEP}) out of ci.yml; a ceiling only falls`);
    if (ownText === null) found.push(`this change deletes ${FILE}; a ceiling only falls`);
    else
      try {
        own = JSON.parse(ownText);
      } catch {
        found.push(`this change leaves ${FILE} unreadable; a ceiling only falls`);
      }
  }
  const over = Object.entries(ceilings.numbers).some(([k, c]) => counts[k] > c.max);
  const baseCommit = (at >= 0 || baseRef) && over ? (baseRef ?? git(['rev-parse', 'HEAD^1']).stdout.trim()) : null;
  const restored = at >= 0 && over ? autoRevertOf(process.env, baseCommit, (a) => git(a).stdout) : null;
  if (restored)
    console.log(`main-bisect's automatic revert of ${restored.slice(0, 10)}: it restores ${restored.slice(0, 10)}^, so no count holds it`);
  const base = !baseCommit
    ? null
    : Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, restored ? Infinity : count(n, { ref: baseCommit })]));
  found.push(...judge(counts, ceilings, at >= 0 && ownText !== null ? (own ?? { numbers: null }) : null, base));
  for (const f of found) console.log(`::error title=Ceilings::${f}`);
  if (found.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
