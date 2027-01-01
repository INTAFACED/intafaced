/** Margin put into a trade or taken out of it: what is said is what is sent, it goes out once whatever fails, and no dollar appears or is lost. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { add, compare, dec, str, sub, ZERO } from '../../../data/decimal';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';

const BTC = 'BTC-PERP';
const T0 = Date.parse('2026-12-13T00:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
  vi.stubGlobal('window', new EventTarget());
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

const margin = (change: 'add' | 'take', amount: string, market = BTC): Draft => ({ do: 'margin', market, change, amount });
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
const press = async (tab: Orders, draft: Draft): Promise<Outcome> => running(tab.send(await reviewed(tab, draft)));
const no = async (tab: Orders, draft: Draft): Promise<{ refused: string; words: string }> => {
  const made = await running(tab.review(draft));
  return 'refused' in made ? made : { refused: 'reviewed', words: made.words };
};
const LONG: Draft = {
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.4' },
  kind: 'market',
  stop: '48000',
  target: 'none',
};
/** A long of 0.4 BTC, bought at 50,001, with 4,000 dollars of its own. */
async function trade(x: Exchange, held = '4000'): Promise<Orders> {
  const tab = x.tab();
  await press(tab, LONG);
  await vi.advanceTimersByTimeAsync(1_000);
  x.alone(BTC, held);
  return tab;
}

