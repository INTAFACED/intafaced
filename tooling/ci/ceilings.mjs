#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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

export function count(n, { ref = 'HEAD', cwd = process.cwd() } = {}) {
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
    Object.entries(ceilings.numbers).map(([k, c]) => [k, { ...c, max: Math.min(c.max, counts[k] + c.room) }]),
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
  const ref = argv.includes('--ref') ? argv[argv.indexOf('--ref') + 1] : 'HEAD';
  const counts = Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, count(n, { ref })]));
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
  const restored = at >= 0 && over ? autoRevertOf(process.env, git(['rev-parse', 'HEAD^1']).stdout.trim(), (a) => git(a).stdout) : null;
  if (restored)
    console.log(`main-bisect's automatic revert of ${restored.slice(0, 10)}: it restores ${restored.slice(0, 10)}^, so no count holds it`);
  const base = !(at >= 0 && over)
    ? null
    : Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, restored ? Infinity : count(n, { ref: 'HEAD^1' })]));
  found.push(...judge(counts, ceilings, at >= 0 && ownText !== null ? (own ?? { numbers: null }) : null, base));
  for (const f of found) console.log(`::error title=Ceilings::${f}`);
  if (found.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
