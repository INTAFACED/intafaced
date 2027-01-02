/** Catches: "Your ANT short has a stop" over a trade of which 94% has none, so that somebody leaves it alone. */
import { expect, it } from 'vitest';
import type { Exit, Guard, Position } from '../plug.ts';
import { forcedFirst } from '@intafaced/venue-contracts';
import { holdShare } from '@intafaced/spendable/night/worst';
import { behindEnd, clearOfEnd, comesLate, coverAll, coverOf, coversRest, DAY_OF_FEES, endSays, isPart, shareCovered } from './cover.ts';
import { mul, toAtoms } from './dec.ts';
import { isWithout } from './fired.ts';
import { exitChange, heldIn, type Held } from './held.ts';
import { aged } from './held-now.ts';

const exit = (more: Partial<Exit> = {}): Exit => ({ orderId: '1', trigger: '158.8', result: null, open: null, ...more });
const short = (more: Partial<Position> = {}): Position =>
  ({ market: 'ANT-PERP', side: 'short', size: '130.34', stop: null, target: null, guards: [], guardsRead: 'known', ...more }) as Position;
const guard = (trigger: string, covers: string): Guard =>
  ({ orderId: trigger, kind: 'stop', trigger, covers, state: 'armed', rests: 'exchange' }) as Guard;
const part = short({ stop: exit({ covers: '0.060994322541046493', bare: '122.39' }), guards: [guard('158.8', '7.95')] });

// Catches: the stop editor offers to cover the rest at an old price when the position's coverage has gone stale.
it('offers the same price for the rest only while the partial stop is confirmed', () => {
  const edit = (p: Position) => exitChange(heldIn(part.market, { positions: [p], owned: null }), 'stop', '158.80');
  expect(edit(part)).toMatchObject({ now: '158.8', part: { bare: '122.39' }, changed: true, action: 'Review' });
  for (const p of [aged(part), { ...part, guardsRead: 'unknown' as const }]) {
    expect(coverOf(p).is).toBe('part');
    expect(coverAll(p)).toBeNull();
    expect(coversRest(p, coverAll(part)!)).toBe(false);
    expect(edit(p)).toEqual({ now: undefined, part: null, split: null, changed: false, action: 'Stop loss not checked' });
  }
  expect(edit(short({ stop: exit() }))).toMatchObject({ changed: false, action: 'Stop loss already set here' });
});
// Catches: "Take profit already set here" from what was read last. A coin's target is one of its orders, and those are read apart from its stop.
it('says that a target stands only while it is read', () => {
  const edit = (h: Held) => exitChange(h, 'target', '140').action;
  const trade = (p: Position) => heldIn(part.market, { positions: [p], owned: null })!;
  const aims = short({ target: exit({ trigger: '140' }) });
  expect(edit(trade(aims))).toBe('Take profit already set here');
  expect(edit(trade(aged(aims)))).toBe('Take profit not checked');
  expect(edit({ ...trade(aims), coin: true, read: 'unknown' })).toBe('Take profit already set here');
});

it('tells a part as a part, to the last digit', () => {
  const cover = coverOf(part);
  expect(cover).toEqual({ is: 'part', at: '158.8', covered: '7.95', bare: '122.39', one: true });
  expect(cover.is === 'part' && shareCovered(cover, part.size)).toBe('6%');
  // An answer without the exact rest: from the share, which was rounded down.
  expect(coverOf({ ...part, stop: exit({ covers: '0.060994322541046493' }) })).toMatchObject({ covered: '7.95', bare: '122.39' });
  expect(isPart(short({ stop: exit() }))).toBe(false);
  const hair = coverOf(short({ stop: exit({ covers: '0.004', bare: '129.81864' }) }));
  expect(hair.is === 'part' && shareCovered(hair, '130.34')).toBe('under 1%');
});

it('covers the rest with one press at the price it has, and never guesses one', () => {
  const all = { do: 'protect', market: 'ANT-PERP', stop: '158.8', target: 'keep' } as const;
  expect(coverAll(part)).toEqual(all);
  expect(coversRest(part, { ...all, market: 'BTC-PERP' })).toBe(false);
  expect(coversRest(part, { ...all, target: 'none' })).toBe(false);
  expect([coversRest(part, { ...all, stop: '158.80' }), coversRest(part, { ...all, stop: '160' }), coversRest(undefined, all)]).toEqual([
    true,
    false,
    false,
  ]);
  const two = short({ stop: exit({ covers: '0.1', bare: '117.306' }), guards: [guard('158.8', '7.95'), guard('170', '5.084')] });
  expect([coverOf(two).is, coverAll(two)]).toEqual(['part', null]);
  // Nothing is missing, it comes after the liquidation, there is none, or nobody could read it: no such press.
  const late = short({ stop: exit({ covers: '0', bare: '130.34' }) });
  expect([short({ stop: exit() }), late, short(), short({ guardsRead: 'unknown' })].map((p) => [coverOf(p).is, coverAll(p)])).toEqual([
    ['whole', null],
    ['late', null],
    ['none', null],
    ['unread', null],
  ]);
});

