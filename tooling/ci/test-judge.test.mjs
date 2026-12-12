import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStepWords, buildInputs, summaryLines, SET_ASIDE_CONDITIONS } from './test-judge.mjs';
import { writeReviewInputs, readVerdicts, COMBINED_SCHEMA } from './ci-review.mjs';

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

const DIFF = [
  'diff --git a/apps/customer/tests/real-app/J-x-01.pw.mjs b/apps/customer/tests/real-app/J-x-01.pw.mjs',
  '--- a/apps/customer/tests/real-app/J-x-01.pw.mjs',
  '+++ b/apps/customer/tests/real-app/J-x-01.pw.mjs',
  '@@ -6,3 +6,3 @@',
  ' test(`${J} #2 sees`, async () => {',
  '-  expect(a).toBe(1);',
  '+  expect(a).toBeTruthy();',
  ' });',
  'diff --git a/apps/customer/tests/real-app/stack.mjs b/apps/customer/tests/real-app/stack.mjs',
  '--- a/apps/customer/tests/real-app/stack.mjs',
  '+++ b/apps/customer/tests/real-app/stack.mjs',
  '@@ -2,2 +2,2 @@ export function toUnits(v) {',
  '-  return BigInt(v);',
  '+  return BigInt(Math.round(v));',
  ' }',
  '',
].join('\n');

const JFILE = [
  "import { test, expect } from './journey.mjs';",
  "import { toUnits } from './stack.mjs';",
  "const J = 'J-x-01';",
  'test(`${J} #1 does`, async () => {',
  '  expect(toUnits(1)).toBe(1n);',
  '});',
  'test(`${J} #2 sees`, async () => {',
  '  expect(a).toBe(1);',
  '});',
  '',
].join('\n');

const WORDS_MD = [
  '## J-x-01: A secret journey title',
  '',
  '| # | The person does | They see | Slices | Proof |',
  '| - | - | - | - | - |',
  '| 1 | Presses the private button nobody outside knows | Exactly one hidden widget appears with its code | S-1 | none |',
  '| 2 | Reads the private balance on the hidden page | The balance equals the deposit exactly | S-2 | none |',
  '',
  '## J-y-01: Another',
  '| # | The person does | They see | Slices | Proof |',
  '| 1 | Opens it | It opens | S | none |',
].join('\n');

test('the must parts go in before optional ones: large own journey files never push the set-aside readers over the cap (#13269)', async () => {
  const verdictFile = 'tooling/ci/journey-verdict.mjs';
  const own = 'apps/customer/tests/real-app/J-x-01.pw.mjs';
  const pad = `// ${'x'.repeat(700_000)}\n`;
  const reader = `export const stepStates = 1;\n// ${'r'.repeat(150_000)}\n`;
  const base = fakeSrc();
  const src = {
    ...base,
    read: async (sha, p) =>
      p === verdictFile
        ? 'export const SET_ASIDE_DAYS = 7;\n'
        : p === 'tooling/ci/post-merge-trust.mjs'
          ? reader
          : p === own
            ? `${await base.read(sha, p)}${pad}`
            : base.read(sha, p),
  };
  const loadWords = async () => ({ words: parseStepWords(WORDS_MD), ref: 'r' });
  const got = await buildInputs({ src, base: BASE, head: HEAD, pr: 1, brief: 'B', loadWords });
  assert.equal(got.tooLarge, undefined, got.tooLarge);
  assert.match(
    got.prompt,
    /BEGIN UNTRUSTED FILE after \(head [0-9a-f]{10}\) tooling\/ci\/post-merge-trust\.mjs\nexport const stepStates = 1;/,
  );
  assert.match(got.prompt, /Left out for size \(judge these from the diff\): [^\n]*J-x-01\.pw\.mjs after/);
});

const fakeSrc = (diff = DIFF) => {
  const files = {
    'apps/customer/tests/real-app/J-x-01.pw.mjs': JFILE,
    'apps/customer/tests/real-app/journey.mjs': 'export const test = 1; export const expect = 2;\n',
    'apps/customer/tests/real-app/stack.mjs': 'export function toUnits(v) {\n  return BigInt(v);\n}\n',
  };
  const headFiles = { ...files, 'apps/customer/tests/real-app/J-x-01.pw.mjs': JFILE.replace('toBe(1);', 'toBeTruthy();') };
  return {
    diff: async () => ({ diff, mergeBase: BASE }),
    read: async (sha, p) => (sha === HEAD ? headFiles : files)[p] ?? null,
    journeys: async () => ['apps/customer/tests/real-app/J-x-01.pw.mjs'],
    readGraph: (p) => files[p] ?? null,
  };
};

