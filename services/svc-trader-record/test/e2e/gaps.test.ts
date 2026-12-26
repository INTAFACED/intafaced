import type { RecordResult } from '@intafaced/trader-record-contract';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { CLOSES } from '../support/answers.js';
import { DAY, endOf, HOUR, num, SPOT, str, Trader } from '../support/trader.js';
import { readCsv, readPdf } from '../support/read-back.js';
import { amountOf, checkPrinted, compare } from '../support/truth.js';
import { World } from '../support/world.js';

/** Every way a gap could hide or a total be wrong. A record with something missing must never look complete. */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;

beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

/** A trader of 60 days with trades that open, grow, shrink, turn and close, four a day. `edit` can add some, or hide them. */
let seeds = 0;
function busy(edit: (trader: Trader, day: number) => void = () => undefined, days = 60): Trader {
  const trader = new Trader(`9a${(++seeds).toString(16).padStart(4, '0')}`).deposit(at(days, 1), '10000');
  for (let day = days; day >= 1; day--) {
    const px = 60_000 + ((day * 7919) % 500);
    trader
      .trade(at(day, 10), 'BTC', 'B', `${px}`, '0.013', { appBps: '5' })
      .trade(at(day, 20), 'BTC', 'B', `${px + 3}`, '0.007')
      .trade(at(day, 30), 'BTC', 'A', `${px + 11}`, '0.033')
      .trade(at(day, 40), 'BTC', 'B', `${px - 2}`, '0.013', { crossed: false })
      .point(at(day, 55));
    edit(trader, day);
  }
  return trader;
}
type Judged = RecordResult & { id: string };
async function judged(
  trader: Trader,
  rules: Record<string, number> = {},
  errors: Parameters<Trader['account']>[0] = {},
  more = {},
): Promise<Judged> {
  await w.put(trader.account(errors), rules);
  const r = await w.result(trader.address, more);
  if (process.env.SHOW)
    process.stderr.write(`${JSON.stringify(r.checks.filter((c) => c.outcome !== 'passed'))}
`);
  return r;
}
async function refused(r: Judged): Promise<void> {
  expect(r.signable).toBe(false);
  expect(r.files).toEqual([]);
  for (const format of ['csv', 'pdf'])
    expect(await w.call(`/v1/records/${r.id}/file?format=${format}`)).toMatchObject({
      status: 409,
      body: { error: { code: 'trader_record.not_signable' } },
    });
}
/** How many trades from before `to` the venue has forgotten, when it keeps only the latest of each of its two lists. */
function forgotten(trader: Trader, to: string, keep: number): number {
  const { fills, twaps } = trader.account();
  return [fills, twaps.map((row) => row.fill)]
    .flatMap((rows) =>
      rows
        .map((row) => Number(row.time))
        .sort((a, b) => a - b)
        .slice(0, -keep),
    )
    .filter((t) => t < Date.parse(to)).length;
}
/** Signed, and row by row what really happened. `keep`: how many trades of each list the venue still has. */
async function right(r: Judged, trader: Trader, keep = Infinity): Promise<void> {
  expect(r.checks.filter((c) => c.outcome !== 'passed')).toEqual([]);
  const gone = r.completeness === 'complete' && keep !== Infinity ? forgotten(trader, r.to, keep) : 0;
  expect(compare({ result: r, rows: await w.events(r.id) }, trader, CLOSES, undefined, true, [gone, gone])).toEqual({
    wrong: [],
    stated: [],
  });
  expect(r.savedRows).toBe(gone);
  const [csv, pdf] = [await w.file(r.id, 'csv'), await w.file(r.id, 'pdf')];
  expect((await w.verify(csv)).genuine).toBe(true);
  // The files that are handed out, read back with nothing but what is printed in them.
  expect(checkPrinted(readCsv(csv.toString()), r)).toEqual([]);
  expect(checkPrinted(readPdf(pdf), r)).toEqual([]);
}

it('with nothing missing it is complete, and a later start only shortens it', async () => {
  const trader = busy();
  const r = await judged(trader);
  expect(r).toMatchObject({ completeness: 'complete', opening: null });
  await right(r, trader);

  const later = await w.result(trader.address, { from: new Date(at(20, 5)).toISOString() });
  expect(later).toMatchObject({ completeness: 'complete_from', from: new Date(at(19)).toISOString() });
  await right(later, trader);
  // It ends where the whole one ends, and starts with what was there then.
  expect(amountOf(later, 'USDC', 'end')).toBe(amountOf(r, 'USDC', 'end'));
  expect(amountOf(later, 'USDC', 'start')).toBe(later.opening!.balances.find((b) => b.token === 'USDC')!.amount);

  // Before the first deposit there is nothing to open with.
  const before = await w.result(trader.address, { from: new Date(at(400)).toISOString() });
  expect(before).toMatchObject({ completeness: 'complete', opening: null, from: r.from });
  expect((await w.events(before.id))[0]).toMatchObject({ type: 'deposit', balanceAfter: '10000' });
});

