/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { describe, expect, it } from 'vitest';
import { neverForgotten, type Piece } from '../../src/domain/forgotten.js';
import { forgottenBy, takeBack } from '../../src/store/load.js';
import { readBeginnings, readNewFills, readNewFunding, readNewLedger, type Reach } from '../../src/venue/read.js';
import { MemoryDb } from '../sim/memory-db.js';
import { assess } from '../support/assess.js';
import { DAY, Trader, type Account } from '../support/trader.js';

/** What one bad answer may do to what we hold: nothing. Two of them only when they lie some minutes apart, and even then nothing is deleted. */
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const MINUTE = 60_000;
const person = (): Account =>
  new Trader('5a01')
    .deposit(at(9, 1), '10000')
    .trade(at(8, 5), 'BTC', 'B', '60000', '0.1')
    .toVault(at(7, 1), '500')
    .fromVault(at(6, 1), '500')
    .trade(at(5, 5), 'BTC', 'A', '60100', '0.1')
    .deposit(at(4, 1), '100')
    .account();

describe.each(['ledger_updates', 'fills'] as const)('rows of %s that an answer lacks', (table) => {
  const world = async () => {
    let now = 1_000_000;
    const db = new MemoryDb(() => now);
    const whole = person();
    let answer: Account = whole;
    const venue: any = {
      info: async ({ type, startTime }: { type: string; startTime: number }) =>
        (type === 'userNonFundingLedgerUpdates' ? answer.ledger : type === 'userFillsByTime' ? answer.fills : []).filter(
          (row) => row.time >= startTime,
        ),
    };
    const read = async (reach: Reach): Promise<number> => {
      await readNewLedger(db.sql, { venue, address: whole.address, until: Infinity, reach });
      await readNewFills(db.sql, { venue, address: whole.address, until: Infinity, reach });
      expect(db.all(table)).toHaveLength(whole[table === 'fills' ? 'fills' : 'ledger'].length);
      return db.all(table).filter((row) => row.set_aside === true).length;
    };
    const look: Reach = { overlap: Infinity, apartMs: 2 * MINUTE };
    const bad: Account = {
      ...whole,
      ledger: whole.ledger.filter((l) => !l.delta.type.startsWith('vault')),
      fills: whole.fills.slice(0, 1),
    };
    expect(await read(look)).toBe(0);
    return {
      read: () => read(look),
      later: (ms: number) => void (now += ms),
      says: (a: 'bad' | 'whole') => void (answer = a === 'bad' ? bad : whole),
      db,
      whole,
    };
  };
  const lacking = table === 'fills' ? 1 : 2;

  it('count on after one answer, and after two of the same moment', async () => {
    const { read, later, says } = await world();
    says('bad');
    expect(await read()).toBe(0);
    later(1_000);
    expect(await read()).toBe(0);
  });
  it('do not count after a second one some minutes later, come back with the next good answer, and are never deleted', async () => {
    const { read, later, says } = await world();
    says('bad');
    await read();
    later(3 * MINUTE);
    expect(await read()).toBe(lacking);
    says('whole');
    expect(await read()).toBe(0);
    // From here on it is as if nobody had ever lacked them.
    says('bad');
    expect(await read()).toBe(0);
  });
  it('get another chance with every new record', async () => {
    const { read, later, says, db, whole } = await world();
    says('bad');
    await read();
    later(3 * MINUTE);
    await read();
    await takeBack(db.sql, whole.address);
    expect(db.all(table).filter((row) => row.set_aside === true)).toHaveLength(0);
  });
});

it('a coin that the balances lack, in a record that starts later: the coins are named, so that a second answer has to have the same', async () => {
  const trader = new Trader('5a02')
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
  // With the coin there is no moment at which only USDC was held.
  expect((await assess(account, null)).verdict.signable).toBe(false);
  account.state.spotState.balances = account.state.spotState.balances.filter((b: { coin: string }) => b.coin !== 'JUNK');
  const { verdict } = await assess(account, null);
  expect([verdict.signable, verdict.coins]).toEqual([true, JSON.stringify([`JUNK ${-7n * 10n ** 18n}`])]);
});

describe('the venue has forgotten some trades of the moment where its list begins', () => {
  const piece = (before: number, after: number, coin = 'BTC'): Piece => ({ coin, before: BigInt(before), after: BigInt(after) });
  it.each<[string, Piece[], Piece[], number]>([
    ['two that lead to the listed ones, in any order', [piece(3, 4), piece(2, 3)], [piece(1, 2), piece(0, 1)], 0],
    ['a doubled row of the first one', [piece(0, 1)], [piece(0, 1)], 1],
    ['a doubled row of the first one, and more in that moment', [piece(1, 2), piece(0, 1)], [piece(0, 1)], 1],
    ['bought, sold and bought again', [piece(3, 2), piece(2, 3)], [piece(2, 3)], 0],
    ['bought and sold, and only the last one listed', [piece(2, 3)], [piece(3, 2), piece(2, 3)], 0],
    ['one that never happened, among forgotten ones', [piece(2, 3)], [piece(1, 2), piece(7, 9)], 1],
    ['nothing of that market is listed there', [piece(2, 3, 'ETH')], [piece(1, 2)], 0],
  ])('%s', (_, listed, ours, wrong) => {
    expect(neverForgotten(listed, ours)).toHaveLength(wrong);
  });
});

