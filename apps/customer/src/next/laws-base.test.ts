// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Account, Change, Dec, Draft, Holding, Known, Live, Market, Plug, Position, Quote, WhatIf } from './plug.ts';
import { add, sub } from './base/dec.ts';
import { shelf } from './base/command/markets.ts';
import { Mine, shelfOf } from './base/command/mine.ts';
import { find, type Seen } from './base/command/rows.ts';
import { answer, reckon } from './base/command/typed.ts';
import { amountOf, answered, describe as describeDraft, meaning } from './base/command/words.ts';
import { NOT_YET, sameKnown, still } from './base/known.ts';
import { liquidationOf } from './base/liquidation.ts';
import { exactGain, madeBy, madeUntil, shareOf } from './base/made.ts';
import { backFrom, behind, doorBefore, hrefOf, isOwn, signInAt, visitAt } from './places.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const fixed = <T>(value: T): Live<T> => still({ is: 'known', value, at: 1_000 });

const change = (over: Partial<Change> = {}): Change => ({
  from: '1000',
  to: '1000',
  deposits: '0',
  withdrawals: '0',
  trading: '0',
  coins: '0',
  funding: '0',
  fees: '0',
  ...over,
});

const ETH_SPOT: Market = {
  id: 'ETH-USDC',
  base: 'ETH',
  quote: 'USDC',
  name: 'Ethereum',
  kind: 'spot',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: null,
  sizeStep: '0.001',
  priceStep: () => '0.1',
  minValue: '10',
};
const ETH_PERP: Market = {
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  name: 'Ethereum',
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 50,
  sizeStep: '0.001',
  priceStep: () => '0.1',
  minValue: '10',
};
const BTC_PERP: Market = {
  id: 'BTC-PERP',
  base: 'BTC',
  quote: 'USDC',
  name: 'Bitcoin',
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 50,
  sizeStep: '0.0001',
  priceStep: () => '1',
  minValue: '10',
};
const OIL_PERP: Market = {
  id: 'CL-PERP',
  base: 'CL',
  quote: 'USDC',
  name: 'CL',
  kind: 'perp',
  group: 'commodity',
  open: true,
  closed: null,
  maxLeverage: 20,
  sizeStep: '0.1',
  priceStep: () => '0.01',
  minValue: '10',
};

