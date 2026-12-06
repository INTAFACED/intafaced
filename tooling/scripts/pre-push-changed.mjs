#!/usr/bin/env node
/**
 * CI's cheap checks on what a push changes, run by .githooks/pre-push before the push, the way t3code's agents run
 * `check:changed` ("It runs CI's fast checks for changed files: format, lint, knip, ...", pingdotgg/t3code@e414cfd
 * AGENTS.md:103). Nino's decision of 23 Nov 2026 (project-state#3859, weed project-state#3754): 704 of 1,046 first pushes
 * passed CI over 16-23 Nov; of the 210 that failed, 61 left a generated or recorded file stale and 20 failed dead-code.
 *
 * Each check runs only when the push changes what it reads, runs CI's own command or test, and a refusal names the
 * command that fixes it:
 *   format              prettier --check on the changed files                      `pnpm format:check`
 *   dead-code           knip on the workspaces the push changes (dead-code.mjs --changed)  the dead-code gate (Doctrine gates)
 *   procedure registry  each package's procedure-registry.mjs --check              procedure-registry.test.ts
 *   recorded calls, ui tokens, ops-desk catalog, futures selectors: the one test file, after the turbo-cached build its
 *                       package's tests need                                       the Tests job
 *   render record       render.compare.tsx, only on the parts the change most likely redraws (at most MAX_PARTS)
 *   tooling tests       each changed tooling test file, each changed tooling/**\/x.mjs's own x.test.mjs and its folder's  the tooling-tests gate
 *   bug test            a fix/<n> push for a `bug` issue that adds or changes no test file (file names only), unless every
 *                       file is a generated list its own check proves (bug-test-base.mjs GENERATED_LISTS) or only
 *                       comments change (its commentOnly); and one whose every changed test imports a module or export only
 *                       the fix adds, so none loads on the code before it (pre-push-bug-imports.mjs, git only)  Bug test on the base
 *   typecheck           turbo's typecheck of each package whose code the push changes (no dependents)  Typecheck & build
 *   unit tests          each changed vitest file, and those beside a changed file (x.ts: x.test.ts, x.render.test.tsx),
 *                       in its package's vitest; never a database one (*.pg.test.*, *.db.test.*)   the Tests job
 *                       Without TEST_DATABASE_URL here, a run whose only failures are whole suites in files that read it
 *                       (a database `describe` whose `beforeAll` needs one) is NO DATABASE, not a refusal (#13916)
 * The bug test and tooling tests are #11485: over 24 hours to 29 Nov, 19 PR runs failed the tooling-tests gate and 8
 * failed the bug test for want of a test file, each a CI round for what is known here in seconds. The import half is
 * project-state#4355: over 28 Nov-5 Dec 2026, 45 first pushes failed the Bug test with a test that "does not load on the
 * code before this fix".
 * The typecheck and unit tests are the rest of t3code's check:changed ("typecheck of the affected packages and their
 * dependents, the test files beside the changed files", pingdotgg/t3code@992fc07 scripts/check-changed.ts), which #9599
 * had left out for the box's CPU (project-state#4355). Over 3-5 Dec 2026, 180 of 473 first pushes failed CI; in 120 the
 * failure was the builder's own (not a red main, not CI's API budget): 19 a typecheck and 26 a unit test, 7 of those
 * beside a changed file. Measured on the box at load 60-71: a changed package's typecheck 21-42 s at 0.44-0.66 GB, a
 * Customer render test 40 s at 0.19 GB. They run one after another with the other test checks, under the limit, and
 * turbo takes INTAFACED_LOCAL_JOBS tasks at once; dependents, the import graph (vitest's `related` ran past 10 minutes on
 * one Customer file) and the full suites stay CI's. The lint ratchet, the wire replay, the journey-file scans and the size
 * count stay in the hook itself.
 *
 *   exit 0  every check that ran passed, or the checks ran past the limit (TIMEOUT: stopped; CI judges them), or a test
 *           check's only failures were tests past a per-test limit a test names itself (vitest's default 5 s is lifted to
 *           the check's own limit, ownLimit) (TIMEOUT too, #13254: on a loaded box the
 *           recorded-calls scan ran past 5 s and the push was refused for calls nobody had written)
 *   exit 1  a check failed: its output is printed, then the command that fixes it
 *
 *   node tooling/scripts/pre-push-changed.mjs [--base <commit>] [--limit <seconds>] [--refusals <file>] [--build-after <file>]
 *                                             [--branches "<branch> ..."]
 *   --branches names the branches the push sends (the hook's remote refs; else the checked-out branch): a `fix/<n>` one
 *   is read for the bug test, its issue's labels asked of GitHub with `gh` only when the change holds no test file.
 *   --refusals writes the name of each check that refused, one a line, for the hook's list at the end.
 *   --build-after holds the turbo build (and the checks that need it) until that file exists: the hook creates it once
 *   its wire replay, which builds with turbo too, is done, so two builds never write the same packages at once. The
 *   checks that build nothing run meanwhile; the ones that wait get the whole limit from when it opens.
 */