describe('something is missing', () => {
  it('one trade from the middle: no record, and it names the market and the place. A later start does not help', async () => {
    const trader = busy();
    const [gone] = trader.fills.splice(122, 1);
    const r = await judged(trader);
    const next = trader.fills[122];
    expect(r).toMatchObject({
      completeness: 'no_match',
      problem: { market: 'BTC', at: new Date(next.time).toISOString(), found: next.startPosition },
    });
    expect(gone.time).toBeLessThan(next.time);
    await refused(r);
    await refused(await w.result(trader.address, { from: new Date(at(10)).toISOString() }));
  });

  const hiddenRound = (day: number): Trader =>
    busy((t, d) => {
      if (d === day)
        t.trade(at(d, 100), 'BTC', 'B', '60000', '0.05', { hidden: true })
          .trade(at(d, 110), 'BTC', 'A', '60100', '0.05', { hidden: true })
          .point(at(d, 115));
    });
  it('a whole round trip, so that positions still join up: old or new', async () => {
    for (const day of [40, 3]) {
      const r = await judged(hiddenRound(day));
      expect(r.completeness, `day ${day}`).toBe('no_match');
      expect(r.checks.find((c) => c.name === 'trades')).toMatchObject({ outcome: 'passed' });
      await refused(r);
    }
  });
  it('a round trip after the oldest trades are gone: it cannot hide in the opening balance', async () => {
    for (const day of [20, 3]) await refused(await judged(hiddenRound(day), { keep: 130 }));
  });

  it('the last trade', async () => {
    const trader = busy();
    trader.fills.pop();
    const r = await judged(trader);
    expect(r).toMatchObject({ completeness: 'no_match', problem: { market: 'BTC', found: '0' } });
  });

  it('a deposit, also after the oldest trades are gone', async () => {
    const make = (day: number): Trader =>
      busy((t, d) => {
        if (d === day) t.deposit(at(d, 200), '250').ledger.pop();
      });
    await refused(await judged(make(30)));
    await refused(await judged(make(2), { keep: 130 }));
  });

  it('a withdrawal and a deposit of the same amount: the address signed one of them', async () => {
    const trader = busy((t, d) => {
      if (d !== 30) return;
      t.withdraw(at(d, 200), '249').deposit(at(d, 210), '250');
      t.ledger.splice(-2, 2);
    });
    const r = await judged(trader);
    expect(r.checks.filter((c) => c.outcome !== 'passed').map((c) => c.name)).toEqual(['transfers']);
    await refused(r);
  });

  it('a deposit is missing, and its money is in the transfer of somebody else: their own list says how much it was', async () => {
    const make = (wrong: boolean): Trader => {
      // At a fixed hour: the moments at which the venue publishes a value go by it, and none of them may lie between the two entries.
      const trader = new Trader(wrong ? '9b01' : '9b02', at(0) + 6 * HOUR)
        .deposit(at(30, 1), '10000')
        .receive(at(12, 5), 'USDC', '1616.2', '1616.2', 'spotTransfer')
        .deposit(at(12, 20), '1038.41');
      if (wrong) {
        trader.ledger.pop();
        Object.assign(trader.ledger.at(-1).delta, { amount: '2654.61', usdcValue: '2654.61' });
      }
      return trader;
    };
    const honest = make(false);
    await right(await judged(honest), honest);
    const r = await judged(make(true));
    // Everything else adds up.
    expect(r.checks.filter((c) => c.outcome !== 'passed').map((c) => c.name)).toEqual(['transfers']);
    await refused(r);
  });

  it('one cent, and the last digit there is', async () => {
    const trader = busy();
    for (const cash of ['0.01', '-0.00001', '0.000001']) await refused(await judged(trader, {}, { cash }));
  });

  it('an entry of a type we do not know, whether it moved money or not', async () => {
    for (const amount of ['12.5', '0']) {
      const r = await judged(busy((t, d) => void (d === 5 && t.strange(at(d, 300), amount))));
      await refused(r);
      expect(r.says).toContain('somethingNew');
    }
  });

  it('a purchase of coins', async () => {
    const trader = busy()
      .trade(at(1, 100), SPOT, 'B', '20', '5')
      .trade(at(1, 110), SPOT, 'B', '20', '3', { hidden: true })
      .trade(at(1, 120), SPOT, 'A', '21', '1');
    await refused(await judged(trader));
  });

  it('TWAP trades the venue lists elsewhere are found, and missed when it no longer has them', async () => {
    const make = (hidden: boolean): Trader =>
      busy((t, d) => {
        if (d === 4)
          t.trade(at(d, 100), 'ETH', 'B', '3000', '0.3', { twap: 7 })
            .trade(at(d, 101), 'ETH', 'B', '3000.1', '0.2', { twap: 7, hidden })
            .trade(at(d, 105), 'ETH', 'A', '3010', '0.5');
      });
    const whole = make(false);
    await right(await judged(whole), whole);
    await refused(await judged(make(true)));
  });
});