describe('margin of one trade', () => {
  // Catches: a wallet that is asked to sign a change which the exchange always refuses, and nobody who says what has to come first.
  it('is chosen between trades: with one open it says so before the wallet is asked, and the leverage alone can change', async () => {
    const x = exchange();
    const as = (marginMode: 'cross' | 'isolated', leverage = '5'): Draft => ({ do: 'leverage', market: BTC, leverage, marginMode });
    expect((await no(x.tab(), as('isolated'))).refused, 'nothing is open yet').toBe('reviewed');
    const tab = await trade(x);
    expect(await no(tab, as('cross'))).toMatchObject({
      refused: 'next.margin_mode_open',
      words: 'Isolated or cross can only be changed while you have nothing open in BTC.',
    });
    expect((await no(tab, as('isolated', '7'))).refused).toBe('reviewed');
  });

  it('goes in and comes out exactly as it was reviewed, with the price at which the exchange would close it', async () => {
    const x = exchange();
    const tab = await trade(x);
    const made = await reviewed(tab, margin('add', '500.25'));
    // 0.4 bought at 50,001 is 20,000.4. Closed where 0.396 of the price is what 4,000 doesn't pay: 16,000.4 / 0.396 = 40,405.05.
    // With 500.25 more: 15,500.15 / 0.396 = 39,141.8. Counted from the exchange's own rounded price, it is 39,143 at most.
    expect(made.preview).toMatchObject({
      problems: [],
      liquidation: { before: '40406', after: '39143' },
      ownMargin: { most: '80000', before: { margin: '4000', free: '80000' }, after: { margin: '4500.25', free: '79499.75' } },
    });
    expect(made.words).toBe(
      'Add 500.25 USDC of margin to your BTC long. The exchange then closes it by force at 39,143, where that is 40,406 now.',
    );
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    expect(x.margin(BTC)).toEqual({ held: '4500.25', free: '79499.75', changes: ['500.25'] });
    expect(x.held(BTC)).toBe('0.4');

    const out = await reviewed(tab, margin('take', '1000'));
    expect(out.words).toContain('Take 1,000 USDC of margin out of your BTC long.');
    expect(await running(tab.send(out))).toMatchObject({ result: 'accepted' });
    expect(x.margin(BTC)).toEqual({ held: '3500.25', free: '80499.75', changes: ['500.25', '-1000'] });
  });

  it('says so when less margin puts that price in front of the stop, and when no price reaches it any more', async () => {
    const x = exchange();
    const tab = await trade(x);
    // 2,400 left: 17,600.4 / 0.396 = 44,445. The stop at 48,000 still comes first.
    expect((await reviewed(tab, margin('take', '1600'))).preview.problems).toEqual([]);
    await press(tab, { do: 'protect', market: BTC, stop: '43000', target: 'keep' });
    const made = await reviewed(tab, margin('take', '1600'));
    expect(made.words).toContain('before your stop at 43,000 is reached');
    const safe = await reviewed(tab, margin('add', '16500'));
    expect([safe.preview.noLiquidationAfter, safe.preview.liquidation.after]).toEqual([true, null]);
    expect(safe.words).toContain('Then no price can make the exchange close it by force.');
  });

  it('works out what it takes to have that price somewhere else, and the exchange then puts it there', async () => {
    for (const to of ['38000', '43000']) {
      const x = exchange();
      const tab = await trade(x);
      const first = to === '38000' ? 'add' : 'take';
      await reviewed(tab, margin(first, '1'));
      const need = tab.marginFor(BTC, to)!;
      expect(need.change).toBe(first);
      const made = await reviewed(tab, margin(need.change, need.amount));
      // In whole cents and to the careful side, so never earlier than was asked and never more than one step later.
      const end = Number(made.preview.liquidation.after);
      expect([end <= Number(to), Number(to) - end <= 1]).toEqual([true, true]);
      await running(tab.send(made));
      const now = await reviewed(tab, margin('add', '1'));
      expect(Math.abs(Number(now.preview.liquidation.before) - end)).toBeLessThanOrEqual(1);
    }
  });

  it('refuses what doesn’t fit, in words, and sends nothing', async () => {
    const x = exchange();
    const tab = await trade(x);
    // Worth 20,000 at 50,000, less 0.40 since it was bought: 2,000 has to stay, so 1,999.6 can come out.
    expect(await no(tab, margin('take', '1999.61'))).toEqual({
      refused: 'next.margin_above_removable',
      words: 'At most 1,999.6 USDC can come out: the exchange wants 2,000 USDC kept in this trade.',
    });
    expect(await no(tab, margin('add', '80000.000001'))).toMatchObject({ refused: 'next.margin_above_free' });
    expect(await no(tab, margin('add', '1.0000001'))).toMatchObject({ refused: 'next.margin_places' });
    for (const amount of ['0', '-5', '', 'ten']) expect(await no(tab, margin('add', amount))).toMatchObject({ refused: 'next.no_amount' });
    expect(await no(tab, margin('add', '5', 'ETH-PERP'))).toMatchObject({ refused: 'next.nothing_open' });
    expect(await no(tab, margin('add', '5', 'SOL-USDC'))).toMatchObject({ words: 'A coin you own has no margin.' });
    await press(tab, { ...LONG, market: 'ETH-PERP', size: { in: 'base', amount: '1' }, stop: '2900' } as Draft);
    expect(await no(tab, margin('add', '5', 'ETH-PERP'))).toMatchObject({ refused: 'next.margin_shared' });
    expect(x.margin(BTC).changes).toEqual([]);
  });

  it('shows what there is before anything is typed', async () => {
    const x = exchange();
    const tab = await trade(x);
    // Each look is drawn again as soon as what it asked for is there: first the trade, then what it holds.
    for (let look = 0; look < 2; look += 1) {
      tab.preview(margin('add', ''));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(tab.preview(margin('add', ''))).toMatchObject({
      liquidation: { before: '40406', after: null },
      ownMargin: { most: '80000', keeps: '2000', before: { margin: '4000' }, after: null },
      problems: [{ field: 'size', words: 'How much do you want to add?' }],
    });
  });
});

describe('when something fails', () => {
  it('goes in once whatever becomes of the answer', async () => {
    for (const change of ['add', 'take'] as const)
      for (const fault of ['cut after', 'cut before'] as const) {
        const x = exchange();
        const tab = await trade(x);
        const before = x.state.submits;
        x.state.settle = false;
        x.faults.set(BTC, fault);
        const made = await reviewed(tab, margin(change, '300'));
        expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
        // The same press again, and a new review in this tab and in another one.
        expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
        x.faults.clear();
        const again = margin(change, '300');
        expect([(await no(tab, again)).refused, (await no(x.tab(), again)).refused]).toEqual(['next.held', 'next.held']);
        expect(x.state.submits - before).toBe(1);
        x.state.settle = true;
        const stop = tab.start();
        await vi.advanceTimersByTimeAsync(20_000);
        // What did arrive is said before the same goes in a second time.
        expect((await no(tab, again)).refused).toBe(fault === 'cut after' ? 'next.arrived' : 'reviewed');
        expect(x.margin(BTC).changes).toHaveLength(fault === 'cut after' ? 1 : 0);
        expect(x.state.submits - before).toBe(1);
        stop();
      }
  });

  it('sends nothing when the trade or the free money changed after the review, or the exchange refuses', async () => {
    const x = exchange();
    const tab = await trade(x);
    const poor = await reviewed(tab, margin('add', '500'));
    x.state.free = dec('499')!;
    expect(await running(tab.send(poor))).toMatchObject({ result: 'refused', code: 'next.margin_above_free' });
    x.state.free = dec('80000')!;
    const mine = await reviewed(tab, margin('add', '500'));
    await press(x.device(), { do: 'close', market: BTC, share: '0.5', kind: 'market' });
    expect(await running(tab.send(mine))).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    x.faults.set(BTC, 'orders');
    expect(await press(tab, margin('add', '500'))).toMatchObject({ result: 'refused' });
    expect(x.margin(BTC)).toEqual({ held: '4000', free: '80000', changes: [] });
  });
});

// Catches: Most refused at the hold because the limit fell by cents while the review was read, and refused again from "Review it again" (#20725).
describe('the most that can come out', () => {
  const most = (amount: string): Draft => ({ ...margin('take', amount), most: true }) as Draft;
  const said = (made: Reviewed) => /^Take the most margin out of your BTC long, up to ([\d,.]+) USDC\./.exec(made.words)?.[1];

  it('comes out also when the limit fell after the review, never more than the review said, and the answer says how much', async () => {
    const x = exchange();
    const tab = await trade(x);
    // At 50,000 it lets 1,999.6 go, and each dollar the price falls takes 0.36 of that.
    const made = await reviewed(tab, most('1999.6'));
    expect(said(made)).toBe('1,999.6');
    x.priceTo(BTC, '49999');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', took: '1999.24' });
    expect(x.margin(BTC)).toEqual({ held: '2000.76', free: '81999.24', changes: ['-1999.24'] });
    expect(await running(tab.send(made))).toMatchObject({ took: '1999.24' });
    expect(x.margin(BTC).changes).toHaveLength(1);
  });

  it('never grows after the review, also when the limit fell before it and rose behind it', async () => {
    const x = exchange();
    const tab = await trade(x);
    x.priceTo(BTC, '49999');
    const made = await reviewed(tab, most('1999.6'));
    expect([said(made), made.preview.ownMargin!.after!.margin]).toEqual(['1,999.24', '2000.76']);
    x.priceTo(BTC, '50100');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', took: '1999.24' });
    expect(x.margin(BTC).changes).toEqual(['-1999.24']);
  });

  it('is read anew after a refusal with what comes out by then, and a typed amount above the limit stays refused', async () => {
    const x = exchange();
    const tab = await trade(x);
    const typed = await reviewed(tab, margin('take', '1999.6'));
    const first = await reviewed(tab, most('1999.6'));
    x.priceTo(BTC, '49999');
    expect(await running(tab.send(typed))).toMatchObject({ result: 'refused', code: 'next.margin_above_removable' });
    expect(await no(tab, margin('take', '1999.6'))).toMatchObject({ refused: 'next.margin_above_removable' });
    x.faults.set(BTC, 'orders');
    expect(await running(tab.send(first))).toMatchObject({ result: 'refused' });
    x.faults.clear();
    // The limit falls again between the two tries.
    x.priceTo(BTC, '49998');
    const again = await reviewed(tab, first.draft);
    expect(said(again)).toBe('1,998.88');
    x.priceTo(BTC, '49997');
    expect(await running(tab.send(again))).toMatchObject({ result: 'accepted', took: '1998.52' });
    expect(x.margin(BTC).changes).toEqual(['-1998.52']);
  });

  it('is refused where nothing comes out any more', async () => {
    const x = exchange();
    const tab = await trade(x, '2000.5');
    const made = await reviewed(tab, most('0.1'));
    x.priceTo(BTC, '49999');
    expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.margin_above_removable' });
    expect(x.margin(BTC).changes).toEqual([]);
  });

  it('goes out once when its answer is lost, and is told with the amount that was sent', async () => {
    for (const fault of ['cut after', 'cut before'] as const) {
      const x = exchange();
      const tab = await trade(x);
      const before = x.state.submits;
      const made = await reviewed(tab, most('1999.6'));
      x.priceTo(BTC, '49999');
      x.state.settle = false;
      x.faults.set(BTC, fault);
      const lost = await running(tab.send(made));
      expect(lost).toMatchObject({
        result: 'unanswered',
        words: expect.stringContaining('Take 1,999.24 USDC of margin out of your BTC long.'),
      });
      // The limit falls again, and the same press and a new review of it still send nothing.
      x.faults.clear();
      x.priceTo(BTC, '49998');
      expect(await running(tab.send(made))).toEqual(lost);
      expect([(await no(tab, made.draft)).refused, (await no(x.tab(), made.draft)).refused]).toEqual(['next.held', 'next.held']);
      expect(x.state.submits - before).toBe(1);
      x.state.settle = true;
      const stop = tab.start();
      await vi.advanceTimersByTimeAsync(20_000);
      stop();
      expect(x.margin(BTC).changes).toEqual(fault === 'cut after' ? ['-1999.24'] : []);
      const next = await no(tab, made.draft);
      expect(next.refused).toBe(fault === 'cut after' ? 'next.arrived' : 'reviewed');
      if (fault === 'cut before') expect(next.words).toContain('up to 1,998.88 USDC');
      expect(x.state.submits - before).toBe(1);
    }
  });
});

/** The same small generator everywhere, so that a failure can be run again. */
const chance = (seed: number) => () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed / 2_147_483_647;
};

