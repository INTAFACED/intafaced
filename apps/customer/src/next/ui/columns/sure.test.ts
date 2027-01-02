/** The words over a stop and a target, before the press and after it, and what Home says of an order whose page went away. */
import { expect, it } from 'vitest';
import { onLine } from '../../base/exits.ts';
import { whatGoes } from '../../base/reviews.ts';
import type { Danger, Draft, Live, Plug, Position } from '../../plug.ts';
import { costOf } from './kit.tsx';
import { typedNumber } from './pieces.tsx';
import { leftFor } from './left.ts';
import { closesWhat, draftTitle, guarded, notYet } from './sure.tsx';
import { coinRisks, leadsTo, needs, received, pressOf } from './trail.ts';
import { takesAway } from './waiting.ts';

// Catches: "Hold to set the target" and "Your target stands" for a target that was taken away.
it('never says of a stop or a target that was taken away that it stands', () => {
  const says = (stop: string, target: string) => Object.values(guarded({ do: 'protect', market: 'SOL-PERP', stop, target }));
  expect(says('keep', 'none')).toEqual(['Remove take profit', 'Take profit removed']);
  expect(says('none', 'keep')).toEqual(['Remove stop loss', 'Stop loss removed']);
  expect(says('none', 'none')).toEqual(['Remove stop loss and take profit', 'Stop loss and take profit removed']);
  expect(says('keep', '70')).toEqual(['Set take profit', 'Take profit placed']);
  expect(says('entry', 'keep')).toEqual(['Set stop loss', 'Stop loss placed']);
  expect(says('50', '70')).toEqual(['Set stop loss and take profit', 'Stop loss and take profit placed']);
  expect(says('50', 'none')).toEqual(['Change stop loss and take profit', 'Stop loss and take profit changed']);
});

// Catches: "Its stop loss goes with it." and right below it "This takes your stop away." on the review of a close.
it('says once that a stop goes: a close does so in its sentence', () => {
  expect(takesAway({ removes: ['stop'], effect: 'closes' })).toBeNull();
  expect(takesAway({ removes: ['stop'] })).toBe('This removes your stop loss.');
});

// Catches: "Hold to close everything" on a review that leaves one trade open or closes only a share.
it('never says that everything closes while a trade stays', () => {
  const says = (which: { only?: string[]; except?: string[]; share?: string }) =>
    closesWhat({ do: 'close all', ...which }, (one) => one.replace('-PERP', ''));
  expect(says({})).toBe('Close everything');
  expect(says({ except: ['GOLD-PERP'] })).toBe('Close everything except GOLD');
  expect(says({ except: ['GOLD-PERP', 'SOL-PERP', 'ETH-PERP'] })).toBe('Close everything except GOLD, SOL and ETH');
  expect(says({ only: ['SOL-PERP', 'ETH-PERP'] })).toBe('Close SOL and ETH');
  expect(says({ only: ['A', 'B', 'C', 'D'] })).toBe('Close 4 trades');
  expect(says({ only: ['SOL-PERP', 'ETH-PERP'], share: '0.5' })).toBe('Close half of SOL and ETH');
  expect(says({ share: '0.25' })).toBe('Close 25% of everything');
});

// Catches: "Set 2 stops" on the button over a review that says BTC stays as it is.
it('counts only the stops that the review lets through', () => {
  const both = ['BTC-PERP', 'ETH-PERP'].map((market) => ({ market, side: 'long' as const, stop: '95', was: null, makes: null }));
  const draft: Draft = { do: 'protect all', stops: both.map(({ market, stop }) => ({ market, stop })) };
  const says = (guards: typeof both) => draftTitle(whatGoes(draft, { guards }), '', false, (one) => one);
  expect(says(both)).toBe('Set 2 stops');
  expect(says(both.slice(1))).toBe('Set stop loss');
  expect(whatGoes(draft, { guards: both.slice(1) })).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '95', target: 'keep' });
});