import { spawn, execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localJobs } from './local-jobs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIMIT_SECONDS = 90;
/**
 * The most the whole hook may take: every check gets its own LIMIT_SECONDS from when it starts (t3code's check:changed
 * gives each step its own 900 s), and none runs past this. Until 5 Dec 2026 the test checks shared one 90 s limit in
 * their one-at-a-time line, so on a busy box the line ran out after its first two checks and the rest let the push
 * through: at load 55-75 on 16 cores, 4 of a real push's 6 test checks ended TIMEOUT, its typecheck and the tests
 * beside its changed files among them (project-state#4355). Over 28 Nov-5 Dec, 94 first pushes failed CI in a test
 * file the push itself changed, and 55 on a type error.
 */
const TOTAL_SECONDS = 300;
/** The line's order: the checks that caught most first pushes CI failed go first (lineRank). */
export function lineRank(c) {
  if (c.id.startsWith('unit tests')) return 0;
  if (c.id === 'typecheck') return 1;
  return 2;
}
/** The render parts one push may compare: each costs about a second, and the first few the module transforms (13 s for one). */
const MAX_PARTS = 8;
const RENDER_DIR = 'apps/customer/render-record';
/**
 * The test checks' packages, and the vitest each runs from its own folder: `pnpm --filter <pkg> exec` held a 108 MB pnpm
 * beside every run, and a builder's push must fit its 1.5 GB (project-state#3674).
 */
const PACKAGE_DIR = { '@intafaced/customer': 'apps/customer', '@intafaced/ui': 'packages/ui', '@intafaced/admin': 'apps/admin' };
const VITEST = ['node_modules/.bin/vitest'];

const CODE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js|jsx)$/;
const TEST = /\.(?:test|spec|node-test|compare)\.[cm]?[jt]sx?$/;
/**
 * A file a package's vitest runs, and one of those that needs a database (CI's Tests job has Postgres; a push does not):
 * `x.pg.test.ts`, `x.db.test.ts`, or svc-trade's `x.sql.test.ts` (#13836).
 */
const VITEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const DATABASE_TEST = /\.(?:pg|db|sql)\.(?:test|spec)\./;

/**
 * The vitest files a push's changed files call for in one package (its folder `dir`), relative to that folder: each
 * changed one, and each beside a changed file (`x.ts`: `x.test.ts`, `x.render.test.tsx`), never a database one.
 * `siblings(folder)` lists a folder's file names.
 */
function besideTests(dir, present, siblings) {
  const out = new Set();
  for (const f of present) {
    if (!f.startsWith(`${dir}/`) || !CODE.test(f)) continue;
    if (VITEST_FILE.test(f)) out.add(f);
    else {
      const prefix = `${basename(f).replace(/\.[^.]+$/, '')}.`;
      for (const e of siblings(dirname(f))) if (e.startsWith(prefix) && VITEST_FILE.test(e)) out.add(`${dirname(f)}/${e}`);
    }
  }
  return [...out]
    .filter((f) => !DATABASE_TEST.test(f))
    .map((f) => f.slice(dir.length + 1))
    .sort();
}

/** The extensions `pnpm format:check` checks, from package.json's format:check (`prettier --check "**\/*.{ts,...}"`). */
export function formatExtensions(script) {
  const m = /\{([^}]+)\}/.exec(script ?? '');
  return m ? m[1].split(',') : [];
}

/** Each package whose `procedures:write` writes its registry: its folder, and the `--check` arguments that script uses. */
export function registriesOf(packages) {
  const out = [];
  for (const { dir, json } of packages) {
    const write = json.scripts?.['procedures:write'];
    const m = write && /node (\S*procedure-registry\.mjs) (\S+) (\S+) (\S+)/.exec(write);
    if (m) out.push({ dir, name: json.name, script: m[1], args: [m[2], m[3], m[4]] });
  }
  return out;
}

const under = (files, re) => files.some((f) => re.test(f));

/**
 * The checks this push's changed files call for, each with what it runs and the command that fixes it. Pure: the
 * caller gives the files (all changed, and those still present) and what the repo holds.
 */
