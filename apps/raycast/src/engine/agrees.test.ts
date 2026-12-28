/** The answers in Raycast against the app's own, for the same account. Two readings that never saw each other have to say the same. */
import { describe, expect, it, vi } from 'vitest';
import { HURT_ACCOUNTS } from '../../../customer/src/features/trade/risk/__fixtures__/hurt-accounts';
import { hurtFixture } from '../../../customer/src/features/trade/risk/__fixtures__/hurt-fixture';
import type { HurtAccount } from '../../../customer/src/features/trade/risk/hurt';
import { dangersOf } from '../../../customer/src/next/live/risk/dangers';
import { ownOf } from '../../../customer/src/next/live/risk/own.testkit';
import type { Reading } from '../../../customer/src/next/night';
import { factsOf } from '../../../customer/src/next/night/facts';
import { judge } from '../../../customer/src/next/night/judge';
import { Exchange, KINDS, NOW, random } from '../../../customer/src/next/night/storm.testkit';
import { DAY, maintenance, mul, parse, type Rules } from '../../../customer/src/next/night/sums';
import { aroundOf } from './account';
import { tell } from './tell';

vi.stubGlobal('window', new EventTarget());
const { walkOf } = await import('../../../customer/src/next/live/risk/walk');

/** A recorded account the way anybody can read it. */
function publicOf(name: keyof typeof HURT_ACCOUNTS): { reading: Reading; app: HurtAccount } {
  const app = hurtFixture(name);
  const coin = (symbol: string) => symbol.replace(/-PERP$/, '');
  const list = (id: string) => (id.includes(':') ? id.split(':')[0]! : '');
  const rules = new Map(
    app.positions.map(({ symbol }): [string, Rules] => {
      const market = app.markets!.find((one) => one.symbol === symbol)!;
      const tiers = market.marginTiers!;
      if (!tiers.known) throw new Error(`${symbol} has no tiers`);
      return [
        coin(symbol),
        {
          coin: coin(symbol),
          sizeDecimals: 6 - (market.tickSize.split('.')[1]?.length ?? 0),
          steps: tiers.value.map(({ fromNotional, maxLeverageBps }) => ({
            from: parse(fromNotional),
            maxLeverage: maxLeverageBps / 10_000,
          })),
          ownMarginOnly: false,
          takerRate: parse('0.00045'),
          kind: null,
          money: 'USDC',
        },
      ];
    }),
  );
  const held = app.positions.map((one) => {
    const [size, mark, profit] = [parse(one.size), parse(one.markPrice), parse(one.unrealisedPnl)];
    const own = one.marginMode === 'isolated';
    return {
      coin: coin(one.symbol),
      side: one.side,
      size,
      value: mul(size, mark),
      profit,
      margin: own ? parse(one.margin) + profit : parse(one.margin),
      marginOwn: own,
      leverage: one.leverageBps / 10_000,
      forcedClose: one.liquidationPrice.known ? parse(one.liquidationPrice.value) : null,
    };
  });
  const unified = app.mode === 'unified';
  const shared = held.filter((one) => !one.marginOwn && (unified || list(one.coin) === ''));
  const needs = shared.reduce((all, one) => all + maintenance(rules.get(one.coin)!, one.value), 0n);
  const apart = held.filter((one) => one.marginOwn).reduce((all, one) => all + one.margin, 0n);
  const behind = parse(app.crossAvailable!) + needs;
  const profit = held.reduce((all, one) => all + one.profit, 0n);
  const mark = (id: string) => {
    const one = app.positions.find(({ symbol }) => coin(symbol) === id);
    return one ? parse(one.markPrice) : null;
  };
  return {
    app,
    reading: {
      account: {
        atMs: NOW,
        places: [...new Set(['', ...held.map((one) => list(one.coin))])].map((name) => ({
          list: name,
          equity: name === '' && !unified ? behind : 0n,
          positions: held.filter((one) => list(one.coin) === name),
        })),
        orders: [],
        slicedOrders: [],
        dollarsAtMs: NOW,
        terms: {
          role: 'person',
          marginMode: unified ? 'one for all' : 'by list',
          tradingKeys: [],
          dollars: unified ? behind + apart - profit : 0n,
          loans: 0n,
          subAccountsInUse: 0,
          fullMarkets: [],
        },
      },
      look: {
        now: NOW,
        market: (id) => rules.get(id) ?? null,
        live: (id) => ({ mark: mark(id)!, index: mark(id)!, funding: 0n, change: null }),
        mark,
      },
      pricedAt: () => NOW,
      book: (id) => ({
        coin: id,
        atMs: NOW,
        bids: [{ price: mark(id)!, size: parse('1000000') }],
        asks: [{ price: mark(id)!, size: parse('1000000') }],
      }),
    },
  };
}

