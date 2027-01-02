import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chosenFiles, filesWithWallet, optIn, optedInFiles, WALLETS } from './hl-venue-daily.mjs';
import { COIN_PAYS, enoughFor, leastFor, missingForCoins, shares, tradable } from '../../apps/customer/tests/real-app/hl-daily-needs.mjs';
import { toUnits } from '../../apps/customer/tests/real-app/stack.mjs';
import { hlLiveKey } from '../../apps/customer/tests/real-app/hl-file-run.mjs';
import { installTestWallet } from '../../apps/customer/tests/real-app/test-wallet.mjs';
import { HL_TESTNET_WALLET_NODE } from '../scripts/local-test-venue.mjs';

test('a venue file opts in by calling hyperliquidForThisFile once with its recording written out', () => {
  assert.equal(
    optIn('J-derivatives-01-venue.pw.mjs', "const hl = hyperliquidForThisFile(test, 'J-derivatives-01-venue');"),
    'J-derivatives-01-venue',
  );
  assert.equal(optIn('J-x.pw.mjs', 'hyperliquidForThisFile( test , "J-x" )'), 'J-x');
  assert.equal(optIn('a', 'venueForThisFile(test);'), null);
});

test("a recording named other than its file is refused, naming the file's own name", () => {
  assert.throws(
    () => optIn('J-x-hl-venue.pw.mjs', "hyperliquidForThisFile(test, 'J-y-hl-venue')"),
    /J-x-hl-venue\.pw\.mjs: name its recording after the file, hyperliquidForThisFile\(test, 'J-x-hl-venue'\), not 'J-y-hl-venue'/,
  );
});

test('a call it cannot read fails by the file name, never leaves the file out', () => {
  for (const text of [
    'hyperliquidForThisFile(test, NAME)',
    "hyperliquidForThisFile(test, 'a'); hyperliquidForThisFile(test, 'b')",
    'hyperliquidForThisFile(test, `x`)',
  ])
    assert.throws(() => optIn('J-x-venue.pw.mjs', text), /J-x-venue\.pw\.mjs: call hyperliquidForThisFile/);
});

test('only *-venue.pw.mjs files that opt in are listed, sorted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-daily-'));
  const files = {
    'J-b-venue.pw.mjs': "hyperliquidForThisFile(test, 'J-b-venue')",
    'J-a-venue.pw.mjs': "hyperliquidForThisFile(test, 'J-a-venue')",
    'J-c-venue.pw.mjs': 'venueForThisFile(test)',
    'J-d.pw.mjs': "hyperliquidForThisFile(test, 'J-d')",
    'venue.mjs': 'export function hyperliquidForThisFile(test, recording) {}',
  };
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), t);
  assert.deepEqual(optedInFiles(dir), ['J-a-venue.pw.mjs', 'J-b-venue.pw.mjs']);
  fs.rmSync(dir, { recursive: true });
});

test('a run by hand takes the files it names, and refuses one that does not opt in', () => {
  const all = ['J-a-venue.pw.mjs', 'next-hl-venue.pw.mjs'];
  assert.deepEqual(chosenFiles('', all), all);
  assert.deepEqual(chosenFiles(' next-hl-venue.pw.mjs ', all), ['next-hl-venue.pw.mjs']);
  assert.deepEqual(chosenFiles('next-hl-venue.pw.mjs, J-a-venue.pw.mjs', all), all);
  assert.throws(() => chosenFiles('next-front-venue.pw.mjs', all), /next-front-venue\.pw\.mjs is no venue file that opts in/);
});

// Catches: a walk that no machine runs, or that two run at once, and a wallet the workflow never starts.
test('every opted-in file runs with exactly one of the wallets that the workflow starts', () => {
  const all = optedInFiles();
  assert.deepEqual(WALLETS.flatMap((wallet) => filesWithWallet(wallet, [...all, 'a-new-one-venue.pw.mjs'])).sort(), [
    'a-new-one-venue.pw.mjs',
    ...all,
  ]);
  for (const wallet of WALLETS) assert.notEqual(filesWithWallet(wallet, all).length, 0);
  const daily = fs.readFileSync('.github/workflows/hl-venue-daily.yml', 'utf8');
  assert.match(daily, new RegExp(`wallet: \\[${WALLETS.join(', ')}\\]`));
});