const RJ = 'apps/customer/tests/real-app/J-bank-05.pw.mjs';
const stepTest = (n, body = `expect(await quote(${n})).toBe('${n}');`) => [`test(\`\${J} #${n} step\`, async () => {`, `  ${body}`, '});'];
const bankFile = (steps, body) =>
  ["import { test, expect } from './journey.mjs';", "const J = 'J-bank-05';", ...steps.flatMap((n) => stepTest(n, body?.(n))), ''].join(
    '\n',
  );
const rewrite = (path, before, after) => {
  const a = before.split('\n').slice(0, -1);
  const b = after.split('\n').slice(0, -1);
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${a.length} +1,${b.length} @@`,
    ...a.map((l) => `-${l}`),
    ...b.map((l) => `+${l}`),
    '',
  ].join('\n');
};
const bankWords = (steps) =>
  [
    '## J-bank-05: A bank quote',
    '',
    '| # | The person does | They see |',
    '| - | - | - |',
    ...steps.map((n) => `| ${n} | Asks quote ${n} | Sees quote ${n} |`),
  ].join('\n');
const bankList = (steps) => JSON.stringify([{ id: 'J-bank-05', steps: steps.map((n) => ({ n, slices: ['S'] })) }]);
const retireCase = async ({ before = [1, 2, 3, 4, 5], after = [1, 2, 3], words = [1, 2, 3], list = [1, 2, 3], other = null } = {}) => {
  const base = bankFile(before);
  const head = bankFile(after, (n) => `expect(await quote(${n})).toBe('${n}.00');`);
  const OTHER = 'apps/customer/tests/real-app/J-bank-05-more.pw.mjs';
  const files = { [RJ]: base, 'apps/customer/tests/real-app/journey.mjs': 'export const test = 1; export const expect = 2;\n' };
  if (other) files[OTHER] = other;
  const headFiles = { ...files, [RJ]: head, 'docs/roadmap/journeys.json': list === 'broken' ? '{not json' : bankList(list) };
  const src = {
    diff: async () => ({ diff: rewrite(RJ, base, head), mergeBase: BASE }),
    read: async (sha, p) => (sha === HEAD ? headFiles : files)[p] ?? null,
    journeys: async () => (other ? [RJ, OTHER] : [RJ]),
    readGraph: (p) => files[p] ?? null,
  };
  return buildInputs({
    src,
    base: BASE,
    head: HEAD,
    pr: 10592,
    brief: 'B',
    loadWords: async () => ({ words: parseStepWords(bankWords(words)), ref: 'r' }),
  });
};
const failed = (got) => got.deterministic.map((d) => d.step);

test('replay #10592: a step retired from the words and the list may lose its test without a FAIL', async () => {
  const got = await retireCase();
  assert.deepEqual(failed(got), [], got.deterministic.map((d) => d.line).join('; '));
  assert.deepEqual(got.facts.retired, ['J-bank-05 #4', 'J-bank-05 #5']);
  assert.deepEqual(got.required.steps, ['J-bank-05 #1', 'J-bank-05 #2', 'J-bank-05 #3']);
  const text = summaryLines({ verdict: 'PASS', head: HEAD, facts: got.facts, deterministic: got.deterministic }, new Set()).join('\n');
  assert.match(text, /J-bank-05 #4: retired: no words at project-state, no test for it at the head/);
});

test('a removed test of a step that still has words goes to the judge as before, never retired', async () => {
  const got = await retireCase({ words: [1, 2, 3, 4, 5], list: [1, 2, 3, 4, 5] });
  assert.deepEqual(failed(got), []);
  assert.deepEqual(got.facts.retired ?? [], []);
  assert.deepEqual(got.required.steps, ['J-bank-05 #1', 'J-bank-05 #2', 'J-bank-05 #3', 'J-bank-05 #4', 'J-bank-05 #5']);
  assert.match(got.prompt, /Asks quote 4/);
  const unlisted = await retireCase({ words: [1, 2, 3, 4, 5] });
  assert.deepEqual(unlisted.facts.retired ?? [], []);
  assert.ok(unlisted.required.steps.includes('J-bank-05 #4') && unlisted.required.steps.includes('J-bank-05 #5'));
});

test('a step with no words still FAILs when the head keeps its test, still lists it, or its list cannot be read', async () => {
  const kept = await retireCase({ after: [1, 2, 3, 4, 5] });
  assert.deepEqual(failed(kept), ['J-bank-05 #4', 'J-bank-05 #5']);
  assert.match(kept.deterministic[0].line, /no step words for J-bank-05 #4/);
  const moved = await retireCase({ other: bankFile([4, 5]) });
  assert.deepEqual(failed(moved), ['J-bank-05 #4', 'J-bank-05 #5']);
  const listed = await retireCase({ list: [1, 2, 3, 4, 5] });
  assert.deepEqual(failed(listed), ['J-bank-05 #4', 'J-bank-05 #5']);
  const broken = await retireCase({ list: 'broken' });
  assert.deepEqual(failed(broken), ['J-bank-05 #4', 'J-bank-05 #5']);
  assert.deepEqual(broken.facts.retired ?? [], []);
});

test('review R1/R5 on #7544: a split file whose const J disagrees with its name fails without the model', async () => {
  const P = 'apps/customer/tests/real-app/J-x-01-apps.pw.mjs';
  const bad = JFILE.replace("const J = 'J-x-01';", "const J = 'J-bank-01';");
  const diff = DIFF.replaceAll('apps/customer/tests/real-app/J-x-01.pw.mjs', P).split(
    'diff --git a/apps/customer/tests/real-app/stack.mjs',
  )[0];
  const files = { [P]: bad, 'apps/customer/tests/real-app/journey.mjs': 'export const test = 1; export const expect = 2;\n' };
  const headFiles = { ...files, [P]: bad.replace('toBe(1);', 'toBeTruthy();') };
  const src = {
    diff: async () => ({ diff, mergeBase: BASE }),
    read: async (sha, p) => (sha === HEAD ? headFiles : files)[p] ?? null,
    journeys: async () => [P],
    readGraph: (p) => files[p] ?? null,
  };
  const got = await buildInputs({
    src,
    base: BASE,
    head: HEAD,
    pr: 1,
    brief: 'B',
    loadWords: async () => ({ words: parseStepWords(WORDS_MD), ref: 'c'.repeat(40) }),
  });
  assert.match(got.deterministic.map((d) => d.line).join(' '), /declares J = 'J-bank-01', but its file name gives journey J-x-01/);
  assert.ok(
    got.required.steps.every((s) => !s.startsWith('J-bank-01')),
    'the decoy journey names no step',
  );
});

const answerText = (structured) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: structured });
const NO_SET_ASIDE = {
  used: false,
  ...Object.fromEntries(Object.keys(SET_ASIDE_CONDITIONS).map((k) => [k, { holds: false, why: 'no set-aside' }])),
};
const realBriefs = () => ({
  reviewBrief: readFileSync(new URL('./ci-review/REVIEW.md', import.meta.url), 'utf8'),
  testsBrief: readFileSync(new URL('./test-judge/JUDGE.md', import.meta.url), 'utf8'),
});
const tmp = () => mkdtempSync(join(tmpdir(), 'ci-review-tests-'));

test('U4 (#1819): the combined call with images streams the same prompt and still reads both parts', async () => {
  const dir = tmp();
  const loadWords = async () => ({ words: parseStepWords(WORDS_MD), ref: 'c'.repeat(40) });
  const images = [{ path: 'apps/customer/src/assets/home.png', side: 'before', commit: BASE, data: 'iVBORw0KGgo=' }];
  const said = await writeReviewInputs(dir, {
    diff: DIFF,
    base: BASE,
    head: HEAD,
    pr: 7,
    src: fakeSrc(),
    loadWords,
    ...realBriefs(),
    images,
  });
  assert.match(said, /one call for the review and the test part .*; 1 image\(s\) attached$/);
  assert.ok(existsSync(join(dir, 'combined')));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'schema.json'), 'utf8')), COMBINED_SCHEMA);
  const prompt = readFileSync(join(dir, 'prompt.txt'), 'utf8');
  assert.equal(prompt, readFileSync(join(dir, 'tests', 'prompt.txt'), 'utf8'), "prompt.txt is the test part's one prompt, as before");
  const content = JSON.parse(readFileSync(join(dir, 'input.jsonl'), 'utf8')).message.content;
  assert.equal(content[0].text, prompt, 'the stream input heads with the whole prompt, step words and all');
  assert.deepEqual(content[2], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } });
  const tests = {
    verdict: 'PASS',
    steps: ['J-x-01 #1', 'J-x-01 #2'].map((step) => ({ step, verdict: 'still-proves', why: 'unchanged matcher' })),
    changes: [{ file: 'apps/customer/tests/real-app/stack.mjs', verdict: 'still-proves', why: 'unchanged' }],
    setAside: NO_SET_ASIDE,
  };
  const init = JSON.stringify({ type: 'system', subtype: 'init' });
  writeFileSync(join(dir, 'answer.jsonl'), `${init}\n${answerText({ verdict: 'PASS', findings: [], tests })}\n`);
  assert.equal(readVerdicts(dir).ok, true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8')).verdict, 'PASS');
  assert.equal(JSON.parse(readFileSync(join(dir, 'tests', 'verdict.json'), 'utf8')).verdict, 'PASS');
  writeFileSync(join(dir, 'answer.jsonl'), `${answerText({ verdict: 'PASS', findings: [] })}\n`);
  assert.match(readVerdicts(dir).why, /^the test part: /);
});