describe('what can hurt me', () => {
  for (const name of Object.keys(HURT_ACCOUNTS) as (keyof typeof HURT_ACCOUNTS)[])
    it(`says the same as the app: ${name}`, () => {
      const { reading, app } = publicOf(name);
      const facts = factsOf({ ...reading, until: NOW + DAY, known: new Set() });
      const mine = aroundOf(reading, facts);
      // What only the app knows is the same on both sides here: the account itself is what is compared.
      const { hurt } = tell(reading);
      for (const line of hurt.lines) expect(line).not.toMatch(/≈|equity|liquidation|funding|0%\./i);
      expect(hurt.list).toEqual(dangersOf({ ...mine, account: { ...app, orders: [], protections: null } }));
    });
});

/** The app leaves out an order book that doesn't hold the whole position, and then judges the rest without it. */
const bookIsShort = (x: Exchange) => x.held.some(({ book, size }) => book.reduce((all, [, one]) => all + one, 0) < Math.abs(size));
const OTHER_LIST = /^I couldn’t read the money behind your/;
/** The same trades in another order are the same sentence. */
const bare = (line: string) => line.replace(/ (?:One more thing is|\d+ more things are) missing\.$/, '').split(/[ ,]+/).sort().join(' '); // prettier-ignore
/** Shared worst-day / 10%-fallback unprotected-trade sentence (same helper as Home, desk, and search line). */
const SHARED_UNPROTECTED =
  /^(?:Your .+ trade has no auto-(?:sell|close)(?:; (?:this year’s worst|a 10%) (?:drop|rise) would cost .+\. Want one\?|(?: on drops| if .+ rises)\. What a bad move would cost)|.+ auto-(?:sell|close) (?:comes after liquidation|only covers .+)\. (?:Its worst day this year|A 10% (?:fall|rise)|What (?:a bad move|the rest) would cost))/;

const valueOf = (x: Exchange) => x.held.reduce((all, { size, mark }) => all + Math.abs(size) * mark, 0);
const stopsOf = (x: Exchange) => {
  const facts = factsOf({ ...x.reading(), until: NOW + DAY, known: new Set() });
  return -Number(judge(facts).answer.worth.hit);
};
/** The search takes the first sentence. */
const firstOf = (line: string) => line.split(/[.!?](?:\s|$)/)[0]!;

