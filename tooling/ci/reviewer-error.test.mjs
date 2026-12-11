import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';
import { join } from 'node:path';
import { explain, answerOf, classify, otherKey, resetOf, RETRY_ACTION, SIGN_IN_ACTION } from './reviewer-error.mjs';

test("a stream's last result line is the one read", () => {
  const s = [
    JSON.stringify({ type: 'system', subtype: 'init' }),
    JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key' }),
  ].join('\n');
  assert.equal(answerOf(s).result, 'Invalid API key');
  assert.match(explain(s, 1), /is_error=true; result: Invalid API key$/);
});

test('a key-shaped string is masked in an error text', () => {
  const a = JSON.stringify({ is_error: true, api_error_status: 401, result: 'Invalid bearer sk-ant-oat01-AbC_123-x' });
  const line = explain(a, 1);
  assert.ok(!line.includes('AbC_123'));
  assert.match(line, /result: Invalid bearer sk-ant-\*\*\*$/);
});

test('the command prints one ::error:: line from the file, and a missing file is no answer', () => {
  const d = removedAtExit(mkdtempSync(join(tmpdir(), 'rev-err-')));
  const f = join(d, 'answer.json');
  writeFileSync(f, JSON.stringify({ is_error: true, result: 'overloaded' }));
  const script = new URL('./reviewer-error.mjs', import.meta.url).pathname;
  assert.equal(
    execFileSync('node', [script, f, '1'], { encoding: 'utf8' }),
    `::warning::judge down (a limit or an overload): the reviewer CLI exited 1; is_error=true; result: overloaded. One action: ${RETRY_ACTION}\n`,
  );
  writeFileSync(f, JSON.stringify({ type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: 'x' }));
  assert.equal(
    execFileSync('node', [script, f, '1'], { encoding: 'utf8' }),
    '::error::the reviewer CLI exited 1; subtype="error_max_structured_output_retries"; is_error=true; result: 1 characters, not printed\n',
  );
  assert.equal(
    execFileSync('node', [script, join(d, 'none.json'), '1'], { encoding: 'utf8' }),
    '::error::the reviewer CLI exited 1 and wrote no answer\n',
    'no answer and no stderr is not an outage the CLI named: red, as before the judge-down rule',
  );
});

test("text that doesn't read as an error is not printed, because it could repeat the prompt's private step words", () => {
  const a = JSON.stringify({
    type: 'result',
    subtype: 'error_max_structured_output_retries',
    is_error: true,
    result: 'Step 3 says the learner sees their own lines',
  });
  const line = explain(a, 1);
  assert.ok(!line.includes('learner'));
  assert.match(line, /result: 44 characters, not printed$/);
  const long = JSON.stringify({ is_error: true, result: `rate ${'z'.repeat(400)}` });
  assert.match(explain(long, 1), /not printed$/);
});

const NOW = new Date('2026-11-10T11:00:00Z');
const WEEKLY = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error_status: 429,
  result: "You've hit your weekly limit · resets Nov 14, 10am (UTC)",
};
const EXPIRED = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error_status: 401,
  result:
    'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}',
};
const kindOf = (o, code = 1, err = '') => classify(typeof o === 'string' ? o : JSON.stringify(o), code, NOW, err);

test('down: the weekly limit waits for its reset, named in Bali time', () => {
  const c = kindOf(WEEKLY);
  assert.equal(c.kind, 'down');
  assert.equal(c.signIn, false);
  assert.equal(c.action, 'wait for the reset at Nov 14, 18:00 Bali time (Nov 14, 10am UTC)');
  assert.equal(resetOf('resets 3pm (UTC)', NOW), 'Nov 10, 23:00 Bali time (3pm UTC)');
  assert.equal(
    resetOf('resets 3pm (UTC)', new Date('2026-11-25T15:28:44Z')),
    'Nov 26, 23:00 Bali time (3pm UTC)',
    'a time with no date already past today is tomorrow (project-state#4075)',
  );
  assert.equal(resetOf('resets 11am (UTC)', NOW), 'Nov 11, 19:00 Bali time (11am UTC)', 'the same minute as NOW is past: tomorrow');
  assert.equal(resetOf('resets soon', NOW), 'soon', 'words it cannot read as a UTC time are kept as said');
  assert.equal(resetOf('limit reached', NOW), null);
});