describe('what the venue has forgotten, and what it never had', () => {
  /** A person of whom we have read everything, and a venue whose lists we can change. */
  const known = async (page = Infinity) => {
    let now = 1_000_000;
    const db = new MemoryDb(() => now);
    const whole = new Trader('5a03')
      .deposit(at(9, 1), '10000')
      .trade(at(8, 5), 'BTC', 'B', '60000', '0.1')
      .trade(at(7, 5), 'BTC', 'A', '60100', '0.1')
      .trade(at(3, 5), 'BTC', 'B', '60000', '0.1')
      .trade(at(3, 90), 'BTC', 'A', '60100', '0.1')
      .account();
    /** What the next answers are: the list, or something else made of it. Then the list again. */
    const next: ((rows: any[]) => any[])[] = [];
    let list = whole;
    const venue: any = {
      info: async ({ type, startTime }: { type: string; startTime: number }) => {
        const rows = { userFillsByTime: list.fills, userTwapSliceFillsByTime: [], userFunding: list.funding }[type] ?? list.ledger;
        const answer = rows.filter((row: any) => row.time >= startTime).slice(0, page);
        const is = { userFillsByTime: 'fills', userFunding: 'funding' }[type];
        return is === lists ? (next.shift() ?? ((x) => x))(answer) : answer;
      },
    };
    let lists: 'fills' | 'funding' = 'fills';
    const look: Reach = { overlap: Infinity, apartMs: 2 * MINUTE };
    const read = async (reach = look): Promise<void> => {
      await readNewFills(db.sql, { venue, address: whole.address, until: Infinity, reach });
      await readNewFunding(db.sql, { venue, address: whole.address, until: Infinity, reach });
    };
    const state = (table: 'fills' | 'funding'): string[] =>
      db
        .all(table)
        .sort((a, b) => Number(a.time_ms) - Number(b.time_ms))
        .map((r) => (r.set_aside ? 'aside' : r.unlisted_since === null ? 'counts' : 'open'));
    return {
      db,
      venue,
      whole,
      next,
      read,
      state,
      of: (name: 'fills' | 'funding') => void (lists = name),
      forget: (n: number) => void (list = { ...whole, fills: whole.fills.slice(n) }),
      later: (ms: number) => void (now += ms),
    };
  };
  const nothing = (): any[] => [];

  it('two empty answers say nothing about trades from before the beginning of the list', async () => {
    const { read, venue, db, whole, next, state, forget, later } = await known();
    await read();
    forget(2);
    await readBeginnings(db.sql, venue, whole.address);
    for (let n = 0; n < 2; n++) {
      next.push(nothing);
      await read();
      later(3 * MINUTE);
    }
    // Of the listed ones the first is where the list begins, and there only the pieces that do not lead to it could be wrong.
    expect(state('fills')).toEqual(['counts', 'counts', 'counts', 'aside']);
    await read();
    expect(state('fills')).toEqual(['counts', 'counts', 'counts', 'counts']);
  });
  it('one answer that lacks a trade leaves it open, and a new record clears that', async () => {
    const { read, db, whole, next, state } = await known();
    await read();
    next.push((rows) => rows.filter((_, i) => i !== 2));
    await read();
    expect(state('fills')).toEqual(['counts', 'counts', 'open', 'counts']);
    await takeBack(db.sql, whole.address);
    expect(state('fills')).toEqual(['counts', 'counts', 'counts', 'counts']);
    expect(db.all('fills').every((r) => r.unlisted_since === null)).toBe(true);
  });
  it('a payment of funding that never happened, older than all there is, goes after a second answer some minutes later', async () => {
    const { read, next, state, of, later, whole } = await known();
    of('funding');
    next.push((rows) => [{ ...rows[0], time: at(9, 60) + 50 }, ...rows]);
    await read({ overlap: 0, apartMs: null });
    const all = whole.funding.length;
    expect(state('funding')).toHaveLength(all + 1);
    await read();
    expect(state('funding')[0]).toBe('open');
    later(3 * MINUTE);
    await read();
    expect(state('funding')[0]).toBe('aside');
    expect(state('funding').filter((s) => s === 'counts')).toHaveLength(all);
  });
  it('a trade that never happened, later than the end of its page, does not make us step over real ones', async () => {
    const { read, next, whole, db } = await known(2);
    // The first page ends at the second trade. This one says that it ends after the third.
    next.push((rows) => [...rows, { ...rows[1], tid: 77, time: at(3, 60) }]);
    await read({ overlap: 0, apartMs: null });
    const ours = new Set(db.all('fills').map((r) => String(r.tid)));
    expect(whole.fills.filter((f) => !ours.has(String(f.tid)))).toEqual([]);
  });
  it('of an address nobody has read before, nothing can have been forgotten', async () => {
    const { venue, db, whole } = await known();
    const events = whole.fills.map(
      (f) => ({ kind: 'fill', t: f.time, tid: f.tid, buy: f.side === 'B', coin: f.coin, twapId: null }) as never,
    );
    const isOld = forgottenBy([await readBeginnings(db.sql, venue, whole.address)], events);
    expect(events.filter(isOld!)).toEqual([]);
  });
  it('an empty answer bears out nothing about where a list begins', async () => {
    const { read, venue, db, whole, forget, next } = await known();
    await read();
    forget(2);
    const good = await readBeginnings(db.sql, venue, whole.address);
    next.push(nothing);
    const empty = await readBeginnings(db.sql, venue, whole.address);
    const events = whole.fills.map(
      (f) => ({ kind: 'fill', t: f.time, tid: f.tid, buy: f.side === 'B', coin: f.coin, twapId: null }) as never,
    );
    expect(forgottenBy([good, empty], events)).toBeNull();
    expect(events.filter(forgottenBy([good, good], events)!)).toHaveLength(2);
  });
});
