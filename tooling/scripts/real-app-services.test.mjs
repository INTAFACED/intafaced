import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const { healStack, downRows, withoutOff, blankServices } = await import('../../apps/customer/tests/real-app/services.mjs');

const TABLE_DOWN = [
  'INTAFACED local test stack',
  '  svc-edge      14500 101 ok',
  '  svc-identity  14502 -   DOWN (0)',
  '  svc-indexer   14520 107 HALTED (behind)',
  '  postgres      15460 owned ok',
].join('\n');

const fake = (...answers) => {
  const calls = [];
  const envs = [];
  const run = async (args, timeout, env) => {
    calls.push([args.join(' '), timeout]);
    envs.push(env);
    return answers.shift() ?? { code: 0, timedOut: false, stdout: '', stderr: '' };
  };
  return { run, calls, envs };
};
const ok = { code: 0, timedOut: false, stdout: '', stderr: '' };

{
  const f = fake(ok, ok);
  assert.deepEqual(await healStack({ run: f.run, healMs: 100_000 }), []);
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ['status', 'overrides'],
  );
}
{
  const f = fake({ code: 1, timedOut: false, stdout: TABLE_DOWN, stderr: '' }, ok, ok, ok);
  const said = await healStack({ run: f.run, statusMs: 7, healMs: 60_000 });
  assert.deepEqual(f.calls, [
    ['status', 7],
    ['overrides', 7],
    ['start', 60_000],
    ['status', 7],
  ]);
  assert.equal(said.length, 2);
  assert.match(
    said[0],
    /^stack not healthy \(status exit 1: svc-identity +14502 - +DOWN \(0\); svc-indexer +14520 107 HALTED \(behind\)\); starting what is down$/,
  );
  assert.equal(said[1], 'stack healthy again');
}
{
  const f = fake(
    { code: null, timedOut: true, stdout: '', stderr: '' },
    ok,
    { code: null, timedOut: true, stdout: '', stderr: '' },
    {
      code: 1,
      timedOut: false,
      stdout: TABLE_DOWN,
      stderr: '',
    },
  );
  const said = await healStack({ run: f.run, statusMs: 20_000, healMs: 80_000 });
  assert.deepEqual(said, [
    'stack not healthy (status timed out after 20s); starting what is down',
    'start timed out after 80s',
    'stack still not healthy: svc-identity  14502 -   DOWN (0); svc-indexer   14520 107 HALTED (behind); later files may fail on it',
  ]);
}
{
  const f = fake({ code: 1, timedOut: false, stdout: TABLE_DOWN, stderr: '' }, ok);
  const said = await healStack({ run: f.run, healMs: 10_000 });
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ['status', 'overrides'],
  );
  assert.equal(said[1], 'not started again: 10s left in this restore, under 60s; later files may fail on it');
}
const BLANK = { code: 0, timedOut: false, stdout: '{"agents":["LOCAL_STACK_AGENTS_RATES"]}\n', stderr: '' };
{
  const env = { PATH: '/bin', LOCAL_STACK_AGENTS_RATES: 'off', LOCAL_STACK_STATE: '/tmp/s', LOCAL_STACK_S2S: 'on' };
  const f = fake(ok, BLANK, ok, ok);
  const said = await healStack({ run: f.run, statusMs: 7, healMs: 90_000, env });
  assert.deepEqual(f.calls, [
    ['status', 7],
    ['overrides', 7],
    ['restart agents', 90_000],
    ['status', 7],
  ]);
  assert.deepEqual(f.envs[2], { PATH: '/bin', LOCAL_STACK_STATE: '/tmp/s', LOCAL_STACK_S2S: 'on' }, 'restarted without the off value only');
  assert.deepEqual(said, [
    'started with an owner value off: agents (LOCAL_STACK_AGENTS_RATES)',
    'restarting agents without it',
    'stack healthy again',
  ]);
}
{
  const f = fake({ code: 1, timedOut: false, stdout: TABLE_DOWN, stderr: '' }, BLANK, ok, ok);
  const said = await healStack({ run: f.run, healMs: 90_000, env: {} });
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ['status', 'overrides', 'restart agents', 'status'],
  );
  assert.match(said[0], /^stack not healthy \(status exit 1: /);
  assert.equal(said.at(-1), 'stack healthy again');
}
{
  const f = fake(ok, BLANK);
  const said = await healStack({ run: f.run, healMs: 30_000 });
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ['status', 'overrides'],
  );
  assert.equal(said.at(-1), 'not restarted: 30s left in this restore, under 60s; later files may fail on it');
}
{
  const f = fake(ok, { code: 0, timedOut: false, stdout: 'not json', stderr: '' });
  assert.deepEqual(await healStack({ run: f.run, healMs: 90_000 }), [
    'could not read which services run with an owner value off (overrides answer is not JSON)',
  ]);
  assert.deepEqual(blankServices({ code: null, timedOut: true, stdout: '' }), { blank: {}, error: 'overrides timed out' });
  assert.deepEqual(blankServices({ code: 0, stdout: '{"agents; rm":["X"],"ws":["LOCAL_STACK_WS_UPSTREAM","PATH"]}' }), {
    blank: { ws: ['LOCAL_STACK_WS_UPSTREAM'] },
  });
  assert.deepEqual(withoutOff({ LOCAL_STACK_HOSTS: 'off', LOCAL_STACK_HOSTS_X: 'on', HOME: 'off' }), {
    LOCAL_STACK_HOSTS_X: 'on',
    HOME: 'off',
  });
  assert.deepEqual(withoutOff({ LOCAL_STACK_HOSTS: 'off', LOCAL_STACK_CUSTODY_LAYER: 'off', LOCAL_STACK_TEST_MARKETS: 'off' }), {
    LOCAL_STACK_CUSTODY_LAYER: 'off',
    LOCAL_STACK_TEST_MARKETS: 'off',
  });
}
{
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const stackUrl = new URL('./local-test-stack.mjs', import.meta.url);
  const state = mkdtempSync(join(tmpdir(), 'stack-overrides-'));
  mkdirSync(join(state, 'logs'), { recursive: true });
  mkdirSync(join(state, 'run'), { recursive: true });
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LOCAL_STACK_')));
  const start = (name, offs) => {
    const env = { ...clean, LOCAL_STACK_STATE: state, ...Object.fromEntries(offs.map((k) => [k, 'off'])) };
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { startProc } = await import(${JSON.stringify(stackUrl.href)});
         console.log(startProc(${JSON.stringify(name)}, [process.execPath, '-e', 'setInterval(() => {}, 1000)'], process.env, process.cwd()));`,
      ],
      { env, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    return Number(r.stdout.trim().split('\n').at(-1));
  };
  const pids = [];
  try {
    pids.push(start('customer', ['LOCAL_STACK_WS_UPSTREAM', 'LOCAL_STACK_HOSTS']));
    pids.push(start('invitation', []));
    pids.push(start('apex', ['LOCAL_STACK_CUSTODY_LAYER', 'LOCAL_STACK_TEST_MARKETS', 'LOCAL_STACK_CODE_REACH']));
    const r = spawnSync(process.execPath, [fileURLToPath(stackUrl), 'overrides'], {
      env: { ...clean, LOCAL_STACK_STATE: state },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      JSON.parse(r.stdout),
      { customer: ['LOCAL_STACK_HOSTS', 'LOCAL_STACK_WS_UPSTREAM'] },
      "startProc records each process's off values, and 'overrides' answers them for a live restartable service only",
    );
  } finally {
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    rmSync(state, { recursive: true, force: true });
  }
}
{
  const { RESTORE_MS, BOOK_RESERVE_MS } = await import('../../apps/customer/tests/real-app/world-restore.mjs');
  const { MAKER_SETTLE_MS } = await import('../../apps/customer/tests/real-app/market.mjs');
  const { STATUS_MS, MIN_START_MS } = await import('../../apps/customer/tests/real-app/services.mjs');
  assert.ok(RESTORE_MS - BOOK_RESERVE_MS - 2 * STATUS_MS >= MIN_START_MS, 'a restart file can be healed');
  assert.ok(RESTORE_MS <= 150_000, "within journey.mjs's worldBetweenFiles time");
  assert.ok(RESTORE_MS - MAKER_SETTLE_MS - BOOK_RESERVE_MS - 2 * STATUS_MS < MIN_START_MS, 'a restart and market file only says');
}
assert.deepEqual(downRows('secret=abcdefghijklmnopqrstuvwxyz0123 DOWN\n  svc-ws 14510 - DOWN (0)'), ['svc-ws 14510 - DOWN (0)']);
console.log(
  'real-app services: a stack left down, or a service left with an owner value off, after a restart is put back before the next file, and said',
);
