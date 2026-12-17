import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { narrowTests, buildInputs, writeInputs, gitSource, parseStepWords, SET_ASIDE_FILES } from './test-judge.mjs';
import { narrowedTests } from './ci-review.mjs';

const R = 'apps/customer/tests/real-app';
const JX = `${R}/J-x-01.pw.mjs`;
const JY = `${R}/J-y-01.pw.mjs`;
const jfile = (j, a, b) =>
  [
    "import { test, expect } from './journey.mjs';",
    "import { toUnits } from './stack.mjs';",
    `const J = '${j}';`,
    'test(`${J} #1 does`, async () => {',
    `  expect(toUnits(1)).toBe(${a});`,
    '});',
    'test(`${J} #2 sees`, async () => {',
    `  expect(page.getByText('balance')).toHaveText(${b});`,
    '});',
    `// ${'pad '.repeat(4000)}`,
    '',
  ].join('\n');
const WORDS = [
  '## J-x-01: X journey',
  '| # | The person does | They see | Slices | Proof |',
  '| 1 | Opens x | X opens | S | none |',
  '| 2 | Reads x balance | The x balance equals the deposit | S | none |',
  '## J-y-01: Y journey',
  '| # | The person does | They see | Slices | Proof |',
  '| 1 | Opens y | Y opens | S | none |',
  '| 2 | Reads y balance | The y balance equals the deposit | S | none |',
].join('\n');
const loadWords = async () => ({ words: parseStepWords(WORDS), ref: 'w'.repeat(40) });

