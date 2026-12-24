import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateKeyToAccount } from 'viem/accounts';
import { keccak256, toHex } from 'viem';
import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { COINS, order, person, send, world } from './practice.testkit.js';
import { PRACTICE_VENUE_ID } from './serve.js';
import { PracticeStore } from './store.js';
import { PracticeVenue } from './venue.js';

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

// Catches: an account that is filled with a past whose fills, fees and funding don't come to the money it shows, or that lands on, or
// changes, somebody else's account.
describe('an account that is filled with a past', () => {
  it('adds up from its own records, for its new owner, and leaves everybody else alone', async () => {
    const [{ live, Past }, { bring }] = await Promise.all([tool('active-account-life.mjs'), tool('active-account.mjs')]);
    const folder = mkdtempSync(join(tmpdir(), 'active-account-'));
    const file = join(folder, 'accounts.sqlite');
    const lived = join(folder, 'lived.sqlite');
    const modules = { PracticeVenue, PracticeStore, PRACTICE_VENUE_ID, parseAmount, formatAmount };
    const starts = [100_000, 60, 400];
    const pasts = new Map(COINS.map((c, i) => [c.coin, new Past(past(starts[i]!, i + 1), c)]));
    const store = new PracticeStore(':memory:');
    const out = await live({
      modules,
      store,
      wallet: privateKeyToAccount(keccak256(toHex('an account with a past'))),
      coins: COINS,
      pasts,
      from: FROM,
      until: FROM + DAYS * DAY,
      seed: 3,
      start: '25000',
      goal: 26_000,
      desk: [{ coin: 'BTC', side: 'buy', leverage: 5, size: 0.05, days: [0.5, 3], result: 0.01, stop: 0.04, target: 0.05 }],
      waiting: [{ coin: 'BTC', side: 'buy', away: -0.03, size: 0.01, ago: 5 }],
      appEnv: 'test',
      chainId: 421_614,
    });
    store.copyTo(lived);
    store.close();
    expect(out.warnings).toEqual([]);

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
      history: { wideBook: () => Promise.reject(new Error('not here')), candles: async () => [], fundingHistory: async () => [] },
      start: parseAmount('10000'),
    });
    const before = [];
    for (const who of [other, owner]) before.push(await venue.balances({ venueId: PRACTICE_VENUE_ID, owner: who, subAccount: null }));
    theirs.close();
    bring(modules, { lived, file, owner });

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
    for (const fill of fills) total += n(fill.realisedPnl) - n(fill.venueFee) - n(fill.builderFee);
    for (const paid of bodies('fundings')) total += n(paid.amount);
    expect(fills.length).toBeGreaterThan(40);
    expect(bodies('fundings').length).toBeGreaterThan(40);
    expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n).toBe(2);
    db.close();

    const after = new PracticeStore(file);
    const [first, mine] = after.load();
    after.close();
    expect([first?.owner, formatAmount(first!.booked)]).toEqual([other, formatAmount(before[0]!.value[0]!.total)]);
    expect([mine?.owner, formatAmount(mine!.booked)]).toEqual([owner, formatAmount(total)]);
    expect([...mine!.positions.keys()]).toContain('BTC-PERP');

    // Filled again it is the same account anew; once somebody has used it, or could have without a trace, it is left alone.
    const again = () => bring(modules, { lived, file, owner });
    again();
    const changed = (path: string, sql: string, ...values: string[]) => {
      const touched = new DatabaseSync(path);
      touched.prepare(sql).run(...values);
      touched.close();
    };
    const filledAt = (at: number) => changed(file, 'UPDATE venue SET v = ? WHERE k = ?', new Date(at).toISOString(), `filled:${owner}`);
    filledAt(Date.now() - 5 * DAY);
    expect(again).toThrow('refused');
    filledAt(Date.now());
    changed(
      file,
      `INSERT INTO chain_deposits (ref, account, at, body) SELECT 'a deposit', no, 1, '{}' FROM accounts WHERE owner = ?`,
      owner,
    );
    expect(again).toThrow('refused');

    // An order that only waits has moved no money, and still nobody may take it away.
    const w = world({ path: join(folder, 'waiting.sqlite') });
    w.live('BTC', { bid: '100000', ask: '100010' });
    await send(w, person('the new owner'), order('buy', { amount: '0.05', price: '99000' }));
    w.venue.tick();
    w.close();
    changed(w.path, 'DELETE FROM actions');
    expect(() => bring(modules, { lived, file: w.path, owner })).toThrow('refused');
  }, 120_000);
});