it('over many changes and faults no dollar appears or is lost, and the trade never holds less than the exchange wants', async () => {
  let went = 0;
  for (let seed = 1; seed <= 6; seed += 1) {
    const luck = chance(seed * 7_919);
    const x = exchange();
    const tab = await trade(x);
    const stop = tab.start();
    const all = () => str(add(dec(x.margin(BTC).held)!, dec(x.margin(BTC).free)!));
    const start = all();
    for (let turn = 0; turn < 25; turn += 1) {
      const change = luck() < 0.5 ? 'add' : 'take';
      const amount = (luck() * (luck() < 0.2 ? 90_000 : 2_500)).toFixed(Math.floor(luck() * 7));
      const fault = luck() < 0.35 ? (['cut after', 'cut before', 'orders'] as const)[Math.floor(luck() * 3)]! : null;
      if (fault) x.faults.set(BTC, fault);
      const before = x.margin(BTC);
      const made = await running(tab.review(margin(change, amount)));
      if (!('refused' in made)) {
        const answer = await running(tab.send(made));
        await running(tab.send(made));
        const now = x.margin(BTC);
        const [last] = now.changes.slice(before.changes.length);
        expect(now.changes.length - before.changes.length).toBeLessThanOrEqual(1);
        if (last !== undefined) {
          went += 1;
          expect(last).toBe(str(change === 'add' ? dec(amount)! : -dec(amount)!));
          expect(answer.result).not.toBe('refused');
          expect(made.preview.ownMargin!.after).toEqual({ margin: now.held, free: now.free });
        } else expect(answer.result).not.toBe('accepted');
      }
      x.faults.clear();
      expect(all()).toBe(start);
      // 0.4 at 50,000 with 0.40 lost since it was bought: 2,000 stays behind it.
      expect(compare(sub(dec(x.margin(BTC).held)!, dec('2000.4')!), ZERO)).toBeGreaterThanOrEqual(0);
      await vi.advanceTimersByTimeAsync(9_000);
    }
    stop();
  }
  expect(went).toBeGreaterThan(40);
});