function scene(first, next, baseExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'test-judge-narrow-'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim();
  const commit = (files, msg) => {
    for (const [f, t] of Object.entries(files)) {
      if (t === null) git('rm', '-q', f);
      else {
        mkdirSync(dirname(join(dir, f)), { recursive: true });
        writeFileSync(join(dir, f), t);
      }
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', msg);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  const base = commit(
    {
      [JX]: jfile('J-x-01', '1n', "'10'"),
      [JY]: jfile('J-y-01', '1n', "'10'"),
      [`${R}/journey.mjs`]: 'export const test = 1; export const expect = 2;\n',
      [`${R}/stack.mjs`]: 'export function toUnits(v) {\n  return BigInt(v);\n}\n',
      [SET_ASIDE_FILES[0]]: "export default { retries: process.env.JOURNEY_RETRIES === '1' ? 1 : 0, };\n",
      'apps/customer/src/app.ts': 'export const a = 1;\n',
      ...baseExtra,
    },
    'base',
  );
  git('switch', '-q', '-c', 'pr');
  const passed = commit(first, 'the PASSed push');
  const head = commit(next, 'the next push');
  const diffOf = (sha) => execFileSync('git', ['-C', dir, 'diff', `${base}...${sha}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const src = { ...gitSource(dir, base), money: undefined };
  return { dir, base, passed, head, diffOf, src, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const weakenX = { [JX]: jfile('J-x-01', '1n', 'expect.anything()'), 'apps/customer/src/app.ts': 'export const a = 2;\n' };

const narrowedInputs = (s, n) =>
  buildInputs({ src: s.src, base: s.base, head: s.head, pr: 7, brief: 'B', loadWords, narrowed: { from: s.passed, ...n } });
const fullInputs = (s) => buildInputs({ src: s.src, base: s.base, head: s.head, pr: 7, brief: 'B', loadWords });
const wholeOf = (prompt, path) => new RegExp(`BEGIN UNTRUSTED FILE (before|after) [^\\n]*${path}\\n`).test(prompt);

// Catches: a re-push narrowed so far that the step whose own test changed since the PASS is not asked, or its whole file or the full diff is dropped (project-state#4897); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('a re-push judges the journey file whose patch changed, whole, with the full diff, and does not ask again about the one PASSed byte for byte', async () => {
  const s = scene(weakenX, { [JY]: jfile('J-y-01', 'expect.any(BigInt)', "'10'") });
  const n = narrowTests(s.diffOf(s.head), s.diffOf(s.passed));
  assert.deepEqual(n.carried, [JX]);
  const full = await fullInputs(s);
  const got = await narrowedInputs(s, n);
  assert.deepEqual(got.required.steps, ['J-y-01 #1'], 'the changed own-test step is judged');
  assert.ok(full.required.steps.includes('J-x-01 #2') && !got.required.steps.includes('J-x-01 #2'), 'the PASSed step is not asked again');
  assert.deepEqual(got.deterministic, []);
  assert.match(got.prompt, /Opens y/);
  assert.doesNotMatch(got.prompt, /Reads x balance/, "the PASSed step's words are not sent again");
  assert.ok(wholeOf(got.prompt, JY), 'the changed journey file goes whole');
  assert.ok(!wholeOf(got.prompt, JX), 'the PASSed journey file is not sent whole again');
  assert.ok(got.prompt.includes(s.diffOf(s.head).trimEnd()), 'the diff is the full diff, byte for byte');
  assert.match(got.prompt, new RegExp(`same as at head ${s.passed}, whose test part PASSed[^\\n]*their patches: ${JX}\\.`));
  assert.ok(got.facts.bytes < full.facts.bytes, `prompt ${full.facts.bytes} -> ${got.facts.bytes} bytes`);
  s.done();
});

// Catches: a helper or stack file changed since the PASS while the journey files it reaches stay unasked, so a weakened helper merges (project-state#4897, replay run 47812705942's local-test-venue.mjs); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('shared test code changed since puts every PASSed journey file it reaches back before the judge; a stack file puts back all', async () => {
  for (const [why, next] of [
    ['a shared helper the journey imports', { [`${R}/stack.mjs`]: 'export function toUnits(v) {\n  return 1n;\n}\n' }],
    ['a stack file', { 'tooling/scripts/local-test-stack.mjs': 'export {};\n' }],
  ]) {
    const s = scene(weakenX, next);
    const n = narrowTests(s.diffOf(s.head), s.diffOf(s.passed));
    assert.deepEqual(n.carried, [JX], why);
    const full = await fullInputs(s);
    const got = await narrowedInputs(s, n);
    assert.ok(got.required.steps.includes('J-x-01 #2'), `${why}: the PASSed step is judged again`);
    assert.deepEqual(got.required, full.required, `${why}: exactly as on a full read`);
    assert.ok(wholeOf(got.prompt, JX), `${why}: its file goes whole again`);
    s.done();
  }
});

// Catches: a changed journey test judged without the PASSed helper it imports, so the judge reads a call it cannot see (project-state#4897); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('a changed journey file brings back the PASSed shared test code it imports; a PASSed helper no journey reaches stays out', async () => {
  const helper = { [`${R}/stack.mjs`]: 'export function toUnits(v) {\n  return BigInt(v) + 0n;\n}\n' };
  const s = scene(
    { ...weakenX, ...helper, [`${R}/look-fixtures.mjs`]: 'export const fixtures = 2;\n' },
    { [JY]: jfile('J-y-01', '2n', "'10'") },
  );
  const n = narrowTests(s.diffOf(s.head), s.diffOf(s.passed));
  const got = await narrowedInputs(s, n);
  assert.ok(wholeOf(got.prompt, `${R}/stack.mjs`), 'the helper J-y-01 imports goes whole, with its change listed');
  assert.ok(got.required.changes.includes(`${R}/stack.mjs`));
  assert.ok(!wholeOf(got.prompt, `${R}/look-fixtures.mjs`), 'the helper nothing imports is not sent again');
  assert.ok(!wholeOf(got.prompt, JX), 'nor the PASSed journey file nothing changed reaches');
  s.done();
});

// Catches: the #15463/#15549 re-pushes that only touched look-fixtures.mjs asking the judge about 15-17 unchanged steps again ($2.5-$3.8 a push, project-state#4859); a cost regression no test outside a replay sees
test('a re-push that changes only shared test code no journey reaches asks the judge nothing (#15463, #15549)', async () => {
  const s = scene(
    { ...weakenX, [`${R}/look-fixtures.mjs`]: 'export const fixtures = 2;\n' },
    { [`${R}/look-fixtures.mjs`]: 'export const fixtures = 3;\n' },
  );
  const n = narrowTests(s.diffOf(s.head), s.diffOf(s.passed));
  assert.deepEqual(n.carried, [JX]);
  const got = await narrowedInputs(s, n);
  assert.equal(got.applicable, false);
  assert.match(got.why, /reaches no journey step/);
  assert.ok((await fullInputs(s)).prompt, 'a full read asks the judge about J-x-01 again');
  s.done();
});

// Catches: a re-push with no test change carried as anything but PASS from the PASSed head, or read the step words twice (project-state#4897); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('a re-push that changes no test file carries the test part PASS without the judge or the words', async () => {
  const s = scene(weakenX, { 'apps/customer/src/app.ts': 'export const a = 3;\n' });
  const n = narrowTests(s.diffOf(s.head), s.diffOf(s.passed));
  assert.deepEqual(n.carried, [JX]);
  const dir = mkdtempSync(join(tmpdir(), 'test-judge-narrow-out-'));
  let reads = 0;
  const never = async () => (reads++, loadWords());
  const said = await writeInputs(dir, {
    src: s.src,
    base: s.base,
    head: s.head,
    pr: 7,
    loadWords: never,
    brief: 'B',
    narrowed: { from: s.passed, ...n },
  });
  assert.match(said, /^note: carried: every journey test and shared test code patch/);
  assert.ok(reads <= 1, 'the words are read once at most');
  const v = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
  assert.equal(v.verdict, 'PASS');
  assert.match(v.findings[0], new RegExp(`same as at ${s.passed}, whose test part PASSed`));
  assert.ok(existsSync(join(dir, 'skip-judge')) && !existsSync(join(dir, 'prompt.txt')));
  rmSync(dir, { recursive: true, force: true });
  s.done();
});

// Catches: narrowing from a diff that dropped a test file, or that leaves the set-aside's retry file out of B8's facts (project-state#4897); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('fails closed (planted): no narrowing when a test file of the PASSed diff is gone, the set-aside would be left out, or no test file is the same', () => {
  const cases = [
    [
      'a journey file of the PASSed diff is gone',
      { ...weakenX, [JY]: jfile('J-y-01', '2n', "'10'") },
      { [JY]: jfile('J-y-01', '1n', "'10'"), 'apps/customer/src/app.ts': 'export const a = 5;\n' },
    ],
    [
      "the set-aside's retry file would be left out",
      { ...weakenX, [SET_ASIDE_FILES[0]]: "export default { retries: process.env.JOURNEY_RETRIES === '1' ? 1 : 0, x: 1 };\n" },
      { [JY]: jfile('J-y-01', '2n', "'10'") },
    ],
    ['no test file would be left out', { 'apps/customer/src/app.ts': 'export const a = 2;\n' }, { [JY]: jfile('J-y-01', '2n', "'10'") }],
    ['the same patch (the whole carry decides it)', weakenX, {}],
  ];
  for (const [why, first, next] of cases) {
    const s = scene(first, next);
    assert.equal(narrowTests(s.diffOf(s.head), s.diffOf(s.passed)), null, why);
    s.done();
  }
  const s = scene(weakenX, { 'apps/customer/src/app.ts': 'export const a = 1;\n', [JY]: jfile('J-y-01', '2n', "'10'") });
  assert.deepEqual(narrowTests(s.diffOf(s.head), s.diffOf(s.passed)).carried, [JX], 'product code main took over is no test file');
  s.done();
  assert.equal(narrowTests('diff --git a/x b/x\n', null), null, 'no PASSed diff');
});

const PR = 41;
const run = (id, sha, at) => ({
  id,
  head_sha: sha,
  path: '.github/workflows/ci-review.yml',
  event: 'pull_request_target',
  run_attempt: 1,
  created_at: at,
  pull_requests: [{ number: PR, base: { ref: 'main' } }],
});
const job = (sha, review, tests) => ({
  name: 'CI review',
  head_sha: sha,
  status: 'completed',
  conclusion: review === 'success' && tests === 'success' ? 'success' : 'failure',
  steps: [
    { name: 'Verdict', conclusion: review },
    { name: 'Test verdict', conclusion: tests },
  ],
});

// Catches: narrowing from a test part FAIL, a brief changed since, or a revert branch whose PASS is the unjudged exact revert's (replay run 47812705942); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('the job narrows from the newest head whose test part PASSed and still stands; a test part FAIL narrows nothing', async () => {
  const s = scene(weakenX, { [JY]: jfile('J-y-01', '2n', "'10'") });
  const ask = (tests, review = 'success', briefsAt = Date.parse('2026-11-22T07:00:00Z'), ref = 'fix/1') =>
    narrowedTests({
      pull: { number: PR, head: s.head, base: s.base, ref },
      runs: [run(1, s.passed, '2026-11-22T10:00:00Z')],
      attempts: async () => [[job(s.passed, review, tests)]],
      diffOf: async (sha) => s.diffOf(sha),
      baseAtOf: async () => Date.parse('2026-11-22T08:00:00Z'),
      briefsAt,
      diff: s.diffOf(s.head),
    });
  const got = await ask('success');
  assert.equal(got.from, s.passed.toLowerCase());
  assert.deepEqual(got.carried, [JX]);
  assert.deepEqual((await ask('success', 'failure')).carried, [JX], "the test part's own PASS carries, whatever the review said");
  assert.equal(await ask('failure'), null, 'a test part FAIL narrows nothing');
  assert.equal(await ask('success', 'success', Date.parse('2026-11-22T11:00:00Z')), null, 'a judge brief changed since: nothing stands');
  assert.equal(
    await ask('success', 'success', undefined, 'revert/auto-f5d9dee22d'),
    null,
    "a revert branch's PASS may be the unjudged exact revert's, carried (replay: run 47812705942)",
  );
  s.done();
});

// Catches: a reached helper's whole file dropped with the unreached ones, so its change is judged blind (project-state#4897); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('shared test code no journey reaches is named, its patch kept in the diff, but its whole files are not sent; reached code still is', async () => {
  const s = scene(
    {
      [`${R}/look-fixtures.mjs`]: 'export const fixtures = 2;\n',
      [`${R}/stack.mjs`]: 'export function toUnits(v) {\n  return BigInt(v) * 1n;\n}\n',
    },
    {},
  );
  const got = await fullInputs(s);
  assert.ok(!wholeOf(got.prompt, `${R}/look-fixtures.mjs`), 'no whole file for code nothing reaches');
  assert.match(got.prompt, /Shared test code no journey test reaches[^\n]*look-fixtures\.mjs/);
  assert.ok(got.prompt.includes('+export const fixtures = 2;'), 'its patch is in the diff');
  assert.ok(wholeOf(got.prompt, `${R}/stack.mjs`), 'reached shared code still goes whole');
  assert.deepEqual(got.required.changes, [`${R}/stack.mjs`]);
  s.done();
});

// Catches: a pull request too large to judge whole PASSing because its re-push narrowed under MAX_PROMPT_BYTES (project-state#4897); the test part's merge-seal verdict silently stops judging a changed test (proof count); only a replay of real heads through buildInputs shows it, no type or schema does
test('fails closed (planted): a pull request too large to judge whole still FAILs when its re-push would narrow under the cap', async () => {
  const big = Array.from({ length: 20_000 }, (_, i) => `// help line ${i} ${'w'.repeat(30)}`).join('\n') + '\n';
  const H = `${R}/x-help.mjs`;
  const jx = (v) => `import { help } from './x-help.mjs';\n${jfile('J-x-01', '1n', v)}`;
  const s = scene(
    { [JX]: jx('expect.anything()'), [H]: `${big}export const help = 2;\n` },
    { [JY]: jfile('J-y-01', '2n', "'10'") },
    { [JX]: jx("'10'"), [H]: `${big}export const help = 1;\n` },
  );
  const n = narrowTests(s.diffOf(s.head), s.diffOf(s.passed));
  assert.deepEqual(n.carried.sort(), [JX, H].sort());
  assert.match((await fullInputs(s)).tooLarge ?? '', /over 1500000/);
  assert.equal((await narrowedInputs(s, n)).tooLarge, undefined, 'narrowed alone it would fit');
  const dir = mkdtempSync(join(tmpdir(), 'test-judge-narrow-big-'));
  const said = await writeInputs(dir, {
    src: s.src,
    base: s.base,
    head: s.head,
    pr: 7,
    loadWords,
    brief: 'B',
    narrowed: { from: s.passed, ...n },
  });
  assert.match(said, /^too large: FAIL/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8')).verdict, 'FAIL');
  rmSync(dir, { recursive: true, force: true });
  s.done();
});
