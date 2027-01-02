/** An entry that waits at the exchange for a price on the far side of the market, and brings its stop. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { reviewLine, stopOf } from '../../base/exits';
import { exchange, type Exchange } from './exchange.testkit';

const BTC = 'BTC-PERP';
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

const buyAbove = (over = {}): Draft =>
  ({
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount: '0.1' },
    kind: 'market',
    when: '52000',
    stop: '51000',
    target: 'none',
    ...over,
  }) as Draft;
const sellBelow = (over = {}): Draft => buyAbove({ side: 'short', when: '48000', stop: '49000', ...over });
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function sent(tab: Orders, made: Reviewed): Promise<Outcome> {
  let done = false;
  const job = tab.send(made).finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(100);
  await vi.advanceTimersByTimeAsync(1_000);
  return job;
}
const press = async (tab: Orders, draft: Draft) => sent(tab, await reviewed(tab, draft));
const refusal = async (tab: Orders, draft: Draft): Promise<string> => {
  const made = await tab.review(draft);
  return 'refused' in made ? made.words : 'taken';
};
const waits = (x: Exchange) =>
  x
    .resting(BTC)
    .map(
      (o) =>
        `${o.side} ${o.remaining} ${o.reduceOnly ? 'closes' : 'opens'} at ${o.trigger?.price ?? o.price}${o.type === 'limit' ? ` limit ${o.price}` : ''}`,
    );

describe('an entry that waits for a breakout', () => {
  // Catches: an order that is bought at once, or that stands there and never gets its stop.
  it('stands at the exchange, buys once the price gets there, and has its stop then', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, buyAbove());
    expect(made.words).toContain('Buy 0.1 BTC at market, at no more than 52,260, once the mark price rises to 52,000.');
    expect(made.words).toContain('The exchange holds the order, also with this page closed.');
    expect(made.words).toContain('INTAFACED places the stop loss once it fills.');
    const out = await sent(tab, made);
    expect(out).toMatchObject({ result: 'accepted', filled: '0', protected: false });
    expect(out.result === 'accepted' && out.parts?.map((one) => one.words).join(' ')).toContain(
      'INTAFACED places the stop loss at 51,000 once it fills.',
    );
    expect([x.held(BTC), waits(x)]).toEqual(['0', ['buy 0.1 opens at 52000']]);
    x.priceTo(BTC, '52010');
    expect([x.held(BTC), waits(x)]).toEqual(['0.1', ['sell 0.1 closes at 51000']]);
  });

  it('sells below the market the same way', async () => {
    const x = exchange();
    await press(x.tab(), sellBelow({ target: '45000' }));
    x.priceTo(BTC, '48500');
    expect(x.held(BTC)).toBe('0');
    x.priceTo(BTC, '47990');
    expect([x.held(BTC), waits(x)]).toEqual(['-0.1', ['buy 0.1 closes at 49000', 'buy 0.1 closes at 45000']]);
  });

  // Catches: a size by risk, a stop or a worst price counted from the price of now, 2,000 below where it gets in.
  it('counts from the price it gets in at, and never from the price of now', async () => {
    const tab = exchange().tab();
    const { preview } = await reviewed(tab, buyAbove({ size: { in: 'quote', amount: '5200' } }));
    expect(Number(preview.size)).toBeCloseTo(0.099, 3);
    expect(preview.worst).toBe('52260');
    expect(Number(preview.margin)).toBeGreaterThan(1000);
    // a stop above the price of now and below the breakout is a good one
    expect((await reviewed(tab, buyAbove({ stop: '50500' }))).preview.ownAt?.stop).toBe('50500');
    const risk = (await reviewed(tab, buyAbove({ size: { in: 'risk', amount: '100' } }))).preview;
    expect(-Number(risk.ifStop)).toBeLessThanOrEqual(100);
    expect(-Number(risk.ifStop)).toBeGreaterThan(90);
  });

  it('can have a limit, and waits there where the limit is less good than the market', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, buyAbove({ kind: 'limit', price: '52100' }));
    expect(made.words).toContain('Buy 0.1 BTC at 52,100 or better');
    expect(made.words).not.toContain('at once');
    await sent(tab, made);
    expect(waits(x)).toEqual(['buy 0.1 opens at 52000 limit 52100']);
  });

  // Catches: one that fires on the spot, and words from our service that nobody understands.
  it('refuses a price the market has passed, and a stop on the wrong side', async () => {
    const tab = exchange().tab();
    expect(await refusal(tab, buyAbove({ when: '49000', stop: '48000' }))).toBe(
      'BTC is at 50,000, already above 49,000. To buy lower, use a limit order.',
    );
    expect(await refusal(tab, sellBelow({ when: '51000', stop: '52000' }))).toBe(
      'BTC is at 50,000, already below 51,000. To sell higher, use a limit order.',
    );
    expect(await refusal(tab, buyAbove({ stop: '52500' }))).toContain('has to be below 52,000');
    expect(await refusal(tab, buyAbove({ kind: 'limit', price: '52100', target: '52050' }))).toContain('has to be above 52,100');
    expect(await refusal(tab, buyAbove({ when: '' }))).toBe('Set the price it waits for, above zero.');
    expect(await refusal(tab, buyAbove({ trail: { by: 'percent', away: '2' } }))).toContain('once the order has filled');
  });

  it('is refused where nobody would set its stop, and asks for that first', async () => {
    const x = exchange();
    x.state.stopsAllowed = false;
    expect(await refusal(x.tab(), buyAbove())).toContain('Allow INTAFACED to place the stop loss once it does.');
    expect(await refusal(x.tab(), buyAbove({ stop: 'none' }))).toBe('taken');
    const other = exchange();
    other.state.breakouts = false;
    expect(await refusal(other.tab(), buyAbove())).toContain("aren't possible in BTC");
  });

  it('is turned down when the price got there between the review and the press', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, buyAbove());
    x.priceTo(BTC, '52500');
    expect(await sent(tab, made)).toMatchObject({ result: 'refused', words: expect.stringContaining('already above 52,000') });
    expect([x.held(BTC), waits(x)]).toEqual(['0', []]);
  });

  // Catches: a lost answer, a reload or a second window that places it twice.
  it('is never there twice after a lost answer', async () => {
    const x = exchange();
    const tab = x.tab();
    x.faults.set(BTC, 'cut after');
    const out = await press(tab, buyAbove());
    expect(['accepted', 'unanswered']).toContain(out.result);
    x.faults.delete(BTC);
    const again = x.tab();
    const made = await again.review(buyAbove());
    if (!('refused' in made)) await sent(again, made);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(waits(x)).toEqual(['buy 0.1 opens at 52000']);
  });

  it('adds to a trade with its stop, and the added part gets that stop too', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove({ when: undefined, stop: '48000', size: { in: 'base', amount: '0.4' } }));
    const made = await reviewed(tab, buyAbove({ stop: 'none', cover: 'as meant' }));
    expect(made.preview.cover).toMatchObject({ stop: '48000', taken: true });
    await sent(tab, made);
    x.priceTo(BTC, '52000');
    expect(x.held(BTC)).toBe('0.5');
    expect(waits(x)).toEqual(['sell 0.4 closes at 48000', 'sell 0.1 closes at 48000']);
  });

  // Catches: three losses in one paragraph right above the rows that say the same three.
  it('adds to a trade with a stop of its own, and says its losses once, in the rows', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove({ when: undefined, stop: '48000', size: { in: 'base', amount: '0.4' } }));
    const made = await reviewed(tab, buyAbove());
    const { near, reach, at, whole } = stopOf(made.preview);
    expect([at, near, reach?.makes, whole].every(Boolean)).toBe(true);
    expect(made.words).toContain('est. loss on this order');
    expect(reviewLine(made)).toBe(
      'Buy 0.1 BTC at market, at no more than 52,260, once the mark price rises to 52,000. The exchange holds the order, also with this page closed. Estimates include fees. A stop loss can fill at a worse price or fail to fill. BTC leverage stays at 5×, cross margin. INTAFACED places the stop loss once it fills.',
    );
  });

  it('moves with its stop, and only one of it ever stands there', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove());
    const id = x.resting(BTC)[0]!.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'change order', orderId: id, price: '52500' });
    expect(made.words).toContain('from 52,000 to 52,500');
    expect(made.words).toContain('Stop loss at 51,000');
    await sent(tab, made);
    expect(waits(x)).toEqual(['buy 0.1 opens at 52500']);
    x.priceTo(BTC, '52500');
    expect([x.held(BTC), waits(x)]).toEqual(['0.1', ['sell 0.1 closes at 51000']]);
  });

  it('keeps the distance of its limit when it moves', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove({ kind: 'limit', price: '52100' }));
    const id = x.resting(BTC)[0]!.venueClientOrderId!;
    await press(tab, { do: 'change order', orderId: id, price: '53000', size: '0.2' });
    expect(waits(x)).toEqual(['buy 0.2 opens at 53000 limit 53100']);
  });

  // Catches: an order the price jumped past that still reads as a breakout, can't be moved, or loses its stop when it is.
  it('rests at its limit after a jump past it, and moves from there with its stop', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove({ kind: 'limit', price: '52100' }));
    x.priceTo(BTC, '52500');
    expect([x.held(BTC), x.resting(BTC)[0]!.trigger?.state]).toEqual(['0', 'triggered']);
    const id = x.resting(BTC)[0]!.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'change order', orderId: id, price: '52300' });
    expect(made.words).toContain('from 52,100 to 52,300');
    expect(made.words).toContain('Its stop loss at 51,000 stays with it.');
    await sent(tab, made);
    expect(waits(x)).toEqual(['buy 0.1 opens at 52300 limit 52300', 'sell 0.1 closes at 51000']);
    x.priceTo(BTC, '52290');
    expect([x.held(BTC), waits(x)]).toEqual(['0.1', ['sell 0.1 closes at 51000']]);
  });

  it('gets its stop where it fills at its limit after such a jump', async () => {
    const x = exchange();
    await press(x.tab(), buyAbove({ kind: 'limit', price: '52100' }));
    x.priceTo(BTC, '52500');
    x.priceTo(BTC, '52100');
    expect([x.held(BTC), waits(x)]).toEqual(['0.1', ['sell 0.1 closes at 51000']]);
  });

  it('is not moved once it has fired', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove());
    const id = x.resting(BTC)[0]!.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'change order', orderId: id, price: '52500' });
    x.priceTo(BTC, '52000');
    expect((await sent(tab, made)).result).toBe('refused');
    expect([x.held(BTC), waits(x)]).toEqual(['0.1', ['sell 0.1 closes at 51000']]);
  });

  it('is cancelled with its stop', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buyAbove());
    const id = x.resting(BTC)[0]!.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'cancel', market: BTC, orders: [id] });
    expect(made.words).toBe('Cancel your order: buy 0.1 BTC once the price rises to 52,000. Its stop loss at 51,000 is cancelled too.');
    await sent(tab, made);
    x.priceTo(BTC, '53000');
    expect([x.held(BTC), waits(x), x.state.owed]).toEqual(['0', [], []]);
  });
});