export function plan({
  changed,
  present,
  formatExts,
  registries,
  has,
  base,
  needsBuild = {},
  runsAlone = () => false,
  workspaces = [],
  siblings = () => [],
  jobs = null,
  changesFuturesList = () => false,
}) {
  const checks = [];
  const fmt = new RegExp(`\\.(?:${formatExts.join('|')})$`);
  const toFormat = present.filter((f) => fmt.test(f));
  if (formatExts.length && toFormat.length && has('node_modules/.bin/prettier'))
    checks.push({
      id: 'format',
      cmd: ['node_modules/.bin/prettier', '--check', ...toFormat],
      fix: `pnpm exec prettier --write ${toFormat.length <= 6 ? toFormat.join(' ') : '<the files above>'}`,
    });
  if (
    has('tooling/ci/dead-code.mjs') &&
    has('node_modules/knip/bin/knip.js') &&
    (under(changed, CODE) || changed.some((f) => /(?:^|\/)(?:package\.json|knip\.jsonc)$/.test(f)))
  )
    checks.push({
      id: 'dead-code',
      cmd: ['node', 'tooling/ci/dead-code.mjs', '--changed', ...(base ? ['--base', base] : [])],
      fix: 'delete each file or export named above, or drop its `export` (its line says which); check again: node tooling/ci/dead-code.mjs --changed',
    });
  for (const r of registries)
    if (has('node_modules/.bin/prettier') && changed.some((f) => f.startsWith(`${r.dir}/src/`)))
      checks.push({
        id: `procedure registry (${r.name})`,
        cmd: ['node', r.script, ...r.args, '--check'],
        cwd: r.dir,
        fix: `pnpm --filter ${r.name} procedures:write`,
      });
  // The test checks build with turbo and run vitest: without this worktree's install the lint ratchet refuses first.
  const tests = has('node_modules/.bin/turbo');
  // Volt count, recorded calls and the render record read apps/customer/src (the render sweep also a helper beside the
  // journeys), never a journey file: a push of journey files alone builds nothing (project-state#3912).
  const customer = tests && under(changed, /^apps\/customer\/(?!tests\/real-app\/[^/]+\.pw\.mjs$)/);
  const ui = tests && under(changed, /^packages\/ui\//);
  const contracts = tests && under(changed, /^packages\/contracts\/src\//);
  const vitest = (id, pkg, file, fix, extra = []) => ({
    id,
    vitest: true,
    build: pkg,
    cwd: PACKAGE_DIR[pkg],
    cmd: VITEST.concat('run', file, ...extra),
    fix: `${fix}; check again: pnpm --filter ${pkg} exec vitest run ${file}`,
  });
  if ((customer || contracts) && has('apps/customer/src/app/recorded-calls.test.ts'))
    checks.push(
      vitest(
        'recorded calls',
        '@intafaced/customer',
        'src/app/recorded-calls.test.ts',
        'make each call named above with api.call(RECORD, input) from its record, not by its module and path strings',
      ),
    );
  // The hex scan reads packages/ui's components and the Customer app's screens (features/<id>/screen/ and the desk's) and shell; the rest reads packages/ui's theme.
  if (
    tests &&
    under(changed, /^(?:packages\/ui\/src\/|apps\/customer\/src\/(?:screens|app|features\/[^/]+\/screen)\/)/) &&
    has('packages/ui/src/theme/tokens.test.ts')
  )
    checks.push(
      vitest(
        'ui tokens',
        '@intafaced/ui',
        'src/theme/tokens.test.ts',
        'use a colour token from packages/ui/src/theme/tokens.ts in place of each hex in the files named above',
      ),
    );
  const catalogReads =
    tests &&
    (under(changed, /^apps\/admin\/src\/lib\//) ||
      contracts ||
      under(changed, /^services\/[^/]+\/src\/(?:router\.ts|router\/|routes\/|wire-replay\.golden\/)/));
  if (catalogReads && has('apps/admin/src/lib/ops-desk/catalog.test.ts'))
    checks.push(
      vitest(
        'ops-desk catalog',
        '@intafaced/admin',
        'src/lib/ops-desk/catalog.test.ts',
        "point each read named above at a query its service's router has, or add the query",
      ),
    );
  // The futures desk's selector contract: its checked-in list is built from the futures journeys and their helpers
  // (apps/customer/scripts/futures-selectors-reads.mjs), so a push of one of them alone can leave it stale. Its test
  // builds the list as CI does (the tester walk's entries kept from the list), so it can't refuse what CI passes.
  if (tests && changed.some(changesFuturesList) && has('apps/customer/scripts/futures-selectors.test.mjs'))
    checks.push(
      vitest(
        'futures selectors',
        '@intafaced/customer',
        'scripts/futures-selectors.test.mjs',
        'node apps/customer/scripts/futures-selectors.mjs --write, then commit the list it writes',
      ),
    );
  if ((customer || ui) && has('apps/customer/src/app/render-record/render.compare.tsx'))
    checks.push({
      id: 'render record',
      build: '@intafaced/customer',
      vitest: true,
      render: true,
      fix: 'pnpm --filter @intafaced/customer render:record, then commit the recordings it changes (they are the change in what people see)',
    });
  // The packages whose code the push changes (`workspaces`: each package's folder and package.json): their typecheck, and
  // the vitest files beside the changed files, each after the others in the test checks' one-at-a-time line.
  const touched = workspaces.filter((w) => changed.some((f) => f.startsWith(`${w.dir}/`) && CODE.test(f)));
  const typed = touched.filter((w) => w.json.scripts?.typecheck);
  if (tests && typed.length) {
    const filters = typed.map((w) => `--filter=${w.json.name}`);
    checks.push({
      id: 'typecheck',
      heavy: true,
      cmd: [
        'node_modules/.bin/turbo',
        'run',
        'typecheck',
        '--output-logs=errors-only',
        ...(jobs ? [`--concurrency=${jobs}`] : []),
        ...filters,
      ],
      fix: `fix each type error named above; check again: pnpm turbo run typecheck ${filters.join(' ')}`,
    });
  }
  for (const w of touched) {
    if (!/\bvitest\b|run-all\.mjs/.test(w.json.scripts?.test ?? '') || !has(`${w.dir}/node_modules/.bin/vitest`)) continue;
    const files = besideTests(w.dir, present, siblings);
    if (tests && files.length)
      checks.push({
        id: `unit tests (${w.json.name})`,
        vitest: true,
        build: w.json.name,
        cwd: w.dir,
        cmd: VITEST.concat('run', ...files),
        fix: `make each failing test named above pass (fix the code it checks, or the test if the test is wrong); check again: pnpm --filter ${w.json.name} exec vitest run ${files.join(' ')}`,
      });
  }
  const tooling = toolingTestsOf(changed, has, needsBuild).filter((f) => !runsAlone(f));
  if (tooling.length)
    checks.push({
      id: 'tooling tests',
      cmd: ['node', '--test', '--test-concurrency=1', ...tooling],
      fix: `make each failing test named above pass (fix the code it checks, or the test if the test is wrong); check again: node --test ${tooling.join(' ')}`,
    });
  return checks;
}

/**
 * The tooling tests a push runs before it goes: each changed `tooling/**\/*.test.mjs`, and each changed (or deleted)
 * `tooling/**\/x.mjs`'s own `x.test.mjs` and its folder's (`dir/x.mjs`: `dir.test.mjs`), when they are there. The tooling-tests gate runs them all on CI (tooling-tests.mjs);
 * those that read a build (its NEEDS_BUILD) stay in CI's build job, and the caller leaves out those marked to run alone
 * (they take the checkout's index lock or fetch into its .git, beside the hook's own fetch).
 */
export function toolingTestsOf(changed, has, needsBuild = {}) {
  const out = new Set();
  for (const f of changed) {
    if (!/^tooling\/.*\.mjs$/.test(f) || /(?:^|\/)(?:node_modules|dist|\.turbo)\//.test(f)) continue;
    const own = f.endsWith('.test.mjs') ? [f] : [f.replace(/\.mjs$/, '.test.mjs'), `${dirname(f)}.test.mjs`];
    for (const t of own) if (has(t) && !(t in needsBuild)) out.add(t);
  }
  return [...out].sort();
}

/**
 * The refusal CI's Bug test on the base gives before it runs anything (bug-test-base.mjs `verdict`): a fix for a `bug`
 * issue whose change adds or changes no test file. `changedStatus` is git's `--name-status` against the base; a path is a
 * test as that job reads it (`isTestPath`, and `kindOf` not null: a test, a journey, a Rust, a forge or a Java test). Null: nothing to refuse.
 * A change whose every file is a generated list (that job's `generatedProof`, #11985) is proven by the list's own check: not refused.
 */
export function bugTestRefusal({ issue, changedStatus, isTestPath, kindOf, generatedProof = () => null }) {
  if (generatedProof(changedStatus)) return null;
  const tests = changedStatus.filter((c) => c.status !== 'D' && isTestPath(c.path) && kindOf(c.path, '', {}) !== null);
  if (tests.length) return null;
  return `this fix for #${issue} adds or changes no test file: CI's Bug test on the base fails it with "this fix for #${issue} adds or changes no test file, so nothing shows it catches the bug".`;
}

const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'); // vitest colours its report under FORCE_COLOR

/**
 * Whether a vitest run failed only because its tests ran past vitest's own per-test limit (`Error: Test timed out in
 * 5000ms.`), which says the box was busy, not that the check found anything (#13254). Read from vitest's default
 * report: every test under "Failed Tests N" is one of the N, and the error each prints is that timeout with vitest's
 * hint under it. Anything else is a real failure: an assertion, a thrown error (even one worded as a timeout), a hook's
 * timeout, a file that failed to load ("Failed Suites"), an unhandled error, or a report this cannot read.
 */
export function onlyTimedOut(out) {
  const text = String(out ?? '').replace(COLOUR, '');
  if (/Failed Suites|Unhandled (?:Errors?|Rejection)|Type Errors/.test(text)) return false;
  const header = /⎯ Failed Tests (\d+) ⎯/.exec(text);
  if (!header) return false;
  const summary = /^\s*Tests\s+(\d+) failed\b/m.exec(text);
  if (!summary || summary[1] !== header[1]) return false;
  // Each failed test's report: its FAIL line(s) (vitest names every test an error failed together), then the error's
  // first two lines. vitest's own timeout is its message and then its hint; a test that throws that message has no hint.
  const reports = [];
  for (const line of text.slice(header.index + header[0].length).split('\n')) {
    const last = reports.at(-1);
    if (/^\s*FAIL\s/.test(line)) {
      if (last && !last.error.length) last.tests++;
      else reports.push({ tests: 1, error: [] });
    } else if (last && last.error.length < 2 && line.trim()) last.error.push(line.trim());
  }
  return (
    reports.length > 0 &&
    reports.reduce((n, r) => n + r.tests, 0) === Number(header[1]) &&
    reports.every(
      ({ error: [message, hint] }) =>
        /^Error: Test timed out in \d+ms\.?$/.test(message ?? '') && (hint ?? '').startsWith('If this is a long-running test, '),
    )
  );
}

/**
 * The suites of a vitest run that failed as a whole (its "Failed Suites", a `describe` whose `beforeAll` threw) in a file
 * that reads `TEST_DATABASE_URL` (`readsDatabase(file)`, file relative to the run's folder), and whether those are its
 * only failures (#13916). A push runs where CI's Tests job has Postgres and the box may have none: 286 test files read
 * that variable without a `.pg.`/`.db.` name, and a database suite of one (algo-result.test.ts's "shared test postgres")
 * throws "TEST_DATABASE_URL is required" in its `beforeAll` while the file's no-database `describe` runs and passes.
 * A failed test, a file that failed to load (`FAIL  f [ f ]`), an unhandled or type error, or a suite in a file that
 * reads no database is a finding, so `only` is false.
 */
export function databaseSuites(out, readsDatabase) {
  const text = String(out ?? '').replace(COLOUR, '');
  const header = /⎯ Failed Suites (\d+) ⎯/.exec(text);
  if (!header) return { suites: [], only: false };
  const rest = text.slice(header.index + header[0].length);
  const end = rest.search(/⎯ Failed Tests \d+ ⎯|^\s*Test Files\s/m);
  const fails = [...(end < 0 ? rest : rest.slice(0, end)).matchAll(/^[ \t]*FAIL[ \t]+(\S+)[ \t]*(.*)$/gm)].map(([, file, after]) => ({
    file,
    whole: after.trim().startsWith('['),
    named: after.trim().startsWith('>'),
  }));
  const suites = fails.filter((f) => f.named && readsDatabase(f.file)).map((f) => f.file);
  const only =
    fails.length > 0 && suites.length === fails.length && !/⎯ Failed Tests \d+ ⎯|Unhandled (?:Errors?|Rejection)|Type Errors/.test(text);
  return { suites, only };
}

/** Whether a test file's text reads the test database's address (CI's Tests job sets it; a push may have none). */
export const readsTestDatabase = (source) => /\bTEST_DATABASE_URL\b/.test(source);

// ── render record: which parts this change most likely redraws ──────────────────────────────────────────────────────

const unescape = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;|&#xa0;/g, ' ')
    .replace(/&amp;/g, '&');

/** A recording's pieces: each class name, attribute value and text, as the page shows them. */
export function piecesOfRecording(html) {
  const out = new Set();
  for (const m of html.matchAll(/\s[\w:-]+="([^"]*)"/g)) {
    const v = unescape(m[1]).trim();
    if (v) out.add(v);
    for (const word of v.split(/\s+/)) if (word) out.add(word);
  }
  for (const m of html.matchAll(/>([^<]+)</g)) {
    const t = unescape(m[1]).trim();
    if (t) out.add(t);
  }
  return out;
}

/** A source text's pieces a page could show: its string literals and their words, JSX text and CSS class names. */
export function piecesOfSource(text) {
  const out = new Set();
  const add = (s) => {
    const t = s.trim();
    if (t.length >= 4 && /[A-Za-z]/.test(t) && !/^[./@]/.test(t)) out.add(t);
  };
  for (const m of text.matchAll(/(['"`])((?:(?!\1)[^\\\n]){3,160})\1/g)) {
    const lit = m[2];
    for (const part of lit.split(/\$\{[^}]*\}/)) add(part);
    for (const word of lit.split(/\s+/)) if (/-/.test(word) || word.length >= 8) add(word);
  }
  for (const m of text.matchAll(/>\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*?)\s*</g)) add(m[1]);
  for (const m of text.matchAll(/\.([A-Za-z][\w-]{2,})/g)) add(m[1]);
  return out;
}

/** A recording's file name as its part's name: `bank__transfers--standing-order-revision-0.html` is `/bank/transfers#standing-order-revision-0`. */
export function partOfFile(file) {
  const [base, state] = file.replace(/\.html$/, '').split('--');
  const route = base === 'root' ? '/' : `/${base.replaceAll('__', '/')}`;
  return state ? `${route}#${state}` : route;
}

/**
 * The recordings a change most likely redraws, most likely first: each source piece the change touches (its changed
 * lines count three times, the rest of its files once) scores the recordings that show it, rarer pieces more. A piece
 * most recordings show (the shell) picks none. At most `max`; none when the change shows in no recording's text.
 */
export function pickRecordings({ recordings, changedPieces, filePieces }, max = MAX_PARTS) {
  const df = new Map();
  for (const pieces of recordings.values()) for (const p of pieces) df.set(p, (df.get(p) ?? 0) + 1);
  const common = recordings.size / 2;
  const score = new Map();
  const credit = (pieces, weight) => {
    for (const p of pieces) {
      const n = df.get(p);
      if (!n || n > common) continue;
      for (const [file, has] of recordings) if (has.has(p)) score.set(file, (score.get(file) ?? 0) + weight / n);
    }
  };
  credit(changedPieces, 3);
  credit(filePieces, 1);
  return [...score]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, max)
    .map(([file]) => file);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/#-]/g, '\\$&');

/** vitest's `-t` for the parts named, plus the stale-recording check, which draws nothing. */
export const renderPattern = (parts) => `part by part (?:${parts.map(escapeRe).join('|')})$|records no part that no longer exists`;

function renderPlan(git, base, changed) {
  const sources = changed.filter(
    (f) => /^(?:apps\/customer\/src|packages\/ui\/src)\//.test(f) && /\.(?:tsx?|css|json)$/.test(f) && !TEST.test(f),
  );
  const recordings = new Map();
  for (const f of readdirSync(join(ROOT, RENDER_DIR)).filter((n) => n.endsWith('.html')))
    recordings.set(f, piecesOfRecording(readFileSync(join(ROOT, RENDER_DIR, f), 'utf8')));
  const changedPieces = new Set();
  const filePieces = new Set();
  for (const f of sources) {
    const hunks = git('diff', '-U0', '--no-color', base, 'HEAD', '--', f)
      .split('\n')
      .filter((l) => /^[+-](?![+-]{2})/.test(l))
      .join('\n');
    for (const p of piecesOfSource(hunks)) changedPieces.add(p);
    for (const at of [base, 'HEAD']) {
      let text = '';
      try {
        text = git('show', `${at}:${f}`);
      } catch {}
      for (const p of piecesOfSource(text)) filePieces.add(p);
    }
  }
  const picked = pickRecordings({ recordings, changedPieces, filePieces });
  // A route the look gate now draws with no recording fails as "not recorded": always compared.
  let unrecorded = [];
  try {
    const routes = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import { sweepRoutes } from './tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
        ],
        { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ),
    );
    const known = new Set([...recordings.keys()].map(partOfFile));
    unrecorded = routes.filter((r) => !known.has(r));
  } catch {}
  return [...new Set([...unrecorded, ...picked.map(partOfFile)])];
}

// ── running ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A test check's vitest takes the check's own time limit as its per-test and per-hook limits. vitest's default (5 s a
 * test) is meant for a test that hangs; under the box's load a test that passes in a second on CI took longer, and the
 * check ended as a TIMEOUT that let the push through (#13254) where CI then failed the push on a real assertion: on
 * 5 Dec 2026 at load 74 on 16 cores, the futures selector list's test on a push CI later failed (c3a31013ed) ended so in
 * the hook, and failed by its own assertion in 14 s with the limit lifted (project-state#4355). A test that names its own
 * limit keeps it; the check's limit still stops the whole run.
 */
export function ownLimit(ms) {
  const limit = Math.max(5_000, Math.floor(ms));
  return [`--testTimeout=${limit}`, `--hookTimeout=${limit}`];
}

/** Runs one command in its own process group, output held; resolves to { verdict: 'pass'|'fail'|'timeout', out }. */
function run([bin, ...args], { cwd = ROOT, deadline, env }) {
  return new Promise((resolve) => {
    const left = deadline - Date.now();
    if (left <= 0) return resolve({ verdict: 'timeout', out: '' });
    let out = '';
    const child = spawn(bin, args, { cwd: join(ROOT, cwd === ROOT ? '' : cwd), env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {}
      resolve({ verdict: 'timeout', out });
    }, left);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ verdict: code === 0 ? 'pass' : 'fail', out });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ verdict: 'fail', out: `${out}${e.message}\n` });
    });
  });
}