// Catches: a close that never left, or whose answer was lost, and a Home that says nothing needs you.
it('says on Home what became of an order, until somebody read it', () => {
  const is = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
  const one = { market: 'SOL-PERP', at: Date.now(), reached: false, words: 'Your close of SOL was not sent.' };
  const plug = {
    markets: is([]),
    dangers: is([]),
    positions: is([]),
    noticeScope: is('sure'),
    holds: is([{ market: 'BTC-PERP', since: 1, words: 'It has no answer yet.' }]),
    became: is([one, { ...one, at: Date.now() - 2 * 86_400_000 }]),
  } as Partial<Plug> as Plug;
  const says = () => needs(plug).map((x) => [x.words, x.page]);
  expect(needs(plug).map(costOf)).toEqual(['We are asking the exchange', 'See what became of it']);
  const waits = ['BTC: no answer yet', { k: 'lost', market: 'BTC-PERP', since: 1, words: 'It has no answer yet.' }];
  expect(says()).toEqual([waits, ['SOL: it didn’t go through', { k: 'lost', market: 'SOL-PERP', since: one.at, words: '', only: true }]]);
  leftFor(plug).hear([one]);
  expect(says()).toEqual([waits]);
});

// Catches: three late answers counted as things that need somebody, with one and the same line for each.
it('tells orders that did arrive apart, and never counts them among what needs somebody', () => {
  const is = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
  const at = Date.now();
  const did = (n: number, size: string) => ({
    market: 'SOL-PERP',
    at: at - n * 60_000,
    reached: true,
    whole: true,
    words: `Your order did reach the exchange: bought ${size} of ${size} SOL at 60.468.`,
  });
  const plug = {
    markets: is([]),
    dangers: is([]),
    positions: is([]),
    holds: is([]),
    became: is([did(1, '2.46'), did(2, '1.66')]),
  } as Partial<Plug> as Plug;
  expect(needs(plug)).toEqual([]);
  const all = received(plug);
  expect(all.map((x) => x.words)).toEqual(['SOL: order received', 'SOL: order received']);
  expect(all.map((x) => x.says?.replace(/^\d\d:\d\d/, 'at'))).toEqual([
    'at, bought 2.46 of 2.46 SOL at 60.468',
    'at, bought 1.66 of 1.66 SOL at 60.468',
  ]);
  expect(new Set(all.map((x) => JSON.stringify(x.page))).size).toBe(2);
});

// Catches: "An order was received", said of an order that was never sent, because the stop before it did arrive.
it('never calls an order received when only something beside it arrived', () => {
  const is = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
  const one = {
    market: 'BTC-PERP',
    at: Date.now() - 1000,
    reached: true,
    words: 'The new stop in BTC at 49,000 did reach the exchange. Your order has not been sent.',
  };
  const plug = { markets: is([]), dangers: is([]), positions: is([]), holds: is([]), became: is([one]) } as Partial<Plug> as Plug;
  expect(received(plug)).toEqual([]);
  expect(needs(plug).map((x) => [x.words, x.says])).toEqual([
    [expect.stringMatching(/^BTC: an answer came at \d\d:\d\d$/), 'See what became of it'],
  ]);
});