describe('am I safe', () => {
  for (const kind of KINDS)
    it(`says the same as the app: ${kind}`, () => {
      const seen = { yes: 0, no: 0, 'cant tell': 0 };
      const wrong: unknown[] = [];
      let staked = 0;
      for (let i = 0; i < 200; i += 1) {
        const x = random(kind);
        const { safe, hurt } = tell(x.reading(), ['run by another account']);
        // The night adds the stops up by itself, without fees. The two sums never saw each other.
        const said = /drops by about \$([\d,.]+) from here/.exec(safe.words)?.[1];
        if (said !== undefined) {
          const [mine, hit] = [Number(said.replace(/,/g, '')), stopsOf(x)];
          if (mine < hit || mine > hit * 1.0001 + valueOf(x) * 0.0006 + 1) wrong.push({ i, mine, hit });
          staked += 1;
        }
        const app = walkOf(ownOf(x));
        // The app doesn't read the money of a list somebody else runs. Everybody can, so here such an account gets an answer.
        if (OTHER_LIST.test(app.line) && x.held.some(({ id, shared }) => shared && id.includes(':'))) continue;
        seen[safe.is] += 1;
        const same = bare(firstOf(app.line)) === bare(safe.why);
        // Unprotected trades share the exact same worst-day / 10%-fallback sentence across Home, desk, search line, and Raycast.
        const sharedUnprotected = safe.is === 'no' && SHARED_UNPROTECTED.test(safe.why);
        // A trade without a whole stop is a no here, also where nobody can close it by force: ⌘K in the app puts it first in the same way.
        const danger = safe.is === 'no' && (hurt.list.some(({ words }) => firstOf(words) === safe.why) || sharedUnprotected);
        const right =
          app.is === 'go'
            ? safe.is === 'yes' || danger
            : app.is === 'not yet'
              ? safe.is === 'no' && (same || sharedUnprotected || bookIsShort(x))
              : (safe.is === 'cant tell' && (same || bookIsShort(x))) || danger;
        if (!right) wrong.push({ i, safe, app });
      }
      expect(wrong).toEqual([]);
      expect(Math.min(seen.yes, seen.no, staked)).toBeGreaterThan(0);
    });

  it('uses the exact same unprotected-trade sentence as Home, desk, and search line (with and without daily history)', () => {
    const x = new Exchange('person');
    x.cash[''] = 4190;
    x.held = [
      { id: 'BTC', size: 0.16243333, mark: 90000, entry: 90000, leverage: 10, shared: true, own: 0, funding: 0, book: [[89999, 50]] },
    ];
    const reading = x.reading();
    const withHistory = tell(reading, [], { 'BTC-PERP': { down: '0.1402', up: '0.185' } });
    expect(withHistory.safe.is).toBe('no');
    expect(withHistory.safe.why).toBe('Your BTC trade has no auto-sell; this year’s worst drop would cost $2,050. Want one?');

    const withoutHistory = tell(reading);
    expect(withoutHistory.safe.is).toBe('no');
    expect(withoutHistory.safe.why).toBe('Your BTC trade has no auto-sell; a 10% drop would cost $1,462. Want one?');
  });

  // Catches: Raycast offering a different stop price than the app on shared money with BTC and ETH longs, or still saying "No" once both are set.
  it('offers the exact same shared-money stop prices as the app for BTC and ETH longs, and says yes once both are set', () => {
    const x = new Exchange('person');
    x.hours = 24;
    x.cash[''] = 38;
    x.held = [
      { id: 'BTC', size: 1, mark: 100, entry: 100, leverage: 10, shared: true, own: 0, funding: 0, book: [[99.99, 20]] },
      { id: 'ETH', size: 1, mark: 100, entry: 100, leverage: 10, shared: true, own: 0, funding: 0, book: [[99.99, 20]] },
    ];
    const worstDay = { 'BTC-PERP': { down: '0.21', up: '0.20' }, 'ETH-PERP': { down: '0.22', up: '0.20' } };

    const appBefore = walkOf(ownOf(x), worstDay);
    const rayBefore = tell(x.reading(), [], worstDay);
    // ETH has the larger worst-day cost ($22 vs $21), so Raycast names ETH first with the exact same joint stop as the app.
    const ethStop = appBefore.stops?.['ETH-PERP'];
    expect(ethStop).toBeDefined();
    expect(rayBefore.safe.is).toBe('no');
    expect(rayBefore.safe.market).toBe('ETH');
    expect(rayBefore.safe.todo).toContain(`at ${ethStop}.`);

    // Set ETH stop -> Raycast offers the exact same updated BTC stop as the app.
    x.stops = [
      { id: 'ETH', at: Number(ethStop), size: 0, whole: true, worst: Number(ethStop) * 0.9, type: 'market', time: 1, target: null },
    ];
    const appMid = walkOf(ownOf(x), worstDay);
    const rayMid = tell(x.reading(), [], worstDay);
    const btcStop = appMid.stops?.['BTC-PERP'];
    expect(btcStop).toBeDefined();
    expect(rayMid.safe.is).toBe('no');
    expect(rayMid.safe.market).toBe('BTC');
    expect(rayMid.safe.todo).toContain(`at ${btcStop}.`);

    // Set BTC stop -> both the app and Raycast say yes.
    x.stops.push({
      id: 'BTC',
      at: Number(btcStop),
      size: 0,
      whole: true,
      worst: Number(btcStop) * 0.9,
      type: 'market',
      time: 2,
      target: null,
    });
    expect(walkOf(ownOf(x), worstDay).is).toBe('go');
    expect(tell(x.reading(), [], worstDay).safe.is).toBe('yes');
  });

  // Catches: main-list equity ($100) capping a cross position backed by a second list's own $5,000 margin pool.
  it('caps a second-list cross position by its own list equity, never by the main list', () => {
    const x = new Exchange('person');
    x.cash[''] = 100;
    x.cash['xyz'] = 5000;
    x.held = [{ id: 'xyz:NVDA', size: 100, mark: 180, entry: 180, leverage: 10, shared: true, own: 0, funding: 0, book: [[179.9, 500]] }];
    const result = tell(x.reading());
    expect(result.safe.is).toBe('no');
    expect(result.safe.why).toBe('Your NVDA trade has no auto-sell; a 10% drop would cost $1,800. Want one?');
  });

  // Catches: "up to $1,000" for a trade that can lose 850, because the 150 behind the isolated one were counted behind it as well.
  it('caps a cross trade on one balance by what the isolated ones leave: 1,000 − 150 = 850', () => {
    const held = { leverage: 10, funding: 0, mark: 100, size: 200, book: [[99.99, 5000]] as [number, number][] };
    const cost = (cash: number, isolated: string | null) => {
      const x = new Exchange('one for all');
      x.cash['USDC'] = cash;
      x.held = [{ ...held, id: 'BTC', entry: 100, shared: true, own: 0 }];
      // 200 put in and 50 of that lost: 150 can still go
      if (isolated) x.held.push({ ...held, id: isolated, entry: 100.25, shared: false, own: 200 });
      const reading = x.reading();
      // With a loan nobody can work out the forced close, so the money behind it is the only end.
      const lent = { ...reading, account: { ...reading.account, terms: { ...reading.account.terms, loans: 1n } } };
      return tell(lent, [], null, 'BTC-PERP').safe.why;
    };
    const says = (sum: string) => `Your BTC trade has no auto-sell; a 10% drop would cost ${sum}. Want one?`;
    // the worth of all of it is what is shared and 150 beside it: 1,000, then 5,000
    expect(cost(850, 'ETH')).toBe(says('up to $850'));
    expect(cost(850, 'xyz:NVDA')).toBe(says('up to $850'));
    expect(cost(4850, 'ETH')).toBe(says('$2,000'));
    expect(cost(1000, null)).toBe(says('up to $1,000'));
    // it stands on USDT, so nothing of it lies in these dollars
    expect(cost(1000, 'cash:TSLA')).toBe(says('up to $1,000'));
  });

  // Catches: a yes that stands on something nobody read.
  it('is never a yes while a part of the account wasn’t read', () => {
    const x = new Exchange('person');
    x.cash[''] = 20;
    x.held = [{ id: 'BTC', size: 1, mark: 100, entry: 100, leverage: 10, shared: true, own: 0, funding: 0, book: [[99.99, 20]] }];
    x.stops = [{ id: 'BTC', at: 95, size: 0, whole: true, worst: 85.5, type: 'market', time: 1, target: null }];
    const reading = x.reading();
    expect(tell(reading).safe.is).toBe('yes');
    const { account } = reading;
    const unread: [string, Reading][] = [
      ['kind of margin', { ...reading, account: { ...account, terms: { ...account.terms, marginMode: null } } }],
      ['trading keys', { ...reading, account: { ...account, terms: { ...account.terms, tradingKeys: null } } }],
      ['role', { ...reading, account: { ...account, terms: { ...account.terms, role: null } } }],
      ['loans', { ...reading, account: { ...account, terms: { ...account.terms, loans: null } } }],
      ['sub-accounts', { ...reading, account: { ...account, terms: { ...account.terms, subAccountsInUse: null } } }],
      ['order book', { ...reading, book: () => null }],
      ['price', { ...reading, pricedAt: () => null }],
      ['rules', { ...reading, look: { ...reading.look, market: () => null } }],
      ['old', { ...reading, account: { ...account, atMs: NOW - 10 * 60_000 } }],
    ];
    expect(unread.map(([what, one]) => [what, tell(one).safe.is])).toEqual(unread.map(([what]) => [what, 'cant tell']));
  });
});