/** The repo `gh` is asked about: origin's GitHub name, else this repo's. */
function repoOf(git) {
  try {
    const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(git('remote', 'get-url', 'origin').trim());
    if (m) return m[1];
  } catch {}
  return 'INTAFACED/intafaced';
}

/** An issue as fetch's Response, by `gh api` (the builder's own login), or a throw that bugOf reads as unreadable. */
const ghIssue = (repo) => (n) =>
  new Promise((resolve, reject) =>
    execFile('gh', ['api', `repos/${repo}/issues/${n}`], { timeout: 15_000, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err)
        return reject(
          new Error(
            String(stderr || err.message)
              .trim()
              .split('\n')[0],
          ),
        );
      resolve({ ok: true, status: 200, json: async () => JSON.parse(stdout) });
    }),
  );

/**
 * The bug test's other refusal known from git alone (pre-push-bug-imports.mjs): every changed test the job runs imports a
 * module or an export only the fix adds, so none loads on the code before the fix. Read against origin/main, the base CI
 * merges onto; GitHub is asked whether the issue is a bug only once such a refusal is found.
 */
async function importsCheck({ git, has, from, changedStatus, candidates, base }) {
  if (!has('tooling/scripts/pre-push-bug-imports.mjs')) return null;
  const { refusal } = await import('./pre-push-bug-imports.mjs');
  let main;
  try {
    main = git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main^{commit}').trim();
  } catch {
    main = from;
  }
  const texts = new Map();
  const read = (rev, path) => {
    const key = `${rev}:${path}`;
    if (!texts.has(key)) {
      let text = null;
      try {
        text = git('show', key);
      } catch {}
      texts.set(key, text);
    }
    return texts.get(key);
  };
  const packages = new Map();
  for (const top of ['apps', 'services', 'packages'])
    if (has(top))
      for (const d of readdirSync(join(ROOT, top))) {
        try {
          const name = JSON.parse(readFileSync(join(ROOT, top, d, 'package.json'), 'utf8')).name;
          if (name) packages.set(name, `${top}/${d}`);
        } catch {}
      }
  const packageOf = (path) => {
    for (let dir = dirname(path); dir !== '.' && dir !== '/'; dir = dirname(dir))
      if (has(`${dir}/package.json`)) return JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
    return null;
  };
  const found = (issue) => refusal({ issue, changedStatus, read, base: main, head: 'HEAD', packages, packageOf });
  if (!found(candidates[0])) return null;
  const issue = await base.bugOf(candidates, ghIssue(repoOf(git)), (line) =>
    console.log(`changed-file checks: bug test: ${line} (as CI's Bug test on the base does)`),
  );
  if (!issue) return null;
  return {
    id: 'bug test',
    refused: found(issue),
    fix: `at least one changed test must load on main and fail there by its own expect or assert: in it, import only modules and exports main already has and reach the fix through them, so the Bug test on the base can run it. Check again: node tooling/scripts/pre-push-changed.mjs`,
  };
}

