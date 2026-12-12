import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { DEFAULT_STEPS, STEPS, main } from './local-tester-seed.mjs';

function watch(codes = {}) {
  const calls = [];
  const spawn = (bin, args, opts) => {
    calls.push({ script: path.basename(args[0]), args: args.slice(1), env: opts.env });
    return { status: codes[`${path.basename(args[0])} ${args[1]}`] ?? 0 };
  };
  const lines = [];
  return { calls, lines, spawn, log: (line) => lines.push(line) };
}

for (const appEnv of ['staging', 'prod', 'production', 'Dev', '', undefined]) {
  test(`APP_ENV ${JSON.stringify(appEnv)} refuses with exit 2 and runs no step`, () => {
    const w = watch();
    const env = appEnv === undefined ? {} : { APP_ENV: appEnv };
    assert.equal(main([], env, w), 2);
    assert.deepEqual(w.calls, []);
    const shown = appEnv === undefined || appEnv === '' ? 'not set' : `"${appEnv}"`;
    assert.deepEqual(w.lines, [
      `refusing [seed.app_env_not_local]: APP_ENV is ${shown}; the tester seed runs only when it is exactly "dev" or "test", and seeded nothing.`,
    ]);
  });
}

test('a dev build runs every step in order, each with only its own flag, and passes --state to the content seed', () => {
  const w = watch();
  assert.equal(main([...DEFAULT_STEPS, '--state', '/tmp/stack'], { APP_ENV: 'test' }, w), 0);
  assert.deepEqual(
    w.calls.map((call) => [call.script, ...call.args]),
    [
      ['local-tester-founders.mjs', 'enrol', '--state', '/tmp/stack'],
      ['local-test-gates.mjs', 'verify'],
      ['local-test-gates.mjs', 'terms'],
      ['local-test-seed.mjs', 'apply', '--state', '/tmp/stack'],
      ['local-test-seed.mjs', 'home', '--state', '/tmp/stack'],
      ['local-test-seed.mjs', 'status', '--state', '/tmp/stack'],
    ],
  );
  for (const call of w.calls) {
    assert.equal(call.env.LOCAL_TEST, '1');
    assert.equal(call.env.INTAFACED_LOCAL_FOUNDER, undefined);
  }
  assert.equal(w.calls[0].script, 'local-tester-founders.mjs');
  assert.deepEqual(w.calls[0].args, ['enrol', '--state', '/tmp/stack']);
  assert.equal(STEPS['local-tester-founders.mjs enrol'].flag, 'LOCAL_TEST');
  assert.equal(w.calls[1].env.LOCAL_STACK_STATE, '/tmp/stack');
  assert.equal(w.calls[2].env.LOCAL_STACK_STATE, '/tmp/stack');
  assert.equal(w.calls[0].env.LOCAL_STACK_STATE, undefined);
  assert.equal(w.lines.at(-1), 'seed: done (6 steps)');
  assert.deepEqual(Object.keys(STEPS), [...DEFAULT_STEPS]);
});
