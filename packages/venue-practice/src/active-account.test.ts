import { copyFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateKeyToAccount } from 'viem/accounts';
import { keccak256, toHex, type Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { COINS, person } from './practice.testkit.js';
import { PRACTICE_VENUE_ID } from './serve.js';
import type * as Signing from './signing.js';
import { PracticeStore } from './store.js';
import { ownDir } from './workspace.testkit.js';

const tool = (name: string) => import(new URL(`../../../tooling/beta/${name}`, import.meta.url).href);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FROM = Date.UTC(2026, 10, 1);
const DAYS = 12;

/** A made-up market that swings: hours and minutes of it, and what holding cost each hour. */
function past(start: number, salt: number) {
  const at = (t: number) => start * (1 + 0.06 * Math.sin(t / (31 * HOUR) + salt) + 0.02 * Math.sin(t / (5 * HOUR) + salt * 3));
  const bars = (ms: number, from: number) =>
    Array.from({ length: Math.round((FROM + DAYS * DAY - from) / ms) }, (_, i) => {
      const [t, o, c] = [from + i * ms, at(from + i * ms), at(from + (i + 1) * ms)];
      return [t, o, Math.max(o, c) * 1.003, Math.min(o, c) * 0.997, c, 5_000].map((v, n) => (n === 0 ? v : String(v)));
    });
  return {
    candles: { '1h': bars(HOUR, FROM - 2 * DAY), '1m': bars(60_000, FROM + (DAYS - 1) * DAY) },
    funding: Array.from({ length: (DAYS + 2) * 24 }, (_, i) => [FROM - 2 * DAY + i * HOUR + 40, i % 3 ? '0.0000125' : '-0.00002']),
  };
}

/**
 * The exchange, and a wallet that trades on it some hundred times, without the same sums again, as in `random-run.testkit.ts`. The exchange
 * hashes an action when it prepares it and when it arrives, and the wallet when it signs: the same text has the same digest. Who signed is
 * worked out from the wallet's first signature, and from every one that this wallet did not make over this very digest. For the others the
 * answer is known: that wallet.
 */
async function exchangeAndWallet(key: Hex) {
  const digests = new Map<string, Hex>();
  const made = new Set<string>();
  const workedOut = new Set<string>();
  let digestOf: typeof Signing.digestOf | undefined;
  // The files of this package share a worker, so the exchange may be loaded already. This test loads one of its own, and no other file gets it.
  vi.resetModules();
  vi.doMock('./signing.js', async (importOriginal) => {
    const real = await importOriginal<typeof Signing>();
    digestOf = (typedData) => {
      const text = JSON.stringify(typedData);
      const digest = digests.get(text) ?? real.digestOf(typedData);
      digests.set(text, digest);
      return digest;
    };
    const signerOf: typeof real.signerOf = async (digest, signature) => {
      const own = wallet.address.toLowerCase();
      if (workedOut.has(own) && made.has(`${digest} ${signature}`)) return own;
      const signer = await real.signerOf(digest, signature);
      if (signer !== null) workedOut.add(signer);
      return signer;
    };
    return { ...real, digestOf, signerOf };
  });
  const account = privateKeyToAccount(key);
  const wallet = {
    address: account.address,
    signTypedData: async (typedData: Signing.PracticeTypedData) => {
      const digest = digestOf!(typedData);
      const signature = await account.sign({ hash: digest });
      made.add(`${digest} ${signature}`);
      return signature;
    },
  };
  try {
    return { wallet, PracticeVenue: (await import('./venue.js')).PracticeVenue };
  } finally {
    vi.doUnmock('./signing.js');
    vi.resetModules();
  }
}

// Catches: an account that is filled with a past whose fills, fees and funding don't come to the money it shows, or that lands on, or
// changes, somebody else's account.
describe('an account that is filled with a past', () => {
  it('adds up from its own records, for its new owner, and leaves everybody else alone', async () => {
    const t0 = performance.now();
    const [{ live, Past }, { bring }, money] = await Promise.all(
      ['active-account-life.mjs', 'active-account.mjs', 'active-account-money.mjs'].map(tool),
    );
    writeSync(2, `PHASE tools ${Math.round(performance.now() - t0)}\n`);
    const folder = ownDir('active-account-');
    const file = join(folder, 'accounts.sqlite');
    const lived = join(folder, 'lived.sqlite');
    const { wallet, PracticeVenue } = await exchangeAndWallet(keccak256(toHex('an account with a past')));
    writeSync(2, `PHASE exchange ${Math.round(performance.now() - t0)}\n`);
    const modules = { PracticeVenue, PracticeStore, PRACTICE_VENUE_ID, parseAmount, formatAmount };
    const starts = [100_000, 60, 400];
    const pasts = new Map(COINS.map((c, i) => [c.coin, new Past(past(starts[i]!, i + 1), c)]));
    writeSync(2, `PHASE pasts ${Math.round(performance.now() - t0)}\n`);
    const store = new PracticeStore(':memory:');
    const friend = person('a friend').wallet.address.toLowerCase();
    const until = FROM + DAYS * DAY;
    const steps = money.moneySteps({
      ...modules,
      pasts,
      from: FROM,
      until,
      people: [{ address: friend, sent: [[30, 150]] }],
      held: [
        {
          coin: 'BTC',
          worth: 90_000,
          parts: [
            [0.6, 1],
            [0.4, 6],
          ],
        },
        { coin: 'HYPE', worth: 40_000, parts: [[1, 3]] },
      ],
      trips: [{ coin: 'HYPE', dollars: 9_000, buy: [2, 20], sell: [21, 50] }],
    });
    const out = await live({
      modules,
      store,
      wallet,
      coins: COINS,
      pasts,
      from: FROM,
      until: FROM + DAYS * DAY,
      seed: 3,
      start: '25000',
      goal: 26_000,
      desk: [{ coin: 'BTC', side: 'buy', leverage: 5, size: 0.05, days: [0.5, 3], result: 0.01, stop: 0.04, target: 0.05 }],
      waiting: [{ coin: 'BTC', side: 'buy', away: -0.03, size: 0.01, ago: 5 }],
      steps,
      deposit: money.LIVED_ROUTE,
      appEnv: 'test',
      chainId: 421_614,
    });
    writeSync(2, `PHASE live ${Math.round(performance.now() - t0)}\n`);
    await store.copyTo(lived);
    store.close();
    expect(out.warnings).toEqual([]);

    writeSync(2, `PHASE copy ${Math.round(performance.now() - t0)}\n`);
    // Somebody else is there already, and the new owner has only opened the exchange once.
    const other = person('somebody else').wallet.address.toLowerCase();
    const owner = person('the new owner').wallet.address.toLowerCase();
    const theirs = new PracticeStore(file);
    const venue = new PracticeVenue({
      id: PRACTICE_VENUE_ID,
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      clock: () => new Date(FROM + DAYS * DAY),
      store: theirs,
      markets: COINS,
      history: {
        wideBook: () => Promise.reject(new Error('not here')),
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
      },
      start: parseAmount('10000'),
    });
    const before = [];
    for (const who of [other, owner]) before.push(await venue.balances({ venueId: PRACTICE_VENUE_ID, owner: who, subAccount: null }));
    theirs.close();
    writeSync(2, `PHASE open ${Math.round(performance.now() - t0)}\n`);
    bring(modules, { lived, file, owner, user: 'a user id' });
    // Once more: a filled account is lived again. One that somebody has used since is left alone.
    bring(modules, { lived, file, owner, user: 'a user id' });
    const used = join(folder, 'used.sqlite');
    copyFileSync(file, used);
    const touched = new DatabaseSync(used);
    touched.exec("INSERT INTO orders SELECT account, 'by hand', 0, placed_at, seq, body FROM orders LIMIT 1");
    touched.close();
    expect(() => bring(modules, { lived, file: used, owner, user: 'a user id' })).toThrow('somebody has used this account by hand');

    writeSync(2, `PHASE brought ${Math.round(performance.now() - t0)}\n`);
    const db = new DatabaseSync(file, { readOnly: true });
    const n = (value: { $n: string } | null): bigint => (value === null ? 0n : BigInt(value.$n));
    const no = Number(db.prepare('SELECT no FROM accounts WHERE owner = ?').get(owner)?.no);
    const bodies = (table: string) =>
      db
        .prepare(`SELECT body FROM ${table} WHERE account = ?`)
        .all(no)
        .map((r) => JSON.parse(String(r.body)));
    const fills = bodies('fills');
    let total = parseAmount('25000');
    const coins: Record<string, bigint> = {};
    const open: Record<string, bigint> = {};
    for (const fill of fills) {
      if (!fill.symbol.endsWith('-USDC')) {
        const by = fill.side === 'buy' ? n(fill.amount) : -n(fill.amount);
        open[fill.symbol] = (open[fill.symbol] ?? 0n) + by;
        total -= (by * n(fill.price)) / 10n ** 18n + n(fill.venueFee) + n(fill.builderFee);
        continue;
      }
      const [coin, way] = [fill.symbol.slice(0, -5), fill.side === 'buy' ? 1n : -1n];
      total -= (way * n(fill.price) * n(fill.amount)) / 10n ** 18n;
      coins[coin] = (coins[coin] ?? 0n) + way * n(fill.amount);
      if (way > 0n) coins[coin] -= n(fill.venueFee);
      else total -= n(fill.venueFee);
    }
    for (const came of bodies('arrivals')) total += n(came.amount);
    const left = bodies('withdrawals');
    for (const one of left) if (one.status !== 'failed') total -= n(one.amount);
    for (const paid of bodies('fundings')) total += n(paid.amount);
    expect(fills.length).toBeGreaterThan(40);
    expect(new Set(left.map((one) => one.destination))).toEqual(new Set([owner, money.spendingOf('a user id'), friend]));
    expect(left.map((one) => one.status).filter((one) => one !== 'done')).toEqual(['failed']);
    expect(bodies('chain_deposits').map((one) => one.status)).toEqual(['confirming']);
    expect(bodies('fundings').length).toBeGreaterThan(40);
    expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n).toBe(2);
    db.close();

    writeSync(2, `PHASE sums ${Math.round(performance.now() - t0)}\n`);
    const after = new PracticeStore(file);
    const [first, mine] = after.load();
    after.close();
    expect([first?.owner, formatAmount(first!.booked)]).toEqual([other, formatAmount(before[0]!.value[0]!.total)]);
    // What the open positions cost has left with their purchases, and stands in the account until they are closed.
    const positions = [...mine!.positions.entries()];
    expect([mine?.owner, formatAmount(positions.reduce((sum, [, p]) => sum - p.cost, mine!.booked))]).toEqual([owner, formatAmount(total)]);
    expect(Object.fromEntries(positions.map(([symbol, p]) => [symbol, p.size]))).toEqual(
      Object.fromEntries(Object.entries(open).filter(([, size]) => size !== 0n)),
    );
    expect([...mine!.positions.keys()]).toContain('BTC-PERP');
    expect(Object.fromEntries(mine!.coins)).toEqual(coins);
    expect(Object.keys(coins).sort()).toEqual(['BTC', 'HYPE']);
  }, 120_000);
});