// Catches: "no stop" claimed when guards are stale ('old'), unread ('unknown'), runtime-missing, or when a stop already fired and is still filling; types alone cannot guard stale ('old') or fired states, and a runtime caller could still omit guardsRead.
it('fails closed on stale, unread, missing or fired stops and honestly classifies partial and late stops', () => {
  const fired = { trigger: '158.8', done: '30', left: '100.34' };
  const missing = (p: Position): Position => {
    const copy: Partial<Position> = { ...p };
    delete copy.guardsRead;
    return copy as Position;
  };
  expect(isWithout(short())).toBe(true);
  expect(coverOf(short())).toEqual({ is: 'none' });
  for (const blind of [short({ guardsRead: 'unknown' }), short({ guardsRead: 'old' }), missing(short())]) {
    expect(isWithout(blind)).toBe(false);
    expect(coverOf(blind)).toEqual({ is: 'unread' });
  }
  for (const guardsRead of ['known', 'old', 'unknown'] as const) {
    const filling = short({ fired, guardsRead });
    expect(isWithout(filling)).toBe(false);
    expect(coverOf(filling)).toEqual({ is: 'fired' });
  }
  expect(coverOf(short({ stop: exit(), guardsRead: 'old' }))).toEqual({ is: 'whole', at: '158.8' });
  expect(isWithout(short({ stop: exit(), guardsRead: 'old' }))).toBe(false);
  const partialStop = short({ size: '100', stop: exit({ covers: '0.4' }), guards: [guard('158.8', '40')] });
  expect(coverOf(partialStop)).toEqual({ is: 'part', at: '158.8', covered: '40', bare: '60', one: true });
  expect(isWithout(partialStop)).toBe(false);
  // Catches: "Every open trade has a stop for the full size" over a stop that a fast move can jump over, or that may come after the liquidation.
  for (const unsure of ['limit', 'end'] as const) {
    expect(coverOf(short({ stop: exit({ unsure }) }))).toEqual({ is: 'unsure', at: '158.8', why: unsure });
    expect(coverAll(short({ stop: exit({ unsure }) }))).toBeNull();
  }
  expect(coverOf(short({ stop: exit(), guardsRead: 'unknown' }))).toEqual({ is: 'unread' });
  const lateStop = short({ size: '100', stop: exit({ covers: '0' }) });
  expect(coverOf(lateStop)).toEqual({ is: 'late', at: '158.8' });
  expect(isWithout(lateStop)).toBe(false);
});

const at = (side: 'long' | 'short', liquidation: string) => ({ side, liquidation, mark: side === 'long' ? '60000' : '40000' });
// Catches: a stop a hair before the liquidation shown as protection: with the liquidation at 54,019 a stop at 54,020 went through.
it('takes no stop for protection that stands at the liquidation, and gives the words and the price that repair it', () => {
  const [long, short] = [at('long', '50000'), at('short', '50000')];
  expect(['49990', '50001', '50050', '50051', '50310', '50311'].map((stop) => endSays(long, stop))).toEqual([
    'Below liq. price',
    'Too close to liq. price',
    'Too close to liq. price',
    'Close to liq. price',
    'Close to liq. price',
    null,
  ]);
  expect(['50010', '49999', '49949', '49689'].map((stop) => endSays(short, stop))).toEqual([
    'Above liq. price',
    'Too close to liq. price',
    'Close to liq. price',
    null,
  ]);
  expect([comesLate(long, '50050'), comesLate(long, '50051'), comesLate({ ...long, unread: ['liquidation'] }, '1')]).toEqual([
    true,
    false,
    false,
  ]);
  const step = () => '1';
  for (const one of [long, short]) expect(endSays(one, clearOfEnd(one, step))).toBeNull();
  expect([clearOfEnd(long, step), clearOfEnd(short, step)]).toEqual(['50375', '49625']);
  // The price stands nearer to the liquidation than that: no stop is clear of it.
  expect(clearOfEnd({ ...long, mark: '50200' }, step)).toBeNull();
});
// Catches: the Desk calling a stop good that the exchange-side judgement, Home and the notices call late, or the other way round.
it('judges by the same rule as the exchange side, and by a day of the fees that "Can I walk away?" reckons with', () => {
  for (const side of ['long', 'short'] as const)
    for (const end of ['50000', '0.00012345', '3333.33'])
      for (const bps of [-20, -10, -9, -1, 0, 1, 9, 10, 11, 20]) {
        const stop = mul(end, String(1 + bps / 10_000), 'half-up');
        expect([side, end, bps, behindEnd(side, stop, end)]).toEqual([
          side,
          end,
          bps,
          forcedFirst({ side, end: toAtoms(end) }, toAtoms(stop)),
        ]);
      }
  // On the value 5% above the mark, as `later` counts it there.
  const day = (holdShare(0n, 1, 24) * 105n) / 100n;
  expect(day / 10n ** 14n).toBeGreaterThanOrEqual(DAY_OF_FEES - 1n);
  expect(day / 10n ** 14n).toBeLessThanOrEqual(DAY_OF_FEES);
});