describe('more trades than the venue keeps', () => {
  it('12,000 trades, the oldest 2,000 gone: complete from a day, with the opening balance of that day', async () => {
    // Enough of them for a lower fee from the second week on. The record starts two weeks after the first trade that is still there.
    const trader = new Trader('12000').deposit(at(41, 1), '100000');
    for (let i = 0; i < 12_000; i++)
      trader.trade(at(40) + Math.floor((i * 40 * DAY) / 12_000), 'BTC', i % 2 === 0 ? 'B' : 'A', `${60_000 + ((i * 31) % 97)}`, '0.01', {
        crossed: i % 3 !== 0,
      });
    const r = await judged(trader, { keep: 10_000 });
    expect(r.completeness, r.says).toBe('complete_from');
    expect(Date.parse(r.from) % DAY).toBe(0);
    expect((Date.parse(r.from) - trader.fills[2_000].time) / DAY).toBeGreaterThan(14);
    await right(r, trader);
    const csv = (await w.file(r.id, 'csv')).toString();
    expect(csv).toContain('Earlier and later entries are not in it.');
  });

  it('a start that is not the first deposit rests on the coins that are there now, so two answers have to have the same', async () => {
    const trader = new Trader('12050')
      .deposit(at(40, 1), '100000')
      .trade(at(39, 5), 'BTC', 'B', '60000', '0.1')
      .receive(at(38, 5), 'JUNK', '7', '0.0', 'spotTransfer')
      .trade(at(37, 5), 'BTC', 'A', '60100', '0.1')
      .point(at(20, 5))
      .trade(at(10, 5), 'BTC', 'B', '60000', '0.1')
      .trade(at(9, 5), 'BTC', 'A', '60100', '0.1')
      .point(at(2, 5));
    const account = trader.account();
    account.fills.shift();
    // The first answer lacks the coin. Then it looks as if nothing but USDC had been held.
    const lacking = structuredClone(account);
    lacking.state.spotState.balances = lacking.state.spotState.balances.filter((b: { coin: string }) => b.coin !== 'JUNK');
    await w.put(lacking, { looks: 1 });
    const id = await w.ask(trader.address);
    await w.heldUp();
    await w.put(account);
    await w.release();
    const { result } = await w.finished(id);
    await refused({ ...result!, id });
  });

  it('when the venue has no value of the account from back then, no start is proven', async () => {
    // Never flat, so every value it has contains a price.
    const trader = new Trader('12100').deposit(at(14, 1), '10000');
    for (let i = 0; i < 300; i++)
      trader.trade(at(13) + i * 3_500_000, 'BTC', i % 2 === 0 ? 'B' : 'A', `${60_000 + i}`, i === 0 ? '0.02' : '0.01');
    const r = await judged(trader, { keep: 200 });
    expect(r.completeness).toBe('not_confirmed');
    expect(r.checks.find((c) => c.name === 'start')).toMatchObject({ outcome: 'no_evidence' });
    await refused(r);
    // The figures are there to look at all the same.
    expect(r.overviews).toHaveLength(2);
    expect((await w.events(r.id)).length).toBeGreaterThan(200);
  });

  it('a followed address stays complete after the venue has forgotten its trades', async () => {
    // Hours of funding, which the venue will merge into days later on.
    const trader = busy((t, d) => {
      if (d === 9) t.trade(at(d, 60), 'ETH', 'B', '3000', '1');
      if (d === 8) t.trade(at(d, 1_000), 'ETH', 'A', '3010', '1');
    });
    trader.mergedBefore = 0;
    await w.put(trader.account());
    const first = await w.result(trader.address, { follow: true });
    await right(first, trader);

    trader.now += 1_000;
    trader.trade(trader.now - 500, 'BTC', 'B', '60000', '0.01');
    trader.mergedBefore = at(1);
    await w.put(trader.account(), { keep: 3 });
    const second = await w.result(trader.address);
    expect(second.completeness, second.says).toBe('complete');
    // The merged rows took the place of the hours; both together would count twice.
    await right(second, trader, 3);
    // The first record still says what it said, to the byte.
    expect(await w.call(`/v1/records/${first.id}`)).toMatchObject({
      body: { followed: true, result: { to: first.to, events: first.events } },
    });
    expect((await w.verify(await w.file(first.id, 'csv'))).genuine).toBe(true);
  });

  /** 60 trades of the last ten hours, three in each moment, and then one more. */
  const quick = (list: 'fills' | 'twaps'): { trader: Trader; more: () => void } => {
    const trader = busy();
    const { now } = trader;
    // All the pieces of one TWAP order go one way.
    const options = list === 'twaps' ? { twap: 7 } : {};
    for (let i = 0; i < 60; i++)
      trader.trade(
        now - 10 * HOUR + Math.floor(i / 3) * 1_200_000,
        'ETH',
        list === 'twaps' || i % 2 === 0 ? 'B' : 'A',
        '3000',
        i === 0 ? '0.3' : '0.1',
        options,
      );
    const more = (): void => {
      trader.now += 1_000;
      trader.trade(trader.now - 500, 'ETH', 'B', '3000', '0.1', options);
    };
    return { trader, more };
  };
  for (const list of ['fills', 'twaps'] as const)
    it(`a followed address keeps what the venue forgets within a day, also after a third look: ${list}`, async () => {
      const { trader, more } = quick(list);
      await w.put(trader.account());
      await right(await w.result(trader.address, { follow: true }), trader);
      const held = async (): Promise<number> =>
        (await w.sql`SELECT tid FROM fills WHERE address = ${trader.address} AND NOT set_aside`).length;
      const before = await held();

      // One new trade that the list does not have yet. The list begins in the middle of the three trades of one moment.
      more();
      const account = trader.account();
      await w.put({ ...account, [list]: account[list].slice(0, -1) }, { keep: 15, looks: 3 });
      const id = await w.ask(trader.address);
      await w.heldUp();
      expect(await held()).toBe(before);
      await w.put(account, { keep: 16 });
      await w.release();
      const { result } = await w.finished(id);
      await right({ ...result!, id }, trader, 16);
      expect(await held()).toBe(before + 1);
    });

  it('if the venue ever forgot old transfers and funding: the file at the first look, or none, and never a wrong one', async () => {
    const trader = busy((t, d) => {
      if (d === 50) t.trade(at(d, 60), 'ETH', 'B', '3000', '1');
      if (d === 49) t.trade(at(d, 60), 'ETH', 'A', '3010', '1');
      if (d === 40) t.deposit(at(d, 300), '250');
    });
    await w.put(trader.account());
    await right(await w.result(trader.address, { follow: true }), trader);
    const account = trader.account();
    const short = {
      ...account,
      ledger: account.ledger.filter((l) => l.time > at(45)),
      funding: account.funding.filter((f) => f.time > at(45)),
    };
    expect([account.ledger.length - short.ledger.length, account.funding.length > short.funding.length]).toEqual([1, true]);
    // What we hold still fits, so nobody looks again, and the file is the whole one.
    await w.put(short);
    await right(await w.result(trader.address), trader);
    // Something else doesn't fit at first. Now all is read again, and what two answers lack no longer counts: the money can't add up.
    const spot = structuredClone(account.state.spotState);
    spot.balances[0].total = str(num(spot.balances[0].total) + num('1'));
    await w.put({ ...short, state: { ...account.state, spotState: spot } }, { looks: 1 });
    const id = await w.ask(trader.address);
    await w.heldUp();
    await w.put(short);
    await w.release();
    const { result } = await w.finished(id);
    if (result!.signable) await right({ ...result!, id }, trader);
    else await refused({ ...result!, id });
    // Nothing is lost by it: the next record begins without old marks.
    await right(await w.result(trader.address), trader);
    // Somebody new gets no file from the first deposit on.
    const other = busy(undefined, 60);
    const theirs = other.account();
    const r = await (async () => {
      await w.put({ ...theirs, ledger: theirs.ledger.slice(1) });
      return w.result(other.address);
    })();
    await refused(r);
  });

  it('a trade that a bad answer leaves out, and that the venue has forgotten by the next look, is not lost', async () => {
    const { trader, more } = quick('fills');
    await w.put(trader.account());
    await right(await w.result(trader.address, { follow: true }), trader);
    more();
    const account = trader.account();
    // Its list lacks the newest trade, and one from the middle.
    await w.put(
      { ...account, fills: account.fills.filter((_: unknown, i: number, all: unknown[]) => i !== all.length - 1 && i !== all.length - 12) },
      { keep: 30 },
    );
    const bad = await w.ask(trader.address);
    const aside = async (): Promise<number> => (await w.sql`SELECT tid FROM fills WHERE address = ${trader.address} AND set_aside`).length;
    await w.finished(bad);
    expect(await aside()).toBe(1);
    await w.put(account, { keep: 5 });
    await right(await w.result(trader.address), trader, 5);
    expect(await aside()).toBe(0);
  });

  it('an empty answer sets nothing aside that the venue has forgotten, and the record stays complete', async () => {
    const { trader } = quick('fills');
    await w.put(trader.account());
    await right(await w.result(trader.address, { follow: true }), trader);
    const account = trader.account();
    // Its first figures do not fit, so it looks again, and in the next look the list of trades is empty.
    const spot = structuredClone(account.state.spotState);
    spot.balances[0].total = str(num(spot.balances[0].total) + num('1'));
    await w.put({ ...account, state: { ...account.state, spotState: spot } }, { keep: 7, looks: 1 });
    const id = await w.ask(trader.address);
    await w.heldUp();
    await w.put({ ...account, fills: [] }, { looks: 1 });
    await w.release();
    await w.heldUp();
    await w.put(account, { keep: 7 });
    await w.release();
    const { result } = await w.finished(id);
    await right({ ...result!, id }, trader, 7);
  });

  it.each([
    ['in the middle', at(20, 31)],
    ['newer than all there is', at(1, 41)],
  ])('a trade that never happened, %s, does not count once two answers lack it, and nothing is deleted', async (_, t) => {
    const trader = busy();
    await w.put(trader.account());
    await right(await w.result(trader.address), trader);
    // As if it had come from a bad answer: one of theirs once more, with another number.
    await w.sql`INSERT INTO fills SELECT address, tid + 1000000, side, ord + 1000000, ${t}::bigint, coin, px, sz, start_position, dir,
      closed_pnl, fee, app_fee, fee_token, crossed, liquidated, hash, oid, twap_id, app, unlisted_since, set_aside
      FROM fills WHERE address = ${trader.address} AND time_ms = ${at(20, 30)}`;
    const count = async (): Promise<string[]> =>
      (await w.sql`SELECT set_aside::text AS aside FROM fills WHERE address = ${trader.address} ORDER BY set_aside DESC LIMIT 2`).map(
        (x) => x.aside,
      );
    for (let n = 0; n < 2; n++) {
      await right(await w.result(trader.address), trader);
      expect(await count()).toEqual(['true', 'false']);
    }
  });

  it('a way into staking and back that the list lacks for good is found, also when the first answer of the history of staking is empty', async () => {
    const trader = busy((t, d) => {
      if (d === 9) t.trade(at(d, 60), SPOT, 'B', '20', '10').stake(at(d, 70), '9').unstake(at(d, 72), '9');
    });
    const account = trader.account();
    account.ledger = account.ledger.filter((l) => l.delta.type !== 'cStakingTransfer');
    await w.put(account, { noStakes: 1 });
    const r = await w.result(trader.address);
    // It can begin after that. It can't be the whole of it.
    expect(r.signable && r.completeness === 'complete', r.says).toBe(false);
  });

  it('coins into staking and back that one answer lacks stay, and so does the right file', async () => {
    const make = (): Trader =>
      busy((t, d) => {
        if (d === 9) t.trade(at(d, 60), SPOT, 'B', '20', '10').stake(at(d, 70), '9').unstake(at(d, 80), '9');
      });
    const trader = make();
    await w.put(trader.account());
    await right(await w.result(trader.address), trader);
    const bad = trader.account();
    bad.ledger = bad.ledger.filter((l) => l.delta.type !== 'cStakingTransfer');
    // And a trade is missing as well, so that all of it is read again.
    bad.fills.splice(5, 1);
    await w.put(bad);
    const staked = async (): Promise<number> =>
      (await w.sql`SELECT entry FROM ledger_updates WHERE address = ${trader.address} AND type = 'cStakingTransfer'`).length;
    await w.finished(await w.ask(trader.address));
    expect(await staked()).toBe(2);
    await w.put(trader.account());
    await right(await w.result(trader.address), trader);
    expect(await staked()).toBe(2);
  });
});