test('the daily wallets are three different ones, and the first is the one whose key is stored', () => {
  const stored = `0x${'5'.repeat(64)}`;
  const keys = WALLETS.map((wallet) => hlLiveKey({ HL_TESTNET_TRADER_KEY: stored, HL_DAILY_WALLET: String(wallet) }));
  assert.equal(keys[0], stored);
  assert.equal(hlLiveKey({ HL_TESTNET_TRADER_KEY: stored }), stored);
  assert.equal(new Set(keys).size, 3);
  for (const wallet of ['0', 'x', '1.5'])
    assert.throws(() => hlLiveKey({ HL_TESTNET_TRADER_KEY: stored, HL_DAILY_WALLET: wallet }), /HL_DAILY_WALLET/);
});

test('a run of only some files, of the first trade, of the wallets or of the way back alone, never touches the red-run issue: their green says nothing about the others', () => {
  const daily = fs.readFileSync('.github/workflows/hl-venue-daily.yml', 'utf8');
  const issue = daily.slice(daily.indexOf('\n  issue:'));
  assert.match(
    issue,
    /if: \$\{\{ !cancelled\(\) && needs\.turn\.result == 'success' && github\.ref == 'refs\/heads\/main' && !inputs\.files && !inputs\.only_first_trade && !inputs\.only_wallets && !inputs\.only_return && !inputs\.only_gather \}\}/,
  );
});

// Catches: the browser wallet that holds the daily run's key talking to any network but the one test network its deposit goes over.
test('the TEST wallet reaches Arbitrum Sepolia in the daily run, and nothing else outside this machine', async () => {
  const page = { exposeFunction: () => Promise.reject(new Error('connected')) };
  const { url, chainId } = HL_TESTNET_WALLET_NODE;
  const before = process.env.HL_VENUE_LIVE;
  const connects = (live, id, rpcUrl) => {
    process.env.HL_VENUE_LIVE = live;
    return installTestWallet(page, { chainId: id, rpcUrl });
  };
  try {
    await assert.rejects(connects('1', chainId, url), /connected/);
    await assert.rejects(connects('', chainId, url), /only connects to a loopback chain/);
    await assert.rejects(connects('1', 42_161, url), /only connects to a loopback chain/);
    await assert.rejects(connects('1', chainId, 'https://arb1.arbitrum.io/rpc'), /only connects to a loopback chain/);
  } finally {
    if (before === undefined) delete process.env.HL_VENUE_LIVE;
    else process.env.HL_VENUE_LIVE = before;
  }
});

const usd = (dollars) => BigInt(Math.round(dollars * 1e6));
const DEPOSIT = 'next-hl-deposit-venue.pw.mjs';
const FROZEN = 'next-hl-frozen-venue.pw.mjs';
const MONEY = 'next-hl-money-venue.pw.mjs';

// Catches: a run that starts although its later walks can't be paid for. On 2 January 2027 the first wallet had 38.60, more than the 35 each walk then asked
// for, and the deposit walk took 6 out before the next one looked.
test('the first wallet needs what its walks take out of it one after the other, and more when nothing lies ready for the bridge', () => {
  assert.equal(leastFor([FROZEN], 0n).least, usd(34));
  assert.deepEqual(leastFor([DEPOSIT, FROZEN, MONEY], usd(10)), { what: MONEY, least: usd(40.8) });
  assert.equal(leastFor([DEPOSIT, FROZEN, MONEY], usd(14)).least, usd(36.8));
  assert.equal(leastFor([DEPOSIT, FROZEN, MONEY], usd(15)).least, usd(34.8));
  assert.equal(leastFor([DEPOSIT, FROZEN, MONEY], usd(5)).least, usd(45.8));
  assert.equal(leastFor([DEPOSIT, FROZEN, MONEY], 0n).least, usd(51.8));
  assert.equal(leastFor(['first-trade'], 0n).least, usd(30.3));
});