test('down: a refused, expired or used-up key needs a sign-in or a new key', () => {
  for (const [a, err] of [
    [EXPIRED, ''],
    [{ type: 'result', is_error: true, api_error_status: 403, result: 'API Error: 403 forbidden' }, ''],
    [{ type: 'result', is_error: true, api_error_status: 400, result: 'Credit balance is too low' }, ''],
    [{ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' }, 'Invalid API key · Please run /login\n'],
    ['', 'Error: OAuth token has expired. Please run /login\n'],
  ]) {
    const c = kindOf(a, 1, err);
    assert.equal(c.kind, 'down', a.result);
    assert.equal(c.action, SIGN_IN_ACTION, a.result);
    assert.equal(c.signIn, true, a.result);
  }
  const s = [JSON.stringify({ type: 'system', subtype: 'init' }), JSON.stringify(EXPIRED)].join('\n');
  assert.equal(classify(s, 1, NOW).signIn, true);
});

test('down: an overload, a rate limit, a network error, a timeout or no answer is retried on the next push', () => {
  for (const [a, code, err = ''] of [
    [
      {
        type: 'result',
        is_error: true,
        api_error_status: 529,
        result: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}',
      },
      1,
    ],
    [{ type: 'result', is_error: true, api_error_status: 429, result: 'Rate limited' }, 1],
    [{ type: 'result', is_error: true, result: 'API Error: Request timed out.' }, 1],
    [{ type: 'result', is_error: true, result: 'API Error: Connection error.' }, 1],
    ['', 1, 'Error: connect ECONNREFUSED 10.0.0.1:443'],
    ['', 143, 'API Error: Request timed out.'],
    ['', 1, 'API Error: 429 rate limit exceeded'],
    ['Error: getaddrinfo ENOTFOUND api.example.com', 1],
  ]) {
    const c = kindOf(a, code, err);
    assert.equal(c.kind, 'down', JSON.stringify(a));
    assert.equal(c.action, RETRY_ACTION, JSON.stringify(a));
    assert.equal(c.signIn, false);
  }
});

test("error: a malformed answer, a bad flag, a too-large prompt, or the model's own words stay red", () => {
  for (const a of [
    { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: 'Step 3 says the token expired' },
    { type: 'result', subtype: 'success', is_error: false, result: 'The login screen times out; PASS' },
    { type: 'result', is_error: true, api_error_status: 400, result: 'prompt is too long' },
    { type: 'result', is_error: true, api_error_status: 413, result: 'request too large' },
    'error: unknown option --x',
    '{"type":"result","is_error":true,"result":"' + 'z'.repeat(400) + ' expired"}',
    {
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: "You've hit your weekly limit · resets Nov 14, 10am (UTC)",
    },
    { type: 'result', is_error: true, result: 'Invalid API key · Please run /login' },
    { type: 'result', is_error: true, result: 'Credit balance is too low' },
    { type: 'result', is_error: true, result: 'Rate limited, too many requests' },
  ])
    assert.equal(kindOf(a).kind, 'error', JSON.stringify(a).slice(0, 80));
});

test("error: no answer is red unless stderr names an outage, so a CLI crash on the change's own input never hides as down", () => {
  for (const [code, err] of [
    [1, ''],
    [143, ''],
    [137, ''],
    [124, ''],
    [1, 'TypeError: Cannot read properties of undefined (reading "map")\n    at parse (cli.js:1:2)'],
    [1, 'SyntaxError: Unexpected token in JSON at position 4'],
  ])
    assert.equal(kindOf('', code, err).kind, 'error', `${code} ${err}`);
});

test('stderr: only its first error-shaped line is printed, keys masked; other stderr is never printed', () => {
  const key = 'sk-ant-oat01-' + 'Q'.repeat(40);
  const line = explain('', 1, `starting up\nError: Invalid API key ${key}\nmore`);
  assert.equal(line, 'the reviewer CLI exited 1 and wrote no answer; stderr: Error: Invalid API key sk-ant-***');
  assert.equal(explain('', 1, 'Step 3 of J-bank-13 says hello\n'), 'the reviewer CLI exited 1 and wrote no answer');
});

test('--kind prints the kind alone, and --outputs writes kind, action, line and sign_in for the next steps', () => {
  const d = removedAtExit(mkdtempSync(join(tmpdir(), 'rev-kind-')));
  const f = join(d, 'answer.json');
  const out = join(d, 'out');
  const script = new URL('./reviewer-error.mjs', import.meta.url).pathname;
  writeFileSync(f, JSON.stringify(EXPIRED));
  assert.equal(execFileSync('node', [script, f, '1', '--kind'], { encoding: 'utf8' }), 'down\n');
  writeFileSync(out, '');
  execFileSync('node', [script, f, '1', '--outputs'], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out } });
  const got = Object.fromEntries(
    readFileSync(out, 'utf8')
      .trim()
      .split('\n')
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  assert.equal(got.kind, 'down');
  assert.equal(got.action, SIGN_IN_ACTION);
  assert.equal(got.sign_in, 'true');
  assert.match(got.line, /^the reviewer CLI exited 1; subtype="success"; is_error=true; api_error_status=401; result: /);
  writeFileSync(f, JSON.stringify({ type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: 'x' }));
  assert.equal(execFileSync('node', [script, f, '1', '--kind'], { encoding: 'utf8' }), 'error\n');
  writeFileSync(f, '');
  assert.equal(execFileSync('node', [script, f, '1', '--kind'], { encoding: 'utf8' }), 'error\n');
  writeFileSync(`${f}.stderr`, 'Error: getaddrinfo ENOTFOUND api.example.com\n');
  assert.equal(execFileSync('node', [script, f, '1', '--kind'], { encoding: 'utf8' }), 'down\n');
});