describe('pages, and trades of one moment', () => {
  /** 40 trades, 26 of them in the same millisecond, and three transfers in one transaction. */
  const inOneMoment = (n: number): Trader => {
    const trader = new Trader(`77${n}`).deposit(at(3, 1), '100000');
    for (let i = 0; i < 40; i++)
      trader.trade(at(2) + (i < 5 ? i : i > 30 ? i : 5), 'BTC', i % 4 === 3 ? 'A' : 'B', `${60_000 + i}`, '0.01');
    return trader.send(at(2, 50), 'USDC', '10', '10', 3);
  };

  it('many trades in one millisecond, cut by a page boundary at every possible place', async () => {
    for (const page of [27, 28, 29, 30, 31, 33, 40, 41]) {
      const trader = inOneMoment(page);
      const r = await judged(trader, { page });
      expect(r.completeness, `page of ${page} ${r.says}`).toBe('complete');
      expect(amountOf(r, 'USDC', 'paid_out')).toBe('-30');
      await right(r, trader);
    }
  });

  it('more trades in one millisecond than a page holds: seen as missing, not passed over', async () => {
    const trader = new Trader('78').deposit(at(3, 1), '100000');
    for (let i = 0; i < 40; i++) trader.trade(at(2) + (i < 5 ? i : i > 30 ? i : 5), 'BTC', 'B', `${60_000 + i}`, '0.01');
    const r = await judged(trader, { page: 10 });
    expect(r).toMatchObject({ completeness: 'no_match', problem: { market: 'BTC' } });
    await refused(r);
  });

  it('trades of one millisecond from two lists, in whatever order the venue gives them', async () => {
    // A piece of a TWAP order opens, a stop closes, and then it goes the other way round.
    const moment = at(2, 5);
    const trader = new Trader('79')
      .deposit(at(3, 1), '100000')
      .trade(moment, 'BTC', 'B', '60000', '0.01', { twap: 1 })
      .trade(moment, 'BTC', 'A', '60001', '0.01')
      .trade(moment, 'BTC', 'B', '60002', '0.02')
      .trade(moment, 'BTC', 'A', '60003', '0.01')
      .trade(moment, 'BTC', 'B', '60004', '0.01');
    trader.fills.reverse();
    const r = await judged(trader);
    await right(r, trader);
  });

  it('the venue is ahead of our clock: its time decides where reading ends', async () => {
    // Two hours into a day that has not begun here, so the record ends at a midnight that has not come here either.
    const trader = new Trader('80', at(-1) + 2 * HOUR).deposit(at(3, 1), '10000');
    for (let i = 0; i < 12; i++) trader.trade(at(-1) - 20 * 60_000 + i * 60_000, 'BTC', i % 2 === 0 ? 'B' : 'A', `${60_000 + i}`, '0.01');
    await right(await judged(trader, { page: 5 }), trader);
  });

  it('the venue refuses, slows down and answers nonsense: the record waits and comes out right', async () => {
    const trader = busy(undefined, 20);
    await right(await judged(trader, { page: 30, refuse: 2, garbage: 1 }), trader);
  });
});

it('the figures that are not proven are the ones the venue lists', async () => {
  const trader = busy(undefined, 10);
  // The last one before the end. In the first hour of a day the record ends a day earlier, and a trade missing after the end is another matter.
  const last = trader.fills.findLastIndex((f) => f.time < endOf(trader.now));
  trader.fills.splice(last, 1);
  const r = await judged(trader);
  await refused(r);
  expect(amountOf(r, 'USDC', 'paid_in')).toBe('10000');
  // What was there at the end is the venue's own count, and what was there at the start nobody says.
  const end = endOf(trader.now);
  const real = trader.books.reduce((sum, b) => (b.t < end ? sum + b.amount : sum), trader.costAt(end));
  expect(Number(amountOf(r, 'USDC', 'end'))).toBeCloseTo(Number(real) / 1e12, 5);
  expect(amountOf(r, 'USDC', 'start')).toBeNull();
  const appFees = trader.truth.reduce((sum, e) => (e.kind === 'trade' && e.t < end ? sum + e.appFee : sum), 0n);
  expect(num(amountOf(r, 'USDC', 'perps_app_fees')!)).toBe(-appFees);
});
