import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GuardError,
  MARKET_OFF_CUSTODY_OFF,
  assertLocalTarget,
  fromScaled,
  marketStatus,
  toScaled,
  toScaledFloor,
} from './local-test-market.mjs';

const script = resolve(dirname(fileURLToPath(import.meta.url)), 'local-test-market.mjs');
delete process.env.LOCAL_STACK_STATE;
const run = (home, args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });

const home = mkdtempSync(join(tmpdir(), 'local-test-market-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
const marker = (extra = {}) => JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 14500, matching: 14505 }, ...extra });
try {
  let r = run(home, ['start']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: state directory .* not found/);

  mkdirSync(state, { recursive: true });
  r = run(home, ['stop']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: marker .* not found/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports: {} }));
  assert.throws(() => assertLocalTarget({ home }), /not a local test stack marker/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), marker());
  assert.doesNotThrow(() => assertLocalTarget({ home }));
  for (const url of [
    'https://api.intafaced.com',
    'http://localhost:14500',
    'http://10.0.0.5:14500',
    'http://127.0.0.1:5432',
    'http://127.0.0.1',
    'not a url',
    'https://127.0.0.1:14500',
  ]) {
    assert.throws(() => assertLocalTarget({ home, urls: [url] }), GuardError, url);
  }

  const holdFile = join(state, 'run', 'market-hold.json');
  r = run(home, ['hold', 'BTC/USDT']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /BTC\/USDT held; the test market is not running/);
  assert.ok(Number.isFinite(JSON.parse(readFileSync(holdFile, 'utf8'))['BTC/USDT']));
  r = run(home, ['release', 'BTC/USDT']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(holdFile, 'utf8')), {});
  run(home, ['hold', 'BTC/USDT']);
  r = run(home, ['unshift']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hold released for BTC\/USDT/);
  assert.deepEqual(JSON.parse(readFileSync(holdFile, 'utf8')), {});
  r = run(home, ['hold', 'NOPE/USDT']);
  assert.equal(r.status, 2, r.stderr);

  run(home, ['hold', 'BTC/USDT']);
  assert.ok(Number.isFinite(JSON.parse(readFileSync(holdFile, 'utf8'))['BTC/USDT']));
  const realApp = resolve(dirname(script), '../../apps/customer/tests/real-app');
  const movesTheMarket = join(home, 'J-planted-01.pw.mjs');
  writeFileSync(movesTheMarket, '// World: book, market\n');
  const between = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const w = await import(${JSON.stringify(join(realApp, 'world-restore.mjs'))});
       await w.enterFile(${JSON.stringify(movesTheMarket)});
       await w.enterFile(${JSON.stringify(join(realApp, 'J-cex-spot-05.pw.mjs'))});`,
    ],
    { env: { ...process.env, HOME: home, TEST_PARALLEL_INDEX: 'hold-leak' }, encoding: 'utf8' },
  );
  assert.equal(between.status, 0, between.stderr);
  assert.deepEqual(JSON.parse(readFileSync(holdFile, 'utf8')), {}, 'a hold outlived the journey file that set it');
  assert.doesNotMatch(between.stdout, /market maker not settled/, 'the restore waited for a maker that is not running');
  const stillFile = join(dirname(holdFile), 'market-still.json');
  assert.ok(Number.isFinite(JSON.parse(readFileSync(stillFile, 'utf8')).askedAt), 'a journey file entered on a live market');
  r = run(home, ['live']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not running; it starts live when it does/);
  assert.equal(existsSync(stillFile), false);
  r = run(home, ['still']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not running; it starts still when it does/);
  assert.ok(Number.isFinite(JSON.parse(readFileSync(stillFile, 'utf8')).askedAt));
  r = run(home, ['start', '--edge-url', 'https://api.intafaced.com']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /is not http:\/\/127\.0\.0\.1/);
  r = run(home, ['history', '--edge-url', 'https://api.intafaced.com']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /is not http:\/\/127\.0\.0\.1/);
  for (const bad of [
    ['--bars', '0'],
    ['--bars', '2001'],
    ['--bars', '1.5'],
    ['--step-minutes', '0'],
    ['--step-minutes', '1441'],
    ['--trades-per-bar', '0'],
    ['--trades-per-bar', '7'],
    ['--bars', '1000', '--trades-per-bar', '6'],
    ['--bars', '1000', '--step-minutes', '60'],
    ['--bars', '744', '--step-minutes', '60'],
  ]) {
    r = run(home, ['history', ...bad]);
    assert.equal(r.status, 2, `${bad.join(' ')}: ${r.stderr}`);
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

assert.equal(fromScaled(toScaled('0.00001')), '0.00001');
assert.equal(fromScaled(toScaled('65000')), '65000');
assert.equal(fromScaled(toScaledFloor('1069912.42670961408')), '1069912.42670961');
for (const bad of ['1e3', '-1', '0x10', '1.123456789', '']) assert.throws(() => toScaled(bad), bad);

{
  const offHome = mkdtempSync(join(tmpdir(), 'local-test-market-custody-'));
  const offState = join(offHome, '.intafaced', 'local-test-stack');
  const edgeUrl = 'http://127.0.0.1:9';
  try {
    mkdirSync(join(offState, 'run'), { recursive: true });
    writeFileSync(join(offState, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 9 } }));
    writeFileSync(join(offState, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer: 'off' } }));
    for (const cmd of ['start', 'check', 'history', 'ensure']) {
      const r = spawnSync(process.execPath, [script, cmd, '--edge-url', edgeUrl], {
        env: { ...process.env, HOME: offHome },
        encoding: 'utf8',
        timeout: 30_000,
      });
      assert.equal(r.status, 0, `${cmd}: ${r.stderr}`);
      assert.match(r.stdout, /custody off|LEDGER_CUSTODY_LAYER off/, cmd);
      assert.match(r.stdout, cmd === 'history' ? /no TEST chart history written/ : /TEST market maker not started/, cmd);
    }
    assert.equal(
      JSON.parse(readFileSync(join(offState, 'run', 'processes.json'), 'utf8'))['market-maker'],
      undefined,
      'no maker was started',
    );
    assert.equal(existsSync(join(offState, 'market-accounts.json')), false, 'no maker account was made or funded');
    assert.equal(existsSync(join(offState, 'logs', 'market.log')), false, 'nothing ran to log');
    assert.deepEqual(marketStatus({ home: offHome }), { state: 'off', pid: null, ageMs: null, text: MARKET_OFF_CUSTODY_OFF });
    writeFileSync(join(offState, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer: 'on' } }));
    assert.equal(marketStatus({ home: offHome }).text, 'not started (pnpm local:market)');
  } finally {
    rmSync(offHome, { recursive: true, force: true });
  }
  console.log('local-test-market: with custody off nothing quotes, trades, funds or writes history');
}