test("a well-formed answer that isn't an error stays the review's own: stderr naming a 429 never makes it judge down", () => {
  const fail = { type: 'result', subtype: 'success', is_error: false, result: 'VERDICT: FAIL\n1. a real finding' };
  assert.equal(kindOf(fail, 1, 'Error: 429 rate_limit_error: retrying\n').kind, 'error');
  assert.equal(kindOf({ ...fail, is_error: true, result: 'x' }, 1, 'Error: 429 rate_limit_error\n').kind, 'down');
});

const WF_TEXT = readFileSync(new URL('../../.github/workflows/ci-review.yml', import.meta.url), 'utf8');
const stepRun = (name) => {
  const at = WF_TEXT.indexOf(`      - name: ${name}\n`);
  const from = WF_TEXT.indexOf('        run: |\n', at) + '        run: |\n'.length;
  const end = WF_TEXT.indexOf('\n\n', from);
  return WF_TEXT.slice(from, end)
    .split('\n')
    .map((l) => l.replace(/^ {10}/, ''))
    .join('\n');
};
const CLI = /node_modules\/\.bin\/([\w-]+)"/.exec(WF_TEXT)[1];
const LIMIT = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  api_error_status: 429,
  result: "API Error: 429 You've hit your weekly limit · resets Nov 13, 10am (UTC)",
};
const ANSWER = { type: 'result', subtype: 'success', is_error: false, structured_output: { verdict: 'PASS', findings: [] } };
const CHANGE = { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: 'x' };

function runStep(name, { keys, plan, edit = (s) => s, setup = () => {} }) {
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'rev-key-')));
  const temp = join(root, 'temp');
  const bin = join(temp, 'reviewer', 'node_modules', '.bin');
  execFileSync('mkdir', ['-p', bin, join(temp, 'review')]);
  const log = join(root, 'calls.log');
  writeFileSync(
    join(bin, CLI),
    `#!/usr/bin/env bash\ncat > /dev/null\necho "$CLAUDE_CODE_OAUTH_TOKEN spares-in-env:\${CLAUDE_CODE_OAUTH_TOKEN_2:+2}\${CLAUDE_CODE_OAUTH_TOKEN_3:+3}\${CLAUDE_CODE_OAUTH_TOKEN_4:+4}\${CLAUDE_CODE_OAUTH_TOKEN_5:+5}\${CLAUDE_CODE_OAUTH_TOKEN_6:+6}" >> ${JSON.stringify(log)}\n` +
      `case "$CLAUDE_CODE_OAUTH_TOKEN" in\n${Object.entries(plan)
        .map(([k, a]) => `  ${k}) echo '${JSON.stringify(a).replace(/'/g, "'\\''")}'; exit ${a.is_error ? 1 : 0};;`)
        .join('\n')}\nesac\nexit 9\n`,
    { mode: 0o755 },
  );
  writeFileSync(join(temp, 'review', 'schema.json'), '{}');
  writeFileSync(join(temp, 'review', 'prompt.txt'), 'p');
  setup(join(temp, 'review'));
  const out = join(root, 'out');
  writeFileSync(out, '');
  const script = edit(stepRun(name));
  let code = 0;
  let stdout = '';
  try {
    stdout = execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        RUNNER_TEMP: temp,
        GITHUB_WORKSPACE: new URL('../..', import.meta.url).pathname.replace(/\/$/, ''),
        GITHUB_OUTPUT: out,
        GH_TOKEN: 'x',
        HEAD_SHA: 'abc',
        READER_MODEL: 'm',
        READER_EFFORT: 'e',
        ...keys,
      },
    });
  } catch (e) {
    code = e.status;
    stdout = String(e.stdout);
  }
  const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  return { code, stdout, calls: read(log).trim().split('\n').filter(Boolean), outputs: read(out) };
}
const reviewEdit = (s) => s.replaceAll('node "$GITHUB_WORKSPACE/tooling/ci/ci-review.mjs" read "$dir"', 'echo READ-ANSWER');

// The credit keys (project-state#4724): a stand-in api-review.mjs in place of the real caller, logging the key it got and
// any other key it could see, answering on c-ok, refused on c-spent as a spent org is, cut short on c-turns.
const FAKE_API = (log) =>
  `const e = process.env, k = e.ANTHROPIC_API_KEY, fs = await import('node:fs');
