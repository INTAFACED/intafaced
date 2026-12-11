// api-review.mjs, the CI review on a credit key (project-state#4724), against a stand-in API that keeps each request.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseArgs, readInput, review } from '../../.github/workflows/ci-review/api-review.mjs';
import { REVIEW_ASK, streamInput } from './ci-review.mjs';

// The model the workflow pins for every review call (read, not named: the brand scan keeps vendor names out of this tree).
const MODEL = /--model (\S+) --effort medium/.exec(
  readFileSync(new URL('../../.github/workflows/ci-review.yml', import.meta.url), 'utf8'),
)[1];

const usage = { input_tokens: 1000, output_tokens: 100 };
const o = (ws, more) => ({
  model: MODEL,
  effort: 'medium',
  addDirs: [ws],
  append: 'reads',
  maxTurns: 40,
  maxBudget: 15,
  schema: {},
  prompt: 'Answer.',
  ...more,
});
const api =
  (turns, seen = []) =>
  async (body) => {
    seen.push(structuredClone(body));
    const calls = turns[seen.length - 1];
    if (!calls) return { status: 200, json: { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{"checked":"all"}' }] } };
    return {
      status: 200,
      json: {
        stop_reason: 'tool_use',
        usage,
        content: [
          { type: 'thinking', thinking: 't', signature: 's' },
          ...calls.map(([name, input], n) => ({ type: 'tool_use', id: 't' + n, name, input })),
        ],
      },
    };
  };

// Catches: the credit caller reading .git, .env, $RUNNER_TEMP or a symlink out (a public log would show it), or its model, effort or caps
// drifting from the CLI calls', so a credit verdict is not the CLI's; no type or lint reads the caller's confinement or a workflow's flags.
test("the CLI call's review, flags and result line; the denies (.git, .env, $RUNNER_TEMP, /proc, outside, a symlink out); the caps", async (c) => {
  const t = mkdtempSync(join(tmpdir(), 'api-review-'));
  c.after(() => rmSync(t, { recursive: true, force: true }));
  const [ws, temp, money] = [join(t, 'ws'), join(t, 'runner'), join(t, 'ws/src/money.mjs')];
  for (const d of [join(ws, 'src'), join(ws, '.git'), temp]) mkdirSync(d, { recursive: true });
  for (const f of [join(ws, '.git/config'), join(ws, '.env.local'), join(temp, 'prompt.txt'), join(t, 'out.txt')])
    writeFileSync(f, 'secret-in\n');
  writeFileSync(money, 'export const fee = 3;\n');
  symlinkSync(join(t, 'out.txt'), join(ws, 'escape.txt'));
  const seen = [];
  const bad = [
    join(ws, '.git/config'),
    join(ws, '.env.local'),
    join(temp, 'prompt.txt'),
    '/proc/self/environ',
    join(t, 'out.txt'),
    join(ws, 'escape.txt'),
    'src/money.mjs',
  ];
  const r = await review(o(ws), 'BRIEF', {
    key: 'k',
    runnerTemp: temp,
    send: api(
      [
        [
          ['Read', { file_path: money }],
          ['Grep', { pattern: 'fee|secret', output_mode: 'content', head_limit: 0 }],
          ['Grep', { pattern: 'fee = 3;$', type: 'js' }],
          ['Glob', { pattern: '**/*' }],
          ['Glob', { pattern: '*.{js' }],
          ['Bash', {}],
        ],
        bad.map((p) => ['Read', { file_path: p }]),
      ],
      seen,
    ),
  });
  assert.deepEqual([r.type, r.subtype, r.is_error, r.num_turns, r.structured_output], ['result', 'success', false, 3, { checked: 'all' }]);
  assert.deepEqual(r.modelUsage[MODEL], {
    inputTokens: 3000,
    outputTokens: 300,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    costUSD: (3000 * 4 + 300 * 20) / 1e6,
  });
  assert.deepEqual(
    [
      seen[0].model,
      seen[0].output_config,
      seen[0].tools.map((x) => x.name),
      seen[0].messages[0].content[0].text,
      seen[0].system.endsWith('reads'),
    ],
    [MODEL, { effort: 'medium', format: { type: 'json_schema', schema: {} } }, ['Read', 'Grep', 'Glob'], 'BRIEF\n\nAnswer.', true],
  );
  const out = (n) => seen[n].messages.at(-1).content.map((c) => (c.is_error ? 'ERR ' : '') + c.content);
  assert.deepEqual(out(1), [
    '     1\texport const fee = 3;\n     2\t',
    money + ':1:export const fee = 3;',
    money,
    money,
    'No files found',
    'ERR no tool named Bash',
  ]);
  for (const c of out(2)) assert.match(c, /^ERR (?!.*secret-in)/s);
  assert.equal(seen[1].messages[1].content[0].type, 'thinking', 'the turn goes back whole');
  assert.equal(seen[2].messages.flatMap((m) => m.content).filter((c) => c.cache_control).length, 1, 'one cache point');
  assert.deepEqual(
    await review(o(ws), 'in', {
      key: 'sk-secret',
      send: async () => ({ status: 400, json: { error: { message: 'Your credit balance is too low' } } }),
    }).then((x) => [x.is_error, x.result]),
    [true, 'API Error: 400 Your credit balance is too low'],
  );
  assert.deepEqual(
    await Promise.all(
      [{ maxTurns: 3 }, { maxBudget: 0.01 }].map((m) =>
        review(o(ws, m), 'in', { key: 'k', send: api(Array(5).fill([['Glob', { pattern: '*' }]])) }).then((x) => x.subtype),
      ),
    ),
    ['error_max_turns', 'error_max_budget_usd'],
  );
  const wf = readFileSync(new URL('../../.github/workflows/ci-review.yml', import.meta.url), 'utf8');
  const step = wf.slice(wf.indexOf('- name: Review\n'), wf.indexOf('- name: Verdict\n'));
  const onKey = step.slice(step.indexOf('api-review.mjs" \\'), step.indexOf('< "$in" > "$out"'));
  const clis = step
    .split('node_modules/.bin/')
    .slice(1)
    .map((c) => c.slice(0, c.indexOf(' || rc=$?')));
  assert.equal(clis.length, 2);
  for (const flag of [
    `--model ${MODEL} --effort medium`,
    '--add-dir "$GITHUB_WORKSPACE"',
    '--append-system-prompt "$reads" --max-turns 40 --max-budget-usd 15',
  ]) {
    assert.ok(onKey.includes(flag) && clis.every((c) => c.includes(flag)), flag);
  }
  assert.equal(onKey.split('--add-dir').length, 2, 'one folder, as the CLI calls');
});

// Catches: the look gate's pictures or the review ask dropped on the credit path, so a Customer-room change is judged blind; the
// CLI path's tests never run the credit caller.
test("the look gate's stream input goes as its blocks, pictures and the ask included, and the answer is one result line", async () => {
  const ws = mkdtempSync(join(tmpdir(), 'api-review-stream-'));
  try {
    const o = parseArgs([
      '--model',
      MODEL,
      '--effort',
      'medium',
      '--add-dir',
      ws,
      '--max-turns',
      '40',
      '--max-budget-usd',
      '15',
      '--json-schema',
      '{}',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
    ]);
    assert.equal(o.stream, true);
    assert.throws(() => parseArgs(['--input-format', 'xml']), /--input-format xml/);
    const input = readInput(streamInput('BRIEF', [{ data: 'aGk=', path: 'a.png', side: 'after', commit: 'f'.repeat(40) }]), true);
    const seen = [];
    const r = await review(o, input, {
      key: 'k',
      send: async (body) => (
        seen.push(body),
        { status: 200, json: { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{"verdict":"PASS"}' }] } }
      ),
    });
    assert.deepEqual(
      seen[0].messages[0].content.map((b) => b.type),
      ['text', 'text', 'image', 'text'],
    );
    assert.deepEqual(
      [seen[0].messages[0].content[0].text, seen[0].messages[0].content[2].source.data, seen[0].messages[0].content.at(-1).text],
      ['BRIEF', 'aGk=', REVIEW_ASK],
    );
    assert.equal(readInput('plain', false), 'plain');
    assert.deepEqual([r.type, r.subtype, r.structured_output], ['result', 'success', { verdict: 'PASS' }]);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});