function seenFor(
  markets: readonly Market[],
  over: {
    positions?: readonly Position[];
    quotes?: Readonly<Record<string, Quote>>;
    account?: Account;
    whatIf?: Plug['whatIf'];
    holdings?: Live<readonly Holding[]>;
    owns?: true;
    here?: string | null;
  } = {},
): Seen {
  const quotes = over.quotes ?? {};
  const plug = partial<Plug>({
    mode: 'test',
    markets: fixed(markets),
    positions: fixed(over.positions ?? []),
    holdings: over.holdings ?? fixed([]),
    orders: fixed([]),
    trades: fixed([]),
    dangers: fixed([]),
    watchlist: { ...fixed([]), set: () => undefined },
    quotes: fixed(quotes),
    account: fixed(over.account ?? partial<Account>({ equity: '10000', free: '8000', everything: '10000' })),
    who: fixed({ as: 'person', name: 'Tester', blocked: null }),
    quote: (id) => (quotes[id] ? fixed(quotes[id]!) : NOT_YET),
    book: () => fixed({ bids: [], asks: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    whatIf:
      over.whatIf ??
      (() => ({
        equity: '10000',
        openProfit: '0',
        free: '8000',
        positions: [],
      })),
  });
  return {
    plug,
    host: {
      here: () => over.here ?? null,
      open: () => undefined,
      ...(over.owns ? { owns: true as const } : {}),
    },
    mine: new Mine(shelfOf(plug), () => 1_700_000_000_000),
    here: over.here ?? null,
    volume: new Map(markets.map((m, i) => [m.id, 1_000_000 - i])),
    now: () => 1_700_000_000_000,
    places: () => [],
    undo: () => null,
  };
}

describe('base/made invariants (#17624, #18253)', () => {
  // Catches: the desk's 24h day ignoring coins beside dollars so buying a coin reads as a loss of its whole cost (#17624).
  it('madeBy counts coins beside trading, funding and fees, ignores deposits/withdrawals, and rounds half-up', () => {
    expect(
      madeBy(
        change({
          from: '10000',
          to: '15075.5',
          deposits: '5000',
          withdrawals: '-100',
          trading: '50',
          coins: '130.505',
          funding: '-3',
          fees: '-2.005',
        }),
      ),
    ).toBe('175.5');
    // Half-cent rounds half-up away from zero, never IEEE-754 half-to-even.
    expect(madeBy(change({ coins: '1.005' }))).toBe('1.01');
    expect(madeBy(change({ coins: '-1.005' }))).toBe('-1.01');
    // Catches: two large offsetting changes swallowing fractional cents before a chart subtracts or a share divides.
    const offset = change({ from: '1', trading: '10000000000000001.005', fees: '-10000000000000000' });
    expect(exactGain(offset)).toBe('1.005');
    expect(shareOf(offset)).toBe('1.005');
    expect(madeBy(offset)).toBe('1.01');
    // Pure deposit or withdrawal has zero gain/loss.
    expect(madeBy(change({ deposits: '2500', withdrawals: '-500' }))).toBe('0');
  });

  // Catches: 24h return share using `from` without deposits or omitting coins from the numerator (#18253, #17624).
  it('shareOf includes coins in the numerator and positive deposits in the denominator', () => {
    expect(shareOf(change({ from: '1000', deposits: '1000', trading: '20', coins: '80', funding: '0', fees: '0' }))).toBe('0.05');
    expect(shareOf(change({ from: '0', deposits: '500', coins: '25' }))).toBe('0.05');
    expect(shareOf(change({ from: '0', deposits: '0', coins: '25' }))).toBeNull();
  });

  // Catches: an old 24h gain staying beside a moved balance sum and contradicting other rooms (#17624).
  it('madeUntil keeps known snapshots, holds old snapshots only within 1 cent of sum, and waits once balance moves', () => {
    const day = change({ from: '1000', to: '1050.00', trading: '50' });
    const knownSnap: Known<Change> = { is: 'known', value: day, at: 100 };
    const oldSnap: Known<Change> = { is: 'old', value: day, at: 100 };

    expect(madeUntil(knownSnap, '9999')).toBe(day);
    expect(madeUntil(oldSnap, '1050.00')).toBe(day);
    expect(madeUntil(oldSnap, '1050.009')).toBe(day);
    expect(madeUntil(oldSnap, '1050.01')).toBeNull();
    expect(madeUntil(oldSnap, '1049.99')).toBeNull();
    expect(madeUntil(oldSnap, null)).toBeNull();
    expect(madeUntil({ is: 'loading' }, '1050.00')).toBeNull();
    expect(madeUntil({ is: 'unknown', why: 'offline' }, '1050.00')).toBeNull();
  });
});

describe('base/command/words invariants (#17454, #18223)', () => {
  const by = new Map<string, Market>([
    [ETH_SPOT.id, ETH_SPOT],
    [ETH_PERP.id, ETH_PERP],
  ]);
  const label = (m: Market) => (m.kind === 'spot' ? `${m.base} coin` : m.base);

  // Catches: a typed sale of a spot coin titled "Close half of ETH coin" instead of "Sell half of your ETH" (#17454).
  it('describes spot coin sales as "Sell … of your …" and futures closes as "Close …"', () => {
    const halfSpot: Draft = { do: 'close', market: 'ETH-USDC', share: '0.5', kind: 'market' };
    const allSpot: Draft = { do: 'close', market: 'ETH-USDC', share: '1', kind: 'market' };
    const quarterSpot: Draft = { do: 'close', market: 'ETH-USDC', share: '0.25', kind: 'market' };
    const halfPerp: Draft = { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' };
    const allPerp: Draft = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' };

    expect(describeDraft(halfSpot, by, label).title).toBe('Sell half of your ETH');
    expect(describeDraft(allSpot, by, label).title).toBe('Sell all of your ETH');
    expect(describeDraft(quarterSpot, by, label).title).toBe('Sell 25% of your ETH');
    expect(describeDraft(halfSpot, by, label).title).not.toMatch(/^Close\b/i);

    expect(describeDraft(halfPerp, by, label).title).toBe('Close half of ETH');
    expect(describeDraft(allPerp, by, label).title).toBe('Close ETH');
  });

  // Catches: EU decimal comma parsed as 100x integer or malformed comma numbers silently accepted (#18223, #18160).
  it('amountOf parses decimal commas, thousands groups, k-suffixes, and rejects malformed numbers', () => {
    expect(amountOf('0,5')).toBe('0.5');
    expect(amountOf('12,5')).toBe('12.5');
    expect(amountOf('88,000')).toBe('88000');
    expect(amountOf('$1.5k')).toBe('1500');
    expect(amountOf('1,5,5')).toBeNull();
    expect(amountOf('')).toBeNull();
  });

  // Catches: partial-failure outcomes claiming "Everything is closed" or hiding an unplaced stop.
  it('answered never reports full success when parts remain unfinished or when an opening stop did not stand', () => {
    const closeAll: Draft = { do: 'close all' };
    const partialOut = answered(
      closeAll,
      {
        result: 'accepted',
        filled: '0',
        price: null,
        protected: false,
        orders: [],
        parts: [
          { market: 'ETH-PERP', state: 'done', words: 'closed' },
          { market: 'BTC-PERP', state: 'refused', words: 'market halted' },
        ],
      },
      undefined,
    );
    expect(partialOut).toContain('1 of 2 went through');
    expect(partialOut).not.toBe('Everything is closed.');

    const openWithStop: Draft = {
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      kind: 'market',
      size: { in: 'base', amount: '1' },
      stop: '2900',
      target: 'none',
    };
    const unprotected = answered(
      openWithStop,
      { result: 'accepted', filled: '1', price: '3000', protected: false, orders: ['o1'] },
      ETH_PERP,
    );
    expect(unprotected).toContain('Its stop doesn’t stand yet.');
    expect(meaning(openWithStop)).toContain('ETH-PERP');
  });
});

describe('base/command/typed and rows invariants (#17581, #18105, #18227, #18247)', () => {
  // Catches: "if everything falls 10%" omitting a stop that closes only a part of a trade when another order fills on the way (#17581).
  it('what-if names a partial stop when a position does not end whole but meets its stop on the way', () => {
    const pos = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '0.25',
      entry: '50000',
      mark: '50000',
      value: '12500',
      profit: '0',
      share: '0',
      margin: '2500',
      leverage: '5',
      marginMode: 'cross',
      liquidation: '40000',
      room: '0.2',
      stop: { orderId: 's1', trigger: '45200', covers: '0.25', result: '-1200', open: '-1200' },
      target: null,
      guardsRead: 'known',
      paid: null,
      openedAt: null,
    });
    const whatIfResult: WhatIf = {
      equity: '8800',
      openProfit: '-1200',
      free: '7000',
      positions: [
        {
          market: 'BTC-PERP',
          profit: '-1200',
          fills: 2,
          met: [
            { what: 'buy', price: '46274' },
            { what: 'stop', price: '45200' },
          ],
          ends: null,
        },
      ],
    };
    const s = seenFor([BTC_PERP], {
      positions: [pos],
      quotes: { 'BTC-PERP': partial<Quote>({ mark: '50000' }) },
      account: partial<Account>({ equity: '10000' }),
      whatIf: () => whatIfResult,
    });
    const row = answer(s, shelf([BTC_PERP]), 'if everything falls 10%');
    expect(row).not.toBeNull();
    expect(row!.note).toContain('a part of BTC ends at its auto-sell');
    // Catches: a known change losing its explanation or exposing a placeholder when only the starting equity was unread.
    const partialAccount = seenFor([BTC_PERP], {
      positions: [pos],
      quotes: { 'BTC-PERP': partial<Quote>({ mark: '50000' }) },
      account: partial<Account>({ equity: '0', unread: ['equity'] }),
      whatIf: () => ({ ...whatIfResult, change: '-1200' }),
    });
    const change = answer(partialAccount, shelf([BTC_PERP]), 'if everything falls 10%');
    expect(change?.title).toBe(row?.title);
    expect(change?.note).toContain('a part of BTC ends at its auto-sell');
    expect(change?.note).not.toContain('account');
    expect(change?.acts?.some((act) => act.id === 'copy')).toBe(false);
  });

  // Catches: the desk answering "what if btc rises 5%" from the trades alone, so that it says another sum than Home, or "nothing" to who only owns it.
  it('what-if counts what is owned beside the trades, and says when that isn’t read', () => {
    const pos = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', mark: '50000', profit: '0', value: '50000' }),
      coin = (asset: string, value: Dec): Holding => partial<Holding>({ asset, amount: '1', value, price: null, where: 'wallet' }),
      ask = (text: string, positions: Position[], holdings?: Live<readonly Holding[]>) => {
        const s = seenFor([BTC_PERP], {
          positions,
          // Newer than the price the trade is counted at: what passed in between isn't part of the answer.
          quotes: { 'BTC-PERP': partial<Quote>({ mark: '50010' }) },
          account: partial<Account>({ equity: '10000', everything: '11600.10' }),
          holdings: holdings ?? fixed([coin('BTC', '1000.10'), coin('ETH', '600')]),
          whatIf: (prices) => {
            const change = positions.length ? sub(prices['BTC-PERP'] ?? '50000', '50000') : '0';
            return { equity: add('10000', change), openProfit: change, free: null, change, positions: [] };
          },
        });
        const row = answer(s, shelf([BTC_PERP]), text);
        return [row?.title, row?.note];
      };
    expect(ask('what if btc rises 5%', [pos])).toEqual([
      '+2,550.01 USDC',
      'BTC +5% · trades +2,500.00 USDC, coins +50.01 USDC · everything you have 11,600.10 USDC → 14,150.11 USDC',
    ]);
    expect(ask('what if everything falls 10%', [])).toEqual([
      '−160.01 USDC',
      'Everything −10% · trades 0.00 USDC, coins −160.01 USDC · everything you have 11,600.10 USDC → 11,440.09 USDC',
    ]);
    // Named after everything, a coin goes its own way once: −20% of its $1,000.10, and −10% of the other $600.
    expect(ask('what if everything falls 10% btc falls 20%', [pos])).toEqual([
      '−10,260.02 USDC',
      'Everything −10%, BTC −20% · trades −10,000.00 USDC, coins −260.02 USDC · everything you have 11,600.10 USDC → 1,340.08 USDC',
    ]);
    const unread = ask('what if btc rises 5%', [pos], NOT_YET);
    expect(unread[0]).toBe('+2,500.00 USDC');
    expect(unread[1]).toContain('what you own can’t be read now, so it isn’t in this');
  });

  // Catches: a known account's placeholder shown or copied as a real balance, or silently substituted for an unread total across places.
  it('answers only from the requested account amount and its own read', () => {
    const names = shelf([BTC_PERP]);
    const s = seenFor([BTC_PERP], { account: partial<Account>({ equity: '100', withdrawable: '0', unread: ['equity', 'withdrawable'] }) });
    for (const key of ['equity', 'withdrawable']) {
      const row = answer(s, names, key);
      expect(row?.title).toBe('Not known right now');
      expect(row?.acts?.some((act) => act.id === 'copy')).toBe(false);
    }
    const known = seenFor([BTC_PERP], { account: partial<Account>({ withdrawable: '50' }) });
    const mayLeave = (source: Live<string>) =>
      answer(
        { ...known, plug: { ...known.plug, money: partial<NonNullable<Plug['money']>>({ mayLeave: source }) } },
        names,
        'withdrawable',
      );
    expect(mayLeave(NOT_YET)?.title).toBe('Loading');
    expect(mayLeave(still({ is: 'unknown', why: 'No answer' }))?.title).toBe('Not known right now');
    expect(mayLeave(fixed('0'))?.acts?.find((act) => act.id === 'copy')?.do).toEqual({ to: 'copy', text: '0' });
  });

  // Catches: distance-to-liquidation claiming "can't be liquidated" when liquidation is merely unread, or distance-to-stop claiming "No stop" when guardsRead is 'old'/'unknown' (#18227, #18247).
  it('distinguishes unknown liquidation from noLiquidation and fails closed on old/unknown stop guards', () => {
    const makePos = (over: Partial<Position>): Position =>
      partial<Position>({
        market: 'BTC-PERP',
        side: 'long',
        size: '1',
        entry: '50000',
        mark: '50000',
        value: '50000',
        profit: '0',
        share: '0',
        margin: '10000',
        leverage: '5',
        marginMode: 'cross',
        liquidation: null,
        room: null,
        stop: null,
        target: null,
        guardsRead: 'known',
        paid: null,
        openedAt: null,
        ...over,
      });

    const unknownLiq = seenFor([BTC_PERP], {
      positions: [makePos({ liquidation: null })],
      quotes: { 'BTC-PERP': partial<Quote>({ mark: '50000' }) },
    });
    expect(answer(unknownLiq, shelf([BTC_PERP]), 'btc to liq')?.title).toBe('No liquidation price known');

    const safeLiq = seenFor([BTC_PERP], {
      positions: [makePos({ liquidation: null, noLiquidation: true })],
      quotes: { 'BTC-PERP': partial<Quote>({ mark: '50000' }) },
    });
    expect(answer(safeLiq, shelf([BTC_PERP]), 'btc to liq')?.title).toContain('can’t be liquidated');

    for (const guardsRead of ['unknown', 'old'] as const) {
      const stale = seenFor([BTC_PERP], {
        positions: [makePos({ stop: null, guardsRead })],
        quotes: { 'BTC-PERP': partial<Quote>({ mark: '50000' }) },
      });
      expect(answer(stale, shelf([BTC_PERP]), 'btc to stop')?.title).toBe('Your stop can’t be read right now');
    }
  });

  // Catches: floating-point calculator drift or division-by-zero returning Infinity/NaN.
  it('reckon evaluates exact decimal expressions and rejects division by zero', () => {
    expect(reckon('0.1 + 0.2')).toBe('0.3');
    expect(reckon('(88,000 - 86,500) * 0.2')).toBe('300');
    expect(reckon('100 / 0')).toBeNull();
  });

  // Catches: a commodity future without a separate display name reading "commodity, future" instead of "commodity future" (#18105).
  it('formats market subtitles without stray comma on unnamed commodity futures and labels spot coins distinctly', () => {
    const s = seenFor([OIL_PERP, ETH_SPOT, BTC_PERP], { owns: true });
    const oilRows = find(s, 'cl').flatMap((g) => g.rows);
    expect(oilRows.find((r) => r.id === 'market:CL-PERP')?.note).toBe('commodity future');

    const ethRows = find(s, 'eth').flatMap((g) => g.rows);
    expect(ethRows.find((r) => r.id === 'market:ETH-USDC')?.note).toBe('Ethereum, the coin itself');

    const btcRows = find(s, 'btc').flatMap((g) => g.rows);
    expect(btcRows.find((r) => r.id === 'market:BTC-PERP')?.note).toBe('Bitcoin, future');
  });
});

describe('base/known and base/liquidation invariants (#18238, #18227)', () => {
  // Catches: still() returning a fresh object per read (React #185) or sameKnown dropping at/why or crashing on bigint (#18238).
  it('still() returns referentially stable snapshots and sameKnown handles at, why, and bigint', () => {
    const live = still({ is: 'known', value: { size: 10n }, at: 123 });
    expect(Object.is(live.read(), live.read())).toBe(true);
    expect(Object.is(NOT_YET.read(), NOT_YET.read())).toBe(true);

    expect(sameKnown({ is: 'known', value: 10n, at: 1 }, { is: 'known', value: 10n, at: 1 })).toBe(true);
    expect(sameKnown({ is: 'known', value: 10n, at: 1 }, { is: 'known', value: 10n, at: 2 })).toBe(false);
    expect(sameKnown({ is: 'unknown', why: 'a' }, { is: 'unknown', why: 'b' })).toBe(false);
    expect(sameKnown({ is: 'unknown', why: 'a' }, { is: 'unknown', why: 'a' })).toBe(true);
  });

  // Catches: liquidation: null without noLiquidation: true treated as 'none' instead of 'unknown' (#18227).
  it('liquidationOf never mistakes unread or null liquidation for none', () => {
    expect(liquidationOf({ liquidation: '90', noLiquidation: false })).toEqual({ is: 'price', price: '90' });
    expect(liquidationOf({ liquidation: null, noLiquidation: true })).toEqual({ is: 'none' });
    expect(liquidationOf({ liquidation: null })).toEqual({ is: 'unknown' });
    expect(liquidationOf({ liquidation: null, noLiquidation: true, unread: ['liquidation'] })).toEqual({ is: 'unknown' });
  });
});

describe('places.ts routing, auth and open-redirect invariants (#17790, #17655, #18109)', () => {
  const origin = 'https://app.example';

  // Catches: owned rooms opening empty for visitors instead of gating behind doorBefore, or public rooms gating unnecessarily.
  it('gates owned rooms via isOwn and doorBefore while leaving public rooms open', () => {
    for (const room of ['account', 'money', 'activity', 'deal', 'results', 'journal', 'alerts', 'developers', 'help'] as const) {
      expect(isOwn({ room }), room).toBe(true);
    }
    for (const room of ['home', 'markets', 'coin', 'desk', 'door'] as const) {
      expect(isOwn({ room }), room).toBe(false);
    }

    for (const href of ['/uc/account', '/money', '/money/move?do=withdraw', '/money/activity', '/help', '/deal/BTC-PERP']) {
      const url = new URL(href, origin);
      const gated = doorBefore(url, false);
      expect(gated, href).not.toBeNull();
      const door = new URL(gated!, origin);
      expect(visitAt(door)).toEqual({ room: 'door' });
      expect(backFrom(door)).toBe(href);
      expect(doorBefore(url, true)).toBeNull();
    }

    for (const href of ['/home', '/trade', '/coin/BTC', '/trade/futures']) {
      expect(doorBefore(new URL(href, origin), false)).toBeNull();
    }
  });

  // Catches: open redirect via dot-segment protocol-relative paths like `/.//evil.com` or sign-in redirect loops (#17790).
  it('backFrom rejects external, protocol-relative, dot-segment bypass, and door-loop redirects', () => {
    for (const bad of [
      '/.//evil.com',
      '/..//evil.com',
      '//evil.com',
      '/\\evil.com',
      'https://evil.com/home',
      '/%2e//evil.com',
      'javascript:alert(1)',
      '/login',
      '/register',
      '/findPwd',
      '/cannot-sign-in',
      '/appeal',
    ]) {
      const result = backFrom({ origin, search: `?${new URLSearchParams({ redirect: bad })}` });
      expect(result, bad).toBeNull();
    }

    const encoded = signInAt({ pathname: '/money/move', search: '?do=withdraw', hash: '#review' });
    const parsed = new URL(encoded, origin);
    expect(parsed.pathname).toBe('/login');
    expect(backFrom(parsed)).toBe('/money/move?do=withdraw#review');
    expect(new URL(signInAt({ pathname: '/home', search: '', hash: '' }, 'new'), origin).pathname).toBe('/register');
  });

  // Catches: wrong room rendered behind sign-in modal or broken round-trips for /help and colon-prefixed deal paths (#18109).
  it('computes behind room honestly and round-trips hrefOf / visitAt including /help and HIP-3 deals', () => {
    expect(behind(hrefOf({ room: 'coin', part: 'SOL' }), false)).toEqual({ room: 'coin', part: 'SOL' });
    expect(behind(hrefOf({ room: 'money' }), false)).toEqual({ room: 'home' });
    expect(behind(hrefOf({ room: 'money' }), true)).toEqual({ room: 'money' });
    expect(behind(hrefOf({ room: 'desk', market: 'ETH-PERP' }), true)).toEqual({ room: 'desk', market: 'ETH-PERP' });
    expect(behind(null, false)).toEqual({ room: 'home' });

    expect(visitAt({ pathname: '/help', search: '' })).toEqual({ room: 'account', part: 'support' });
    const deal = { room: 'deal' as const, market: 'xyz:GOLD-PERP', part: '0x123' };
    expect(visitAt({ pathname: hrefOf(deal), search: '' })).toEqual(deal);
  });
});
