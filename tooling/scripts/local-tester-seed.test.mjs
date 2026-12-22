import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { main } from './local-tester-seed.mjs';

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