// Catches: a short wallet, or one that nobody could read, that starts anyway or passes.
test('a short or unknown wallet stops before anything starts, and says what is missing', async () => {
  const reads = { trading: async () => usd(37.6), onArbitrum: async () => usd(10), toCoins: async () => 0n, say: () => {} };
  await assert.rejects(
    enoughFor([DEPOSIT, FROZEN, MONEY], reads),
    /37\.6 test USDC .* needs 40\.8 .*: 3\.2 is missing\. Nothing was started/,
  );
  let asked = 0;
  const silent = async () => {
    asked += 1;
    throw new Error('TEST no answer');
  };
  await assert.rejects(enoughFor([FROZEN], { ...reads, trading: silent }), /isn't known: TEST no answer/);
  assert.equal(asked, 4);
  await enoughFor([FROZEN], reads);
  await enoughFor([DEPOSIT, FROZEN, MONEY], { ...reads, trading: async () => usd(40.8) });
});

// Catches: a wallet that is full for trading and can't pay for the coin that the money walk buys. On 2 January 2027 it had 15.96 for one of 16, after
// eleven green runs, and nothing had said so before.
test('dollars for coins that run low are filled up from trading, and the wallet must hold that much more', async () => {
  const lacks = (total, hold = '0.0') => missingForCoins({ balances: [{ coin: 'USDC', total, hold }] });
  const units = (dollars) => toUnits(dollars);
  assert.equal(lacks('15.95937749'), units('2.05'));
  assert.equal(lacks('16.3'), 0n);
  assert.equal(lacks('16.29999999'), units('1.71'));
  assert.equal(lacks('18.0', '4.5'), units('4.5'));
  assert.equal(missingForCoins({ balances: [] }), units('18'));
  for (const unknown of [undefined, '', 'NaN', 16]) assert.throws(() => lacks(unknown), /not a decimal/);
  // Whatever it is left with pays for the coin.
  for (const total of ['0.0', '15.99', '16.3', '17.1']) assert.ok(units(total) + lacks(total) >= units(COIN_PAYS));

  assert.deepEqual(leastFor([DEPOSIT, FROZEN, MONEY], usd(10), usd(2.05)), { what: MONEY, least: usd(42.85) });
  assert.equal(leastFor([FROZEN], 0n, usd(2.05)).least, usd(34));
  const reads = { trading: async () => usd(40.8), onArbitrum: async () => usd(10), say: () => {} };
  await assert.rejects(
    enoughFor([DEPOSIT, FROZEN, MONEY], { ...reads, toCoins: async () => usd(2.05) }),
    /needs 42\.85 .*: 2\.05 is missing/,
  );
  await enoughFor([DEPOSIT, FROZEN, MONEY], { ...reads, toCoins: async () => 0n });
});

// Catches: a wallet that is a hair short and is rounded up to enough, and dollars that can't be moved over counted as if they could.
test('what a wallet can trade with is never rounded up, and idle dollars count only as far as the walk moves them', async () => {
  const has = (accountValue, total, hold = '0.0') =>
    tradable({ marginSummary: { accountValue } }, { balances: [{ coin: 'USDC', total, hold }] });
  const at = { onArbitrum: async () => 0n, say: () => {} };
  assert.equal(has('33.99999999', '0.0'), 33_999_999n);
  await assert.rejects(enoughFor([FROZEN], { ...at, trading: async () => has('33.99999999', '20.99999999') }), /: 0\.000001 is missing/);
  await enoughFor([FROZEN], { ...at, trading: async () => has('34.0', '0.0') });
  assert.equal(has('9007199254.740993', '0.0'), 9_007_199_254_740_993n);
  assert.equal(has('-0.0000001', '0.0'), -1n);
  // 20 stay, less than 1 isn't moved, and the rest goes over in whole cents.
  assert.equal(has('30.0', '20.99999999'), 30_000_000n);
  assert.equal(has('30.0', '21.0'), 31_000_000n);
  assert.equal(has('30.0', '25.01999999'), 35_010_000n);
  // An order for coins holds them.
  assert.equal(has('30.0', '25.0', '4.00000001'), 30_000_000n);
  assert.equal(has('30.0', '25.0', '3.5'), 31_500_000n);
  assert.equal(tradable({ marginSummary: { accountValue: '30.0' } }, { balances: [] }), 30_000_000n);
  for (const unknown of [undefined, '', '1e3', 'NaN', 30]) assert.throws(() => has(unknown, '0.0'), /not a decimal/);
  assert.throws(
    () => tradable({ marginSummary: { accountValue: '30.0' } }, { balances: [{ coin: 'USDC', total: '25.0' }] }),
    /not a decimal/,
  );
});

// Catches: the look at the wallet moved behind the stack, the walks or the first trade, or left out for one of them.
test('each job that trades looks at its wallet before it builds or starts anything', () => {
  const daily = fs.readFileSync('.github/workflows/hl-venue-daily.yml', 'utf8');
  const [live, first] = [
    daily.slice(daily.indexOf('\n  live:'), daily.indexOf('\n  first-trade:')),
    daily.slice(daily.indexOf('\n  first-trade:')),
  ];
  for (const [job, then] of [
    [live, 'local-test-stack.mjs build'],
    [live, 'playwright test'],
    [first, 'turbo run build'],
    [first, 'first-trade-rehearsal.mjs'],
  ]) {
    const look = job.indexOf('run: node apps/customer/tests/real-app/hl-daily-needs.mjs');
    assert.ok(look > 0 && look < job.indexOf(then), then);
  }
});

// Catches: a walk, a trade or the red-run issue started along with it, or the key used anywhere but on main.
test('the two money steps by hand do nothing else, on main alone and never beside another run', () => {
  const daily = fs.readFileSync('.github/workflows/hl-venue-daily.yml', 'utf8');
  assert.match(daily, /\nconcurrency:\n {2}group: hl-venue-daily\n {2}cancel-in-progress: false\n/);
  const jobs = daily
    .slice(daily.indexOf('\njobs:'))
    .split(/\n(?= {2}[a-z-]+:\n)/)
    .slice(1);
  const conditions = Object.fromEntries(jobs.map((job) => [job.trim().split(':')[0], /\n {4}if: (.*)/.exec(job)[1]]));
  assert.deepEqual(Object.keys(conditions).sort(), ['first-trade', 'gather', 'issue', 'live', 'turn', 'way-back']);
  assert.equal(conditions['way-back'], "github.ref == 'refs/heads/main' && inputs.only_return");
  assert.equal(conditions.gather, "github.ref == 'refs/heads/main' && inputs.only_gather");
  for (const other of ['first-trade', 'issue', 'live'])
    assert.match(conditions[other], /&& !inputs\.only_return && !inputs\.only_gather\b/);
});

// Catches: the second wallet giving away what its own walks need, or the same dollars going to both others.
test('the second wallet gives only what it can spare, first to the third and the rest to the first', () => {
  const given = (second, third) => shares({ second: usd(second), third: usd(third) });
  assert.deepEqual(given(48.710853, 36.339871), { toThird: usd(1.66), toFirst: usd(9.05) });
  assert.deepEqual(given(48.710853, 39), { toThird: 0n, toFirst: usd(10.71) });
  assert.deepEqual(given(39.5, 30), { toThird: usd(1.5), toFirst: 0n });
  assert.deepEqual(given(38.999999, 30), { toThird: 0n, toFirst: 0n });
  assert.deepEqual(given(20, 30), { toThird: 0n, toFirst: 0n });
});

// Catches: a run by hand that spends what was filled in for a row that is being counted, and a schedule that such a row keeps from running.
test("while a row is counted another run by hand starts nothing, and the day's own run does", () => {
  const daily = fs.readFileSync('.github/workflows/hl-venue-daily.yml', 'utf8');
  const jobs = daily
    .slice(daily.indexOf('\njobs:'))
    .split(/\n(?= {2}[a-z-]+:\n)/)
    .slice(1);
  const of = (name) => jobs.find((job) => job.trim().startsWith(`${name}:`));
  for (const name of ['live', 'way-back', 'gather']) assert.match(of(name), /\n {4}needs: turn\n/, name);
  for (const name of ['first-trade', 'issue']) {
    assert.match(of(name), /\n {4}needs: \[turn, /, name);
    assert.match(of(name), /\n {4}if: .*!cancelled\(\) && needs\.turn\.result == 'success' && /, name);
  }
  assert.match(of('turn'), /- if: github\.event_name == 'workflow_dispatch' && !inputs\.row\n/);
  const filter = /--jq '([^']+)'/.exec(of('turn'))[1];
  const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d+Z/, 'Z');
  const found = (...runs) =>
    execFileSync('jq', ['-r', filter], {
      encoding: 'utf8',
      input: JSON.stringify({
        workflow_runs: runs.map(([display_title, status, updated_at], n) => ({ display_title, status, updated_at, html_url: `run ${n}` })),
      }),
    }).trim();
  const [plain, row] = ['Hyperliquid venue daily', 'Hyperliquid venue daily, counted row'];
  assert.equal(found([plain, 'in_progress', at(0)], [plain, 'completed', at(1)]), '');
  assert.equal(found([plain, 'in_progress', at(0)], [row, 'completed', at(44)]), 'run 1');
  assert.equal(found([row, 'in_progress', at(90)]), 'run 0');
  assert.equal(found([row, 'completed', at(46)]), '');
});
