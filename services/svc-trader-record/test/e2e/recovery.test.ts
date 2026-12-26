/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import type { TraderRecord } from '@intafaced/trader-record-contract';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { CLOSES } from '../support/answers.js';
import { type Account, DAY, endOf, hashAt, HOUR, SPOT, Trader, ZEROS } from '../support/trader.js';
import { compare } from '../support/truth.js';
import { World } from '../support/world.js';

/**
 * The venue gives a bad answer once and is well again. Whoever is honest gets the file with the next request, and nobody has to touch the
 * database: whatever row it was, however old, and whatever we had kept of the bad answer.
 */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

let n = 0;
/** One of everything there is a row for. */
function everything(): Trader {
  const trader = new Trader(`7e${(++n).toString(16).padStart(2, '0')}`)
    .deposit(at(30, 1), '10000')
    .toVault(at(29, 1), '900')
    .trade(at(28, 5), 'BTC', 'B', '60000', '0.1', { appBps: '5' })
    .receive(at(27, 5), 'USDC', '500', '500')
    .trade(at(26, 5), 'ETH', 'B', '3000', '0.5', { twap: 1 })
    .trade(at(26, 6), 'ETH', 'A', '3010', '0.5', { twap: 2 })
    .trade(at(25, 5), SPOT, 'B', '20', '5')
    .withdraw(at(24, 5), '100');
  // Two payouts of one moment, both with a hash of zeros.
  return trader
    .reward(at(20, 5), 'vaultDistribution', '100')
    .reward(at(20, 5), 'vaultDistribution', '200')
    .trade(at(2, 5), 'BTC', 'A', '60100', '0.1');
}
const record = async (address: string): Promise<TraderRecord> => w.finished(await w.ask(address));
const isRow = (type: string) => (row: any) => row.delta.type === type;
const drop = <T>(rows: T[], which: (row: T, i: number) => boolean): void => void rows.splice(rows.findIndex(which), 1);

describe.each<[string, (a: Account) => void]>([
  ['a trade is missing', (a) => drop(a.fills, (f) => f.coin === 'BTC')],
  ['a piece of a TWAP order is missing', (a) => drop(a.twaps, () => true)],
  ['the trades of the last days are missing', (a) => void a.fills.splice(-1)],
  ['a trade is there twice, under another number', (a) => void a.fills.splice(1, 0, { ...a.fills[0], tid: a.fills[0].tid + 9_000_000 })],
  ['a trade does not say what an app took', (a) => void delete a.fills[0].builderFee],
  ['a trade has another price', (a) => void (a.fills[0].px = '61000')],
  ['a day of funding is missing', (a) => drop(a.funding, (f) => f.delta.nSamples !== null)],
  ['an hour of funding is missing', (a) => drop(a.funding, (f) => f.delta.nSamples === null)],
  [
    'the hours of a day are not merged yet',
    (a) => {
      const [day] = a.funding.splice(0, 1);
      for (let i = 0; i < 3; i++)
        a.funding.splice(i, 0, { time: day.time + (20 + i) * HOUR + 40, hash: ZEROS, delta: { ...day.delta, nSamples: null } });
    },
  ],
  ['a deposit is missing', (a) => drop(a.ledger, isRow('deposit'))],
  ['the first of two payouts of one moment is missing', (a) => drop(a.ledger, isRow('vaultDistribution'))],
  ['the second of them', (a) => drop(a.ledger, (l) => l.delta.usdc === '200')],
  [
    'a withdrawal is there twice',
    (a) => {
      const row = a.ledger.find(isRow('withdraw'));
      a.ledger.push({ ...row, time: row.time + 60_000, hash: hashAt(row.time, 77) });
      a.ledger.sort((x, y) => x.time - y.time);
    },
  ],
  [
    'an entry of somebody else',
    (a) => {
      const [user, destination] = [`0x${'5'.repeat(40)}`, `0x${'6'.repeat(40)}`];
      a.ledger.splice(2, 0, {
        time: at(28, 50),
        hash: hashAt(at(28, 50), 78),
        delta: { type: 'internalTransfer', usdc: '3', user, destination, fee: '0' },
      });
    },
  ],
  ['Arbitrum has a deposit with another amount', (a) => void (Object.values(a.arbitrum)[0]!.amounts = ['9'])],
  [
    'the other side of a transfer lists another amount',
    (a) => {
      for (const [row] of Object.values(a.otherSide)) if (row.delta.type === 'send') row.delta.amount = '1';
    },
  ],
])('%s', (_, spoil) => {
  it('no file from the bad answer, and the right one from the next', async () => {
    const trader = everything();
    const bad = trader.account();
    spoil(bad);
    await w.put(bad);
    const first = await record(trader.address);
    expect(first.result?.signable ?? false).toBe(false);
    await w.put(trader.account());
    const next = await record(trader.address);
    expect(
      next.result?.checks.filter((c) => c.outcome !== 'passed'),
      JSON.stringify(next.failure),
    ).toEqual([]);
    expect(compare({ result: next.result!, rows: await w.events(next.id) }, trader, CLOSES).wrong).toEqual([]);
    expect((await w.verify(await w.file(next.id, 'csv'))).genuine).toBe(true);
  });
});

it('a bad answer in between, for an address that was read right before', async () => {
  const trader = everything();
  await w.put(trader.account());
  expect((await record(trader.address)).result?.signable).toBe(true);
  const bad = trader.account();
  bad.funding.splice(0, 2);
  bad.fills.splice(0, 1);
  await w.put(bad);
  expect((await record(trader.address)).result?.signable).toBeDefined();
  await w.put(trader.account());
  const next = await record(trader.address);
  expect(compare({ result: next.result!, rows: await w.events(next.id) }, trader, CLOSES).wrong).toEqual([]);
  expect(next.result!.signable).toBe(true);
});

it('7: a trade of nothing that stays there: it says so, and not that the venue is busy', async () => {
  const trader = everything();
  const bad = trader.account();
  bad.fills[0].sz = '0.0';
  await w.put(bad);
  const failed = await record(trader.address);
  expect(failed.failure).toMatchObject({ code: 'trader_record.venue_unreadable', says: expect.stringContaining('not above zero') });
  await w.put(trader.account());
  expect((await record(trader.address)).result?.signable).toBe(true);
});

it('13: a call that turns out to start too late leaves nobody followed, and who was followed before still is', async () => {
  // Its server says that the record would still end a day earlier.
  const end = endOf(Date.now());
  const trader = new Trader('7eff', end - 60_000).deposit(at(10, 1), '5000');
  await w.put(trader.account());
  const from = new Date(end - DAY).toISOString();
  const followed = async (): Promise<boolean> =>
    (await w.sql`SELECT 1 FROM records WHERE address = ${trader.address} AND follows`).length > 0;
  const failed = await w.finished(await w.ask(trader.address, { from, follow: true }));
  expect(failed.failure?.code).toBe('trader_record.from_in_future');
  expect(await followed()).toBe(false);
  await w.finished(await w.ask(trader.address, { follow: true }));
  expect(await followed()).toBe(true);
  await w.finished(await w.ask(trader.address, { from }));
  expect(await followed()).toBe(true);
});