/**
 * The bug test's check, ready-refused, or null: a `fix/<n>` (or `fix/<n>-<words>`) branch whose change holds no test
 * file, for an issue that is a `bug` (or can't be read: CI's Bug test then runs too, bug-test-base.mjs bugOf). No GitHub
 * call when a test is there.
 */
async function bugCheck({ git, has, from, changedStatus, branches }) {
  if (!has('tooling/ci/bug-test-base.mjs')) return null;
  let names = String(branches ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (!names.length)
    try {
      names = [git('symbolic-ref', '--short', 'HEAD').trim()];
    } catch {}
  const base = await import('../ci/bug-test-base.mjs');
  const candidates = [...new Set(names.flatMap((b) => base.bugCandidates({ headRef: b })))];
  if (!candidates.length) return null;
  const seen = bugTestRefusal({
    issue: candidates[0],
    changedStatus,
    isTestPath: base.isTestPath,
    kindOf: base.kindOf,
    generatedProof: base.generatedProof,
  });
  if (!seen) return importsCheck({ git, has, from, changedStatus, candidates, base });
  if (base.commentOnly(from, changedStatus)) {
    console.log('changed-file checks: bug test: this push changes only comments or blank space, so no test can show it and none is needed');
    return null;
  }
  const issue = await base.bugOf(candidates, ghIssue(repoOf(git)), (line) =>
    console.log(`changed-file checks: bug test: ${line} (as CI's Bug test on the base does)`),
  );
  if (!issue) return null;
  return {
    id: 'bug test',
    refused: bugTestRefusal({
      issue,
      changedStatus,
      isTestPath: base.isTestPath,
      kindOf: base.kindOf,
      generatedProof: base.generatedProof,
    }),
    fix: `add the test that fails on the code before this fix, beside the code it checks (a *.test.* file, a journey or a Rust test), in this push; the Bug test on the base runs it there. Check again: node tooling/scripts/pre-push-changed.mjs`,
  };
}

async function main() {
  const flag = (name) => {
    const at = process.argv.indexOf(name);
    return at >= 0 ? process.argv[at + 1] : undefined;
  };
  const limitSeconds = Number(flag('--limit') ?? LIMIT_SECONDS);
  const git = (...a) =>
    execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  let base;
  let changed;
  let present;
  let changedStatus;
  try {
    base = flag('--base') ?? git('merge-base', 'origin/main', 'HEAD').trim();
    changed = git('diff', '--name-only', '--no-renames', base, 'HEAD').split('\n').filter(Boolean);
    present = git('diff', '--name-only', '--no-renames', '--diff-filter=ACMR', base, 'HEAD').split('\n').filter(Boolean);
    changedStatus = git('diff', '--name-status', '--no-renames', base, 'HEAD')
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t'))
      .map(([status, path]) => ({ status: status[0], path }));
  } catch {
    console.log('changed-file checks: git cannot say what this push changes; left to CI');
    return 0;
  }
  if (!changed.length) return 0;
  const has = (f) => existsSync(join(ROOT, f));
  const readJson = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
  // The tooling-tests gate's own lists and the bug test's own reading of a path, from their files (a planted repo may lack them).
  const toolingGate = has('tooling/scripts/tooling-tests.mjs') ? await import('./tooling-tests.mjs') : null;
  const packages = has('packages') ? readdirSync(join(ROOT, 'packages')).filter((d) => has(`packages/${d}/package.json`)) : [];
  const checks = plan({
    changed,
    present,
    formatExts: has('package.json') ? formatExtensions(readJson('package.json').scripts?.['format:check']) : [],
    registries: registriesOf(packages.map((d) => ({ dir: `packages/${d}`, json: readJson(`packages/${d}/package.json`) }))),
    has,
    base,
    needsBuild: toolingGate?.NEEDS_BUILD ?? {},
    runsAlone: (f) => Boolean(toolingGate?.runsAlone(readFileSync(join(ROOT, f), 'utf8'))),
    workspaces: ['apps', 'services', 'packages'].flatMap((top) =>
      has(top)
        ? readdirSync(join(ROOT, top))
            .filter((d) => has(`${top}/${d}/package.json`))
            .map((d) => ({ dir: `${top}/${d}`, json: readJson(`${top}/${d}/package.json`) }))
        : [],
    ),
    siblings: (dir) => {
      try {
        return readdirSync(join(ROOT, dir));
      } catch {
        return [];
      }
    },
    jobs: localJobs(),
    changesFuturesList: has('apps/customer/scripts/futures-selectors-reads.mjs')
      ? (await import('../../apps/customer/scripts/futures-selectors-reads.mjs')).changesTheList
      : undefined,
  });
  const bug = await bugCheck({ git, has, from: base, changedStatus, branches: flag('--branches') });
  if (bug) checks.push(bug);
  if (!checks.length) return 0;

  const started = Date.now();
  const deadline = started + limitSeconds * 1000;
  const env = { ...process.env };
  for (const k of ['WIRE_REPLAY_WRITE', 'RENDER_RECORD', 'NODE_TEST_CONTEXT']) delete env[k];
  // git hands its hook the pushing repo (GIT_DIR and the like); a test that makes its own repo would act on this one.
  for (const k of Object.keys(env)) if (k.startsWith('GIT_') && k !== 'GIT_EXEC_PATH') delete env[k];
  console.log(`changed-file checks: ${checks.map((c) => c.id).join(', ')}; limit ${limitSeconds}s`);

  // The packages the test checks import, from turbo's cache when main's (about a second); a changed package builds here.
  const builds = [...new Set(checks.map((c) => c.build).filter(Boolean))];
  const gate = flag('--build-after');
  let buildDeadline = deadline;
  // The checks that start turbo (the builds, the typecheck, which builds what it reads) wait for the gate.
  const opened = checks.some((c) => c.build || c.heavy)
    ? (async () => {
        // A hook stopped before it opens the gate (Ctrl-C) leaves no waiter behind: it gives up a minute after the limit.
        while (gate && !existsSync(gate) && Date.now() < deadline + 60_000) await new Promise((r) => setTimeout(r, 200));
        buildDeadline = Date.now() + limitSeconds * 1000;
      })()
    : Promise.resolve();
  const built = builds.length
    ? opened.then(() =>
        run(['pnpm', 'turbo', 'run', 'build', '--output-logs=errors-only', ...builds.map((p) => `--filter=${p}^...`)], {
          deadline: buildDeadline,
          env,
        }),
      )
    : Promise.resolve({ verdict: 'pass', out: '' });
  // The checks that build or typecheck run one after another (below), in lineRank's order, each with its own limit.
  const total = started + Math.max(limitSeconds, TOTAL_SECONDS) * 1000;
  const turns = new Map();
  let previous = Promise.resolve();
  for (const c of checks.filter((x) => (x.build || x.heavy) && !x.refused).sort((a, b) => lineRank(a) - lineRank(b))) {
    let release;
    const done = new Promise((resolve) => (release = resolve));
    turns.set(c, { after: previous, release });
    previous = done;
  }
  const results = await Promise.all(
    checks.map(async (c) => {
      const turn = turns.get(c);
      if (turn) await turn.after;
      try {
        return await runCheck(c);
      } finally {
        turn?.release();
      }
    }),
  );

  async function runCheck(c) {
    const t0 = Date.now();
    if (c.refused) return { c, verdict: 'fail', out: c.refused, took: 0 };
    // The typecheck builds what it reads with turbo too: after the gate and after the test checks' build, never beside them.
    if (c.heavy) await Promise.all([opened, built]);
    if (c.build) {
      const b = await built;
      if (b.verdict !== 'pass') return { c, ...b, out: `the packages its test reads did not build:\n${b.out}`, took: 0 };
    }
    let cmd = c.cmd;
    if (c.render) {
      const parts = renderPlan(git, base, changed);
      c.name = c.id;
      c.id = `render record (${parts.length ? parts.join(' ') : 'stale recordings only'})`;
      c.cwd = PACKAGE_DIR['@intafaced/customer'];
      cmd = VITEST.concat('run', '--config', 'vitest.render.config.ts', '-t', renderPattern(parts));
    }
    // The test checks and the typecheck run one after another: each is a vitest or tsc with its own workers, and side by
    // side with knip they took a push past 1.4 GB (project-state#3674). The checks that build nothing run beside them.
    const until = Math.min(Date.now() + limitSeconds * 1000, total);
    const r = await run(c.vitest ? cmd.concat(ownLimit(until - Date.now())) : cmd, { cwd: c.cwd, deadline: until, env });
    // A test check whose only failures are past a per-test limit a test names itself found nothing: a timeout.
    if (c.vitest && r.verdict === 'fail' && onlyTimedOut(r.out)) Object.assign(r, { verdict: 'timeout', testLimit: true });
    // Without a test database here, a suite of a file that needs one failing as a whole is CI's to judge (#13916).
    if (c.vitest && r.verdict === 'fail' && !env.TEST_DATABASE_URL?.trim()) {
      const db = databaseSuites(r.out, (f) => {
        try {
          return readsTestDatabase(readFileSync(join(ROOT, c.cwd ?? '', f), 'utf8'));
        } catch {
          return false;
        }
      });
      if (db.only) Object.assign(r, { verdict: 'no database' });
      else if (db.suites.length) r.noDatabase = db.suites;
    }
    return { c, ...r, took: Math.round((Date.now() - t0) / 1000) };
  }

  const took = Math.round((Date.now() - started) / 1000);
  const red = results.filter((r) => r.verdict === 'fail');
  const late = results.filter((r) => r.verdict === 'timeout');
  for (const r of red) {
    console.error(
      r.noDatabase
        ? `\n  ✖ ${r.c.id} failed — push refused. CI runs the same check with a test database: the failed suites of ${[...new Set(r.noDatabase)].join(', ')} need one (TEST_DATABASE_URL is unset here) and are not counted; the other failures below would fail there the same way:\n`
        : `\n  ✖ ${r.c.id} failed — push refused. CI runs the same check and would fail the same way:\n`,
    );
    console.error(
      r.out
        .trimEnd()
        .split('\n')
        .slice(-60)
        .map((l) => `    ${l}`)
        .join('\n'),
    );
    console.error(`\n    Fix: ${r.c.fix}\n`);
  }
  for (const r of results.filter((x) => x.verdict === 'no database'))
    console.log(
      `changed-file checks: ${r.c.id} NO DATABASE — its only failures were suites that need a test database (TEST_DATABASE_URL is unset here), not a finding; the push goes on and CI's Tests job runs them with one`,
    );
  for (const r of late)
    console.log(
      r.testLimit
        ? `changed-file checks: ${r.c.id} TIMEOUT — its only failures were tests past their time limit (a busy machine), not a finding; the push goes on and CI judges it`
        : `changed-file checks: ${r.c.id} TIMEOUT after ${limitSeconds}s — stopped; the push goes on and CI judges it`,
    );
  console.log(`changed-file checks: ${results.map((r) => `${r.c.id} ${r.verdict}${r.took ? ` ${r.took}s` : ''}`).join(', ')} (${took}s)`);
  const refusals = flag('--refusals');
  if (refusals && red.length) writeFileSync(refusals, red.map((r) => `${r.c.name ?? r.c.id}\n`).join(''));
  return red.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exit(await main());