fs.readFileSync(0);
const out = process.argv.includes('stream-json') ? 'stream' : 'json';
fs.appendFileSync(${JSON.stringify(log)}, 'api ' + k + ' ' + out + ' others:' + Object.keys(e).filter((n) => /^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY_)/.test(n)).join(',') + '\\n');
const r = k === 'c-ok' ? { type: 'result', subtype: 'success', is_error: false, structured_output: { verdict: 'PASS', findings: [] }, modelUsage: { m: { inputTokens: 7 } } }
  : { type: 'result', subtype: k === 'c-turns' ? 'error_max_turns' : 'error_during_execution', is_error: true, num_turns: 1, result: k === 'c-turns' ? 'Reached the maximum number of turns (40)' : 'API Error: 400 Your credit balance is too low', modelUsage: {} };
console.log(JSON.stringify(r));
process.exit(r.is_error ? 1 : 0);
`;
const creditStep = (keys, setup) => {
  let fakeApi = '';
  return runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2', ...keys },
    plan: { k1: LIMIT, k2: ANSWER },
    setup: (dir) => {
      fakeApi = join(dir, '..', 'fake-api.mjs');
      writeFileSync(fakeApi, FAKE_API(join(dir, '..', '..', 'calls.log')));
      setup?.(dir);
    },
    edit: (s) => reviewEdit(s).replace('"$GITHUB_WORKSPACE/.github/workflows/ci-review/api-review.mjs"', '"$RUNNER_TEMP/fake-api.mjs"'),
  });
};

// Catches: the credit key asked after the subscription keys (the credit then expires unspent), a subscription token in the
// credit caller's environment, or a credit answer recorded as a spare key's; YAML lint and the rotation cases still pass.
test('the Review step: a credit key answers first, through the API caller, and no subscription key is asked (project-state#4724)', () => {
  const r = creditStep({ ANTHROPIC_API_KEY_1: 'c-ok' });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.calls, ['api c-ok json others:'], 'the caller sees ANTHROPIC_API_KEY alone');
  assert.match(r.stdout, /answered by ANTHROPIC_API_KEY_1 \(credit\)\n[\s\S]*READ-ANSWER/);
  assert.match(r.outputs, /^called=true$/m);
  assert.doesNotMatch(r.outputs, /^key=/m, 'no subscription key answered, so the key record is left alone');
  assert.ok(!/c-ok|k1|k2/.test(r.stdout), 'no key in the log');
});

// Catches: a spent org's refusal ending the review instead of reaching the subscription keys, so a spent month is judge down
// again (#4662); the rotation cases set no credit key.
test('the Review step: spent credit keys are passed over in order, then the subscription keys answer as before', () => {
  const r = creditStep({ ANTHROPIC_API_KEY_1: 'c-spent', ANTHROPIC_API_KEY_3: 'c-spent2' });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.calls, ['api c-spent json others:', 'api c-spent2 json others:', 'k1 spares-in-env:', 'k2 spares-in-env:']);
  assert.match(
    r.stdout,
    /::warning::ANTHROPIC_API_KEY_1 \(credit\) gave no answer \(exit 1\): API Error: 400 Your credit balance is too low/,
  );
  assert.match(r.outputs, /^key=second$/m);
});

// Catches: a review cut short repeated on every credit key (six times ten minutes past the job's limit), or a split part asked
// on credit again after its key failure; nothing else runs the parts path with a credit key.
test('the Review step: a credit call cut short skips the other credit keys; a split review asks each part on credit once', () => {
  const r = creditStep({ ANTHROPIC_API_KEY_1: 'c-turns', ANTHROPIC_API_KEY_2: 'c-ok' });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.calls, ['api c-turns json others:', 'k1 spares-in-env:', 'k2 spares-in-env:']);
  const parts = creditStep({ ANTHROPIC_API_KEY_2: 'c-ok' }, (dir) => {
    execFileSync('mkdir', ['-p', join(dir, 'parts', '1')]);
    writeFileSync(join(dir, 'parts', '1', 'schema.json'), '{}');
    writeFileSync(join(dir, 'parts', '1', 'prompt.txt'), 'p');
  });
  assert.equal(parts.code, 0, parts.stdout);
  assert.deepEqual(parts.calls, ['api c-ok json others:', 'api c-ok json others:']);
  assert.doesNotMatch(parts.outputs, /^key=/m);
});

// Catches: the stream input sent to the credit caller as plain text, so its answer.jsonl is not the stream the read step reads;
// only this case runs the step with input.jsonl and a credit key.
test("the Review step: the look gate's stream input goes to the credit key as a stream, its answer where the read step reads it", () => {
  const r = creditStep({ ANTHROPIC_API_KEY_1: 'c-ok' }, (dir) => writeFileSync(join(dir, 'input.jsonl'), '{"type":"user"}\n'));
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.calls, ['api c-ok stream others:']);
});

test('the Review step: a usage refusal on the first key is asked again on the second, and the record says so', () => {
  const r = runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2' },
    plan: { k1: LIMIT, k2: ANSWER },
    edit: reviewEdit,
  });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.calls, ['k1 spares-in-env:', 'k2 spares-in-env:'], 'key 1, then key 2; no call ever holds the second key beside it');
  assert.match(r.stdout, /READ-ANSWER/);
  assert.match(r.stdout, /reviewer key: second/);
  assert.match(r.outputs, /^key=second$/m);
  assert.match(r.outputs, /^first_line=.*weekly limit/m);
  assert.doesNotMatch(r.outputs, /^kind=down/m, "the first key's refusal leaves no judge-down output once the second answered");
  assert.ok(!/k1|k2/.test(r.stdout), 'no key in the log');
});

test('the Review step: a refusal about the change is never retried on the second key', () => {
  const r = runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2' },
    plan: { k1: CHANGE, k2: ANSWER },
    edit: reviewEdit,
  });
  assert.equal(r.code, 1, 'red, as before');
  assert.deepEqual(r.calls, ['k1 spares-in-env:']);
  assert.doesNotMatch(r.stdout, /READ-ANSWER/);
});

test('the Review step: with no second key, a usage refusal is the judge down as before, after one call', () => {
  const r = runStep('Review', { keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1' }, plan: { k1: LIMIT }, edit: reviewEdit });
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls, ['k1 spares-in-env:']);
  assert.match(r.outputs, /^kind=down$/m);
  assert.doesNotMatch(r.outputs, /^key=/m);
  const both = runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2' },
    plan: { k1: LIMIT, k2: LIMIT },
    edit: reviewEdit,
  });
  assert.equal(both.code, 0);
  assert.deepEqual(both.calls, ['k1 spares-in-env:', 'k2 spares-in-env:']);
  assert.match(both.outputs, /^kind=down$/m);
  const ok = runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2' },
    plan: { k1: ANSWER },
    edit: reviewEdit,
  });
  assert.equal(ok.code, 0);
  assert.deepEqual(ok.calls, ['k1 spares-in-env:']);
  assert.match(ok.outputs, /^key=first$/m);
});

const THREE = { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2', CLAUDE_CODE_OAUTH_TOKEN_3: 'k3' };
const streamed = (dir) => writeFileSync(join(dir, 'input.jsonl'), '{}\n');
const inParts = (dir) => {
  execFileSync('mkdir', ['-p', join(dir, 'parts', '2')]);
  writeFileSync(join(dir, 'parts', '2', 'prompt.txt'), 'p');
  writeFileSync(join(dir, 'parts', '2', 'schema.json'), '{}');
};

test('the Review step: with the first and second keys used up, the call is answered on the third, on every call shape', () => {
  for (const [shape, setup] of [
    ['one call', undefined],
    ['streamed', streamed],
  ]) {
    const r = runStep('Review', { keys: THREE, plan: { k1: LIMIT, k2: LIMIT, k3: ANSWER }, edit: reviewEdit, setup });
    assert.equal(r.code, 0, `${shape}: ${r.stdout}`);
    assert.deepEqual(r.calls, ['k1 spares-in-env:', 'k2 spares-in-env:', 'k3 spares-in-env:'], `${shape}: in order, one key per call`);
    assert.match(r.stdout, /READ-ANSWER/);
    assert.match(r.stdout, /asked again on CLAUDE_CODE_OAUTH_TOKEN_2/);
    assert.match(r.stdout, /the second reviewer key failed, so this call is asked again on CLAUDE_CODE_OAUTH_TOKEN_3/);
    assert.match(r.outputs, /^key=third$/m);
    assert.equal((r.outputs.match(/^first_line=/gm) ?? []).length, 1, "the first key's error is the one recorded");
    assert.match(r.outputs, /^first_line=.*weekly limit/m);
    assert.doesNotMatch(r.outputs, /^kind=down/m);
    assert.ok(!/k1|k2|k3/.test(r.stdout), 'no key in the log');
  }
  const parts = runStep('Review', { keys: THREE, plan: { k1: LIMIT, k2: LIMIT, k3: ANSWER }, edit: reviewEdit, setup: inParts });
  assert.equal(parts.code, 0, parts.stdout);
  assert.deepEqual(parts.calls, ['k1 spares-in-env:', 'k1 spares-in-env:', 'k2 spares-in-env:', 'k3 spares-in-env:', 'k3 spares-in-env:']);
  assert.match(parts.outputs, /^key=third$/m);
  assert.doesNotMatch(parts.outputs, /^kind=down/m);
  const all = runStep('Review', { keys: THREE, plan: { k1: LIMIT, k2: LIMIT, k3: LIMIT }, edit: reviewEdit });
  assert.equal(all.code, 0);
  assert.deepEqual(all.calls, ['k1 spares-in-env:', 'k2 spares-in-env:', 'k3 spares-in-env:']);
  assert.match(all.outputs, /^kind=down$/m);
  const change = runStep('Review', { keys: THREE, plan: { k1: LIMIT, k2: CHANGE, k3: ANSWER }, edit: reviewEdit });
  assert.equal(change.code, 1);
  assert.deepEqual(change.calls, ['k1 spares-in-env:', 'k2 spares-in-env:']);
  const noSecond = runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_3: 'k3' },
    plan: { k1: LIMIT, k3: ANSWER },
    edit: reviewEdit,
  });
  assert.equal(noSecond.code, 0, noSecond.stdout);
  assert.deepEqual(noSecond.calls, ['k1 spares-in-env:', 'k3 spares-in-env:']);
  assert.match(noSecond.outputs, /^key=third$/m);
});

test('the Review step: with CLAUDE_CODE_OAUTH_TOKEN_3 unset or empty, nothing changes from the two keys', () => {
  for (const unset of [{}, { CLAUDE_CODE_OAUTH_TOKEN_3: '' }]) {
    const two = { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2', ...unset };
    for (const setup of [undefined, streamed, inParts]) {
      const r = runStep('Review', { keys: two, plan: { k1: LIMIT, k2: ANSWER, k3: ANSWER }, edit: reviewEdit, setup });
      assert.equal(r.code, 0, r.stdout);
      assert.ok(
        r.calls.every((c) => !c.startsWith('k3')),
        'no call on a third key',
      );
      assert.match(r.outputs, /^key=second$/m);
      assert.doesNotMatch(r.stdout, /CLAUDE_CODE_OAUTH_TOKEN_3/);
      const down = runStep('Review', { keys: two, plan: { k1: LIMIT, k2: LIMIT, k3: ANSWER }, edit: reviewEdit, setup });
      assert.equal(down.code, 0);
      assert.ok(down.calls.every((c) => !c.startsWith('k3')));
      assert.match(down.outputs, /^kind=down$/m);
    }
    const one = runStep('Review', { keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', ...unset }, plan: { k1: LIMIT }, edit: reviewEdit });
    assert.deepEqual(one.calls, ['k1 spares-in-env:']);
    assert.match(one.outputs, /^kind=down$/m);
    assert.doesNotMatch(one.outputs, /^key=/m, 'no spare key: no key output, so the Reviewer key step never runs');
  }
});

const readEdit = (s) =>
  s
    .replace(
      'node "$GITHUB_WORKSPACE/tooling/ci/step-read.mjs" prepare "$dir"',
      'mkdir -p "$dir/second" && for x in "$dir" "$dir/second"; do echo p > "$x/prompt.txt"; echo "{}" > "$x/schema.json"; done',
    )
    .replace('gh api ', 'echo 0 || gh api ')
    .replace('WAIT_MINUTES=50 node "$GITHUB_WORKSPACE/tooling/ci/step-pictures.mjs" wait', ': wait')
    .replace('node "$GITHUB_WORKSPACE/tooling/ci/step-pictures.mjs" attach', ': attach')
    .replace('node "$GITHUB_WORKSPACE/tooling/ci/step-read.mjs" read "$dir"', 'echo READ-ANSWER');

test('the proof read: both calls go to the second key on a usage refusal; a refusal about the change is not retried', () => {
  const r = runStep('Read the steps (proof v2)', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2' },
    plan: { k1: LIMIT, k2: ANSWER },
    edit: readEdit,
  });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.calls.sort(), ['k1 spares-in-env:', 'k1 spares-in-env:', 'k2 spares-in-env:', 'k2 spares-in-env:']);
  assert.match(r.stdout, /READ-ANSWER/);
  assert.match(r.stdout, /reviewer key: second/);
  const change = runStep('Read the steps (proof v2)', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2' },
    plan: { k1: CHANGE, k2: ANSWER },
    edit: readEdit,
  });
  assert.deepEqual(change.calls, ['k1 spares-in-env:', 'k1 spares-in-env:']);
  assert.match(change.stdout, /no proof read of this head: a reader call failed/);
  const none = runStep('Read the steps (proof v2)', { keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1' }, plan: { k1: LIMIT }, edit: readEdit });
  assert.deepEqual(none.calls, ['k1 spares-in-env:', 'k1 spares-in-env:']);
  assert.match(none.stdout, /no proof read of this head: a reader call failed/);
});

test('the proof read: with the first and second keys used up, both calls are answered on the third; unset, nothing changes', () => {
  const r = runStep('Read the steps (proof v2)', { keys: THREE, plan: { k1: LIMIT, k2: LIMIT, k3: ANSWER }, edit: readEdit });
  assert.equal(r.code, 0, r.stdout);
  const each = ['k1 spares-in-env:', 'k2 spares-in-env:', 'k3 spares-in-env:'];
  assert.deepEqual(r.calls.sort(), [...each, ...each].sort());
  assert.match(r.stdout, /READ-ANSWER/);
  assert.match(r.stdout, /reviewer key: third/);
  assert.ok(!/k1|k2|k3/.test(r.stdout), 'no key in the log');
  const change = runStep('Read the steps (proof v2)', { keys: THREE, plan: { k1: LIMIT, k2: CHANGE, k3: ANSWER }, edit: readEdit });
  assert.ok(change.calls.every((c) => !c.startsWith('k3')));
  assert.match(change.stdout, /no proof read of this head: a reader call failed/);
  for (const unset of [{}, { CLAUDE_CODE_OAUTH_TOKEN_3: '' }]) {
    const two = { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_2: 'k2', ...unset };
    const ok = runStep('Read the steps (proof v2)', { keys: two, plan: { k1: LIMIT, k2: ANSWER, k3: ANSWER }, edit: readEdit });
    assert.deepEqual(ok.calls.sort(), ['k1 spares-in-env:', 'k1 spares-in-env:', 'k2 spares-in-env:', 'k2 spares-in-env:']);
    assert.match(ok.stdout, /reviewer key: second/);
    const down = runStep('Read the steps (proof v2)', { keys: two, plan: { k1: LIMIT, k2: LIMIT, k3: ANSWER }, edit: readEdit });
    assert.deepEqual(down.calls.sort(), ['k1 spares-in-env:', 'k1 spares-in-env:', 'k2 spares-in-env:', 'k2 spares-in-env:']);
    assert.match(down.stdout, /no proof read of this head: a reader call failed/);
  }
});

test("--key says `other` only for the key's own refusals", () => {
  const now = new Date('2026-11-11T16:00:00Z');
  assert.equal(otherKey(classify(JSON.stringify(LIMIT), 1, now)), true);
  assert.equal(otherKey(classify(JSON.stringify({ is_error: true, api_error_status: 401, result: 'Invalid bearer token' }), 1, now)), true);
  assert.equal(otherKey(classify(JSON.stringify({ is_error: true, api_error_status: 529, result: 'Overloaded' }), 1, now)), false);
  assert.equal(otherKey(classify(JSON.stringify(CHANGE), 1, now)), false);
  assert.equal(otherKey(classify(JSON.stringify({ is_error: true, result: "You've hit your weekly limit" }), 1, now)), false);
  assert.equal(otherKey(classify('', 1, now)), false);
});

const FIVE = { ...THREE, CLAUDE_CODE_OAUTH_TOKEN_4: 'k4', CLAUDE_CODE_OAUTH_TOKEN_5: 'k5' };
test('the Review step: with four keys used up, the call is answered on the fifth; all five used up is the judge down', () => {
  const r = runStep('Review', { keys: FIVE, plan: { k1: LIMIT, k2: LIMIT, k3: LIMIT, k4: LIMIT, k5: ANSWER }, edit: reviewEdit });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(
    r.calls,
    ['k1', 'k2', 'k3', 'k4', 'k5'].map((k) => `${k} spares-in-env:`),
  );
  assert.match(r.stdout, /asked again on CLAUDE_CODE_OAUTH_TOKEN_5/);
  assert.match(r.outputs, /^key=fifth$/m);
  assert.ok(!/k[1-5]/.test(r.stdout), 'no key in the log');
  const all = runStep('Review', { keys: FIVE, plan: { k1: LIMIT, k2: LIMIT, k3: LIMIT, k4: LIMIT, k5: LIMIT }, edit: reviewEdit });
  assert.equal(all.code, 0);
  assert.equal(all.calls.length, 5);
  assert.match(all.outputs, /^kind=down$/m);
  const gap = runStep('Review', {
    keys: { CLAUDE_CODE_OAUTH_TOKEN: 'k1', CLAUDE_CODE_OAUTH_TOKEN_5: 'k5' },
    plan: { k1: LIMIT, k5: ANSWER },
    edit: reviewEdit,
  });
  assert.equal(gap.code, 0, gap.stdout);
  assert.deepEqual(gap.calls, ['k1 spares-in-env:', 'k5 spares-in-env:']);
});

test('the proof read: with four keys used up, both calls are answered on the fifth', () => {
  const r = runStep('Read the steps (proof v2)', {
    keys: FIVE,
    plan: { k1: LIMIT, k2: LIMIT, k3: LIMIT, k4: LIMIT, k5: ANSWER },
    edit: readEdit,
  });
  assert.equal(r.code, 0, r.stdout);
  assert.ok(r.calls.filter((c) => c.startsWith('k5')).length >= 1, r.calls.join(','));
  assert.ok(
    r.calls.every((c) => c.endsWith('spares-in-env:')),
    'one key per call',
  );
  assert.match(r.stdout, /reviewer key: fifth/);
  assert.ok(!/k[1-5]/.test(r.stdout), 'no key in the log');
});

// Denon's key, the sixth (Nino, 10 Dec 2026, project-state#4665): asked after the fifth.
// Catches: a key list edit that drops or misnames _6, so a week with the five builder accounts spent blocks every
// review again (10 Dec 2026); YAML lint, types and the five-key cases all still pass on such an edit.
test('the Review step: with five keys used up, the call is answered on the sixth (Denon)', () => {
  const SIX = { ...FIVE, CLAUDE_CODE_OAUTH_TOKEN_6: 'k6' };
  const r = runStep('Review', { keys: SIX, plan: { k1: LIMIT, k2: LIMIT, k3: LIMIT, k4: LIMIT, k5: LIMIT, k6: ANSWER }, edit: reviewEdit });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(
    r.calls,
    ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'].map((k) => `${k} spares-in-env:`),
  );
  assert.match(r.stdout, /asked again on CLAUDE_CODE_OAUTH_TOKEN_6/);
  assert.match(r.outputs, /^key=sixth$/m);
});