// Catches: a second loss scenario for the same missing stop, or an unanswered order hidden with it.
it('Home omits just the repair its main sentence already names', () => {
  const is = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
  const risk = (market: string): Danger => ({
    kind: 'no stop',
    market,
    words: 'No stop',
    cost: null,
    fix: { do: 'protect', market, stop: '50', target: 'keep' },
  });
  const plug = {
    markets: is([]),
    positions: is([]),
    dangers: is([risk('SOL-PERP'), risk('BTC-PERP')]),
    holds: is([{ market: 'SOL-PERP', since: 1, words: 'No answer yet.' }]),
  } as Partial<Plug> as Plug;
  expect(needs(plug, 'need:no stop:SOL-PERP').map((item) => item.id)).toEqual(['need:held:SOL-PERP:1', 'need:no stop:BTC-PERP']);
  expect(needs(plug)).toHaveLength(3);
  // Catches: a stop for a part whose repair opens an empty form, or proposes another price than the one it stands at.
  const stop = { orderId: '1', trigger: '50', result: null, open: null, covers: '0.05', bare: '1.9' },
    part = { market: 'BTC-PERP', side: 'long', size: '2', stop, guards: [], guardsRead: 'known' } as Partial<Position> as Position;
  expect(needs({ ...plug, positions: is([part]) }).flatMap((x) => (x.market && /stop/.test(x.id) ? [[x.act, x.page.k]] : []))).toEqual([
    ['Set stop loss', 'exit'],
    ['Cover it', 'sure'],
  ]);
  // A remembered row still has an amount and a price, but cannot certify today's stop.
  const old: Live<readonly Position[]> = { ...is([part]), read: () => ({ is: 'old', value: [part], at: 0 }) };
  const remembered = needs({ ...plug, positions: old }).find((x) => x.market === 'BTC-PERP');
  expect(remembered).toMatchObject({
    words: 'BTC: current risk can’t be confirmed',
    cost: null,
    act: 'Look at it',
    page: { k: 'coin' },
  });
  expect(remembered!.page).not.toHaveProperty('draft');
  const warning = risk(part.market);
  for (const guardsRead of ['known', 'unknown', 'old'] as const) {
    const positions = [{ ...part, guardsRead }];
    expect(coinRisks(plug, [part.market], positions, [warning])).toEqual([warning]);
    expect(leadsTo({ ...plug, positions: is(positions) }, part.market, warning.fix!).covers).toBe(guardsRead === 'known');
  }
  // Catches: "Cover it" on Home that only opens the coin, where the same button waits for a second press (seen on the beta).
  const ready = { id: 'x', market: 'BTC-PERP', words: '', cost: null, page: { k: 'sure', draft: risk('BTC-PERP').fix! } } as const;
  expect([pressOf(plug, { ...ready, act: 'Cover it' }).k, pressOf(plug, { ...ready, act: 'Look at it' }).k]).toEqual(['sure', 'coin']);
});

// Catches: form number inputs rejecting European decimal commas ("20,50", "0,5") while allowing US thousands ("1,200.50");
// `typedNumber` returns `Dec | null | undefined`, so types miss rejecting valid comma decimals.
it('accepts decimal commas and US thousands in typed form numbers', () => {
  expect([
    typedNumber('20,50'),
    typedNumber('0,5'),
    typedNumber('1,200.50'),
    typedNumber('$1.234,56'),
    typedNumber('1.2.3'),
    typedNumber(''),
  ]).toEqual(['20.50', '0.5', '1200.50', '1234.56', null, undefined]);
});

// Catches: a red line called "Stop" beside a target that works, on a trade that has no stop at the exchange yet (the beta, 25 Dec 2026).
it('names a stop that isn’t at the exchange yet, and one that stands by its name alone', () => {
  expect(onLine('stop', { moves: false }, '−$709.95', true)).toBe('Stop, not set yet: −$709.95 from now');
  expect(onLine('stop', { moves: true }, null, false)).toBe('New stop, not set yet');
  expect(onLine('target', null, '+$1,984.01', true)).toBe('Take profit +$1,984.01 from now');
  const protect = (stop: string, target: string): Draft => ({ do: 'protect', market: 'BTC-PERP', stop, target });
  expect(notYet(protect('50661', 'keep'))).toBe('Stop loss not set yet.');
  expect(notYet(protect('50661', '47550'))).toBe('Stop loss and take profit not set yet.');
  expect(notYet(protect('none', 'keep'))).toBeNull();
  // Catches: "Not set yet" and "Set stop loss" over a stop that stands and is moved.
  const says = (stop: string, target: string, ...shifts: ('stop' | 'target')[]) => {
    const draft = protect(stop, target);
    return [draftTitle(draft, 'BTC', false, (one) => one, shifts), notYet(draft, shifts)];
  };
  expect(says('50661', 'keep', 'stop')).toEqual(['Move stop loss', 'Stop loss not moved yet.']);
  expect(says('keep', '47550', 'target')).toEqual(['Move take profit', 'Take profit not moved yet.']);
  expect(says('50661', '47550', 'stop', 'target')).toEqual(['Move stop loss and take profit', 'Stop loss and take profit not moved yet.']);
  expect(says('50661', '47550', 'stop')).toEqual(['Change stop loss and take profit', 'Stop loss and take profit not changed yet.']);
  expect(says('50661', 'none', 'stop')).toEqual(['Change stop loss and take profit', 'Stop loss not moved yet.']);
});
