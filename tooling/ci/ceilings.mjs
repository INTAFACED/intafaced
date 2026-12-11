#!/usr/bin/env node
/**
 * CEILINGS: the numbers our runs have won, each held under a ceiling so it cannot drift back (project-state#4696).
 *
 * Each number is counted on HEAD's tree through git (git grep, so the checkout's files are never read), by the
 * definition in NUMBERS below, the same as its run's scorer. tooling/ci/ceilings.json holds each number's ceiling
 * (`max`) and its `room`: how far above the count `--tighten` sets the ceiling, so a product change has room to land.
 *
 * CI's Rules from main job runs main's copy on the pull request's merge, with main's ceilings.json (--ceilings), so a
 * change cannot lift the ceiling it is judged by. It fails when a number is over its ceiling, naming the number, its
 * count and the fix, and when the change's own ceilings.json raises a ceiling or drops a number (it would land the
 * raise for the next change). A ceiling only falls: a change that cuts a number lowers its ceiling with --tighten.
 *
 *   node tooling/ci/ceilings.mjs [--ceilings <file>]   judge HEAD; exit 1 naming each number over its ceiling
 *   node tooling/ci/ceilings.mjs --tighten             lower each ceiling in ceilings.json to its count + room
 *   node tooling/ci/ceilings.mjs --json [--ref <ref>]  the counts and ceilings, on <ref> (project-state#4696's scorer)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const FILE = 'tooling/ci/ceilings.json';
const CODE = ['*.ts', '*.tsx', '*.mts', '*.cts', '*.js', '*.mjs', '*.cjs', '*.rs'];
// Product code: project-state#4690's scorer, its test paths left out.
const NOT_TESTS = [
  ...['test', 'tests', '__tests__', 'e2e', 'journey', 'journeys', 'fixture', 'fixtures', '__mocks__', 'testdata', 'bench', 'benches'].map(
    (d) => `:(exclude,glob)**/${d}/**`,
  ),
  ...['*.test.*', '*.spec.*', '*.pw.*', '*.e2e.*', '*_test.rs', '*/tests.rs'].map((p) => `:(exclude)${p}`),
];
/** Each number: the lines git grep counts (`pattern`, extended; none counts every line of a text file) in `paths`, and the
 *  run that won it. */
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
  'markdown lines': { run: 'project-state#4691', pattern: null, paths: ['*.md'], fix: 'cut prose: a rule a check holds needs no page' },
};

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

/** A number's count on `ref`'s tree: the sum of git grep -c over its paths (git grep exits 1 on no match: 0). */
export function count(n, { ref = 'HEAD', cwd = process.cwd() } = {}) {
  const how = n.pattern === null ? ['-I', '-e', ''] : ['-E', '-e', n.pattern];
  let out = '';
  try {
    out = git(['grep', '-c', ...how, ref, '--', ...n.paths], cwd);
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  return out
    .split('\n')
    .filter(Boolean)
    .reduce((s, l) => s + Number(l.slice(l.lastIndexOf(':') + 1)), 0);
}

/** The findings, given each count, the ceilings judged by (main's) and the change's own ceilings file (null: none). */
export function judge(counts, ceilings, own) {
  const out = [];
  for (const [name, c] of Object.entries(ceilings.numbers)) {
    const n = counts[name];
    if (n === undefined) out.push(`${name}: ${FILE} holds a ceiling for it, but ceilings.mjs counts no such number`);
    else if (n > c.max)
      out.push(
        `${name}: ${n.toLocaleString('en')} is over its ceiling of ${c.max.toLocaleString('en')} (+${(n - c.max).toLocaleString('en')}): ${NUMBERS[name].fix}; the ceiling never rises (project-state#4696)`,
      );
  }
  for (const [name, c] of Object.entries(own?.numbers ?? ceilings.numbers)) {
    const was = ceilings.numbers[name];
    if (was && c.max > was.max)
      out.push(`${name}: this change raises its ceiling in ${FILE} from ${was.max} to ${c.max}; a ceiling only falls`);
  }
  for (const name of Object.keys(ceilings.numbers))
    if (own && !own.numbers?.[name]) out.push(`${name}: this change drops its ceiling from ${FILE}; a ceiling only falls`);
  return out;
}

/** Each ceiling lowered to its count + room, never raised. */
export function tighten(counts, ceilings) {
  const numbers = Object.fromEntries(
    Object.entries(ceilings.numbers).map(([k, c]) => [k, { ...c, max: Math.min(c.max, counts[k] + c.room) }]),
  );
  return { ...ceilings, numbers };
}

function main(argv) {
  const at = argv.indexOf('--ceilings');
  const ownText = (() => {
    try {
      return readFileSync(FILE, 'utf8');
    } catch {
      return null;
    }
  })();
  const ceilings = JSON.parse(at >= 0 ? readFileSync(argv[at + 1], 'utf8') : ownText);
  const ref = argv.includes('--ref') ? argv[argv.indexOf('--ref') + 1] : 'HEAD';
  const counts = Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, count(n, { ref })]));
  if (argv.includes('--json')) {
    const at = ref === 'HEAD' ? ceilings : JSON.parse(git(['show', `${ref}:${FILE}`]));
    return void console.log(JSON.stringify({ ref: git(['rev-parse', ref]).trim(), counts, ceilings: at.numbers }, null, 2));
  }
  if (argv.includes('--tighten')) {
    writeFileSync(FILE, `${JSON.stringify(tighten(counts, ceilings), null, 2)}\n`);
    return void console.log(`${FILE}: each ceiling at most its count + room`);
  }
  for (const [k, c] of Object.entries(ceilings.numbers))
    console.log(`${k}: ${counts[k]?.toLocaleString('en') ?? 'not counted'} of ceiling ${c.max.toLocaleString('en')}`);
  const found = judge(counts, ceilings, at >= 0 && ownText ? JSON.parse(ownText) : null);
  if (at >= 0 && ownText === null) found.push(`this change deletes ${FILE}; a ceiling only falls`);
  for (const f of found) console.log(`::error title=Ceilings::${f}`);
  if (found.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
