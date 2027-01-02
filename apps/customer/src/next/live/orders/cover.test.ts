/** A stop keeps the size it was placed with, so what an order adds to a position has none unless the order brings it along. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewLine, stopOf, targetOf } from '../../base/exits';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { compare, dec, sumOf } from '../../../data/decimal';
import type { Orders } from './engine';
import { exchange, type Exchange, type Fault } from './exchange.testkit';

const BTC = 'BTC-PERP';
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

const open = (amount: string, stop: string, over = {}): Draft =>
  ({ do: 'open', market: BTC, side: 'long', size: { in: 'base', amount }, kind: 'market', stop, target: 'none', ...over }) as Draft;
const adds = (cover: 'as meant' | 'yes' | 'no', over = {}) => open('0.2', 'none', { cover, ...over });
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
const stops = (x: Exchange) =>
  x
    .resting(BTC)
    .filter((o) => o.trigger && !o.waitsForEntry)
    .map((o) => `${o.remaining} at ${o.trigger!.price}`);
const holds = (x: Exchange): boolean =>
  compare(sumOf(x.resting(BTC).flatMap((o) => (o.trigger && !o.waitsForEntry ? [dec(o.remaining)!] : []))), dec(x.held(BTC))!) >= 0;
/** A long of 0.4 with one stop for this much of it. */
async function holding(x: Exchange, covers = '0.4'): Promise<Orders> {
  const tab = x.tab();
  await press(tab, open('0.4', covers === '0.4' ? '48000' : 'none'));
  if (covers !== '0.4')
    x.place({
      symbol: BTC,
      side: 'sell',
      type: 'market',
      amount: covers,
      price: '48000',
      reduceOnly: true,
      trigger: { price: '48000', source: 'mark', role: 'stop_loss' },
    });
  return tab;
}

describe('an order that adds to a position with a stop', () => {
  // Catches: "risk $50" on a coin that is held already told as what the whole trade loses at all of its stops.
  it('speaks for the order first, and names the whole trade beside it', async () => {
    const tab = await holding(exchange());
    const { preview } = await reviewed(tab, open('', '49500', { size: { in: 'risk', amount: '50' } }));
    const { at, makes, near, reach, whole } = stopOf(preview);
    expect(at).toBe('49500');
    expect(preview.effect).toBe('adds');
    expect(-Number(makes)).toBeGreaterThan(49);
    expect(-Number(makes)).toBeLessThanOrEqual(50);
    expect(-Number(near)).toBeLessThan(38);
    expect(-Number(whole)).toBeGreaterThan(700);
    // This order's own as well, and never the whole trade's.
    expect(reach?.price).toBe('44550');
    expect(-Number(reach?.makes)).toBeLessThan(700);
    // Held with a stop at 48,000, which is met first: it never stands beside what an order with a farther one makes at its own.
    const wide = (await reviewed(tab, open('0.1', '47000', { target: '56000' }))).preview;
    expect(wide.exits).toMatchObject({ stop: '48000' });
    expect(stopOf(wide)).toMatchObject({ at: '47000', makes: wide.ownIfStop });
    expect(targetOf(wide)).toEqual({
      at: '56000',
      makes: wide.filled!.ifTarget,
      held: false,
      limit: { price: wide.worst, makes: wide.ownIfTarget },
    });
  });

  // Catches: the target of the part held before standing on the review of an order it doesn't belong to, with a dash for what it makes (#17746).
  it('leaves out a target that covers only the part held before, and never calls it none', async () => {
    const x = exchange(),
      tab = await holding(x);
    x.place({
      symbol: BTC,
      side: 'sell',
      type: 'market',
      amount: '0.4',
      price: '56000',
      reduceOnly: true,
      trigger: { price: '56000', source: 'mark', role: 'take_profit' },
    });
    const { preview } = await reviewed(tab, open('0.1', '49500'));
    expect(preview.exits?.target).toBe('56000');
    expect(targetOf(preview)).toEqual({ at: null, makes: null, held: true, limit: null });
    const alone = (await reviewed(await holding(exchange()), open('0.1', '49500'))).preview;
    expect(targetOf(alone)).toEqual({ at: null, makes: null, held: false, limit: null });
  });

  // Catches: a part that is open without a stop although the person never chose that.
  it('takes the stop along where it was for all of it, signed as one action, and says what the exchange holds', async () => {
    const x = exchange();
    const tab = await holding(x);
    const made = await reviewed(tab, adds('as meant'));
    expect(made.preview).toMatchObject({
      cover: { stop: '48000', adds: '0.2', was: 'all', taken: true },
      stops: { covers: '0.6', of: '0.6' },
      problems: [],
    });
    // 0.2 from 50,250 at worst to 48,000 and 5.5 in 10,000 each way
    expect(made.words).toContain('The added 0.2 BTC gets your stop loss at 48,000 too: est. loss on this order');
    expect(made.words).toContain('The stop losses cover all 0.6 BTC.');
    // Catches: the review repeating in one long paragraph the losses that stand in the rows under it (#23782).
    expect(reviewLine(made)).toContain(
      'The added 0.2 BTC gets the same stop loss. Estimates include fees. A stop loss can fill at a worse price or fail to fill.',
    );
    expect(reviewLine(made)).not.toMatch(/est\. loss/);
    const before = x.state.submits;
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted', filled: '0.2', protected: true });
    expect([x.state.submits - before, x.held(BTC), stops(x)]).toEqual([1, '0.6', ['0.4 at 48000', '0.2 at 48000']]);
    x.priceTo(BTC, '47900');
    expect([x.held(BTC), stops(x)]).toEqual(['0', []]);
  });

  it('leaves it as it was at a word, and then never calls the whole of it protected', async () => {
    const x = exchange();
    const tab = await holding(x);
    const made = await reviewed(tab, adds('no'));
    expect(made.preview.cover).toEqual({ stop: '48000', adds: '0.2', was: 'all', taken: false });
    expect(made.words).toContain('The stop losses cover 0.4 of 0.6 BTC. The rest has no stop loss.');
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted', protected: false });
    expect(stops(x)).toEqual(['0.4 at 48000']);
  });

  it('only offers it where the stop was for a part, and then covers no more than what is added', async () => {
    const x = exchange();
    const tab = await holding(x, '0.1');
    expect((await reviewed(tab, adds('as meant'))).preview.cover).toEqual({ stop: '48000', adds: '0.2', was: 'part', taken: false });
    const made = await reviewed(tab, adds('yes'));
    expect(made.preview).toMatchObject({ cover: { taken: true }, stops: { covers: '0.3', of: '0.6' } });
    expect(made.words).toContain('The stop losses cover 0.3 of 0.6 BTC. The rest has no stop loss.');
    // Not whole: the review says it in full.
    expect(reviewLine(made)).toBe(made.words);
    // The exchange takes the order and turns its stop down: it is set on its own, for this order and not for what was left bare on purpose.
    x.state.onTheWay = () => {
      x.faults.set(BTC, 'stops');
      x.state.onTheWay = () => x.faults.delete(BTC);
    };
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted', protected: false });
    expect(stops(x)).toEqual(['0.1 at 48000', '0.2 at 48000']);
  });

  it('counts a stop of its own at the same price as that one, and leaves any other price alone', async () => {
    const x = exchange();
    const tab = await holding(x);
    expect((await reviewed(tab, open('0.2', '48000', { cover: 'as meant' }))).preview.cover).toMatchObject({ taken: true });
    const other = await reviewed(tab, open('0.2', '49000', { cover: 'as meant' }));
    expect(other.preview).not.toHaveProperty('cover');
    expect(other.words).toContain('Stop loss at 49,000: est. loss');
    const silent = await reviewed(tab, open('0.2', 'none'));
    expect(silent.preview).not.toHaveProperty('cover');
  });

  // After Half the stop is still for the old size, and closes what comes back too.
  it('offers nothing where the stop is large enough already, or where there is none', async () => {
    const x = exchange();
    const tab = await holding(x);
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market' });
    const back = await reviewed(tab, adds('as meant'));
    expect(back.preview).not.toHaveProperty('cover');
    expect(back.words).toContain('The stop losses cover all 0.4 BTC.');
    const bare = exchange();
    const other = bare.tab();
    await press(other, open('0.4', 'none'));
    expect((await reviewed(other, adds('as meant'))).preview).not.toHaveProperty('cover');
  });

  it.each<readonly [string, object, (x: Exchange) => void, string]>([
    ['a limit past the stop', { kind: 'limit', price: '47000' }, () => {}, 'Your stop at 48,000 would fire before this order fills.'],
    [
      'parts that nobody may cover',
      { kind: 'limit', price: '49000' },
      (x: Exchange) => void (x.state.stopsAllowed = false),
      'A limit order can fill in parts. Allow INTAFACED to set your stop on each part first, or trade at market.',
    ],
    [
      'an exchange that would close it first',
      {},
      (x: Exchange) => void (x.state.ends = '48500'),
      'This trade would be liquidated near 48,500, before your stop loss can fill.',
    ],
  ])('says why it can not go along, and sends the order as it was written: %s', async (_, over, change, why) => {
    const x = exchange();
    const tab = await holding(x);
    change(x);
    const made = await reviewed(tab, adds('as meant', over));
    expect(made.preview.cover).toMatchObject({ taken: false, why });
    expect(made.words).toContain(why);
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
    expect(stops(x)).toEqual(['0.4 at 48000']);
    // Somebody who insists is refused, and never gets the order without it.
    expect(await tab.review(adds('yes', over))).toHaveProperty('refused');
  });

  it('waits with a limit order and is there with the first fill', async () => {
    const x = exchange();
    const tab = await holding(x);
    const made = await reviewed(tab, adds('as meant', { kind: 'limit', price: '49000' }));
    expect(made.words).toContain('Once it fills, the stop losses cover all 0.6 BTC.');
    await sent(tab, made);
    x.priceTo(BTC, '49000');
    expect([x.held(BTC), stops(x)]).toEqual(['0.6', ['0.4 at 48000', '0.2 at 48000']]);
  });
});

describe('the stop on the exchange is the truth', () => {
  it('sends nothing when the old stop fired, or moved, since the review', async () => {
    const x = exchange();
    const tab = await holding(x);
    const made = await reviewed(tab, adds('as meant'));
    x.priceTo(BTC, '47900');
    x.priceTo(BTC, '50000');
    const before = x.state.submits;
    expect(await sent(tab, made)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(x.state.submits).toBe(before);
  });

  // Catches: sending on a stop that fired (#18247, #18617). The fill above changes the position too, but a trigger alone need not.
  it.each(['add', 'reprice', 'protect'])('requires another review when a stop fires before any fill: %s', async (way) => {
    const x = exchange();
    const tab = await holding(x);
    const stop = x.resting(BTC)[0]!;
    const draft = async (): Promise<Draft> => {
      if (way === 'protect') return { do: 'protect', market: BTC, stop: '49000', target: 'keep' };
      if (way === 'add') return adds('as meant');
      await press(tab, adds('no', { kind: 'limit', price: '49500' }));
      return { do: 'change order', orderId: x.resting(BTC).find((o) => !o.trigger)!.venueClientOrderId!, price: '49400' };
    };
    const order = await draft();
    const made = await reviewed(tab, order);
    if (way !== 'protect') expect(made.preview.stops).toEqual({ covers: way === 'add' ? '0.6' : '0.4', of: '0.6' });
    x.orders.set(stop.venueClientOrderId!, {
      ...stop,
      trigger: { ...stop.trigger!, state: 'triggered', triggeredAt: new Date().toISOString() },
    });
    const before = x.state.submits;
    expect(await sent(tab, made)).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect([x.state.submits, x.held(BTC)]).toEqual([before, '0.4']);
    if (way !== 'protect') {
      const fresh = await reviewed(tab, order);
      expect(fresh.preview.stops).toEqual({ covers: '0', of: '0.6' });
      expect(fresh.preview.cover).toBeUndefined();
    }
  });

  it('says that it is not protected when the old stop went while the order was on its way', async () => {
    const x = exchange();
    const tab = await holding(x);
    const [old] = x.resting(BTC);
    const made = await reviewed(tab, adds('as meant'));
    x.state.onTheWay = () => void x.orders.set(old!.venueClientOrderId!, { ...old!, status: 'canceled' });
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted', protected: false });
    expect(stops(x)).toEqual(['0.2 at 48000']);
  });

  // Catches: "your position has no stop" while the older one still stands, so that its owner sets a second one over it.
  it('names only the added part when the exchange turns its stop down and the older one stands', async () => {
    const x = exchange();
    const tab = await holding(x);
    const made = await reviewed(tab, adds('as meant'));
    x.faults.set(BTC, 'stops');
    const answer = await sent(tab, made);
    expect(answer).toMatchObject({ result: 'accepted', filled: '0.2', protected: false });
    const told = answer.result === 'accepted' ? (answer.parts ?? []).map((one) => one.words) : [];
    expect(told.at(-1)).toBe('The 0.2 BTC this order added has no stop loss: No stop today.');
    expect([x.held(BTC), stops(x)]).toEqual(['0.6', ['0.4 at 48000']]);
  });

  it('never says it when the account can not be read afterwards', async () => {
    const x = exchange();
    const tab = await holding(x);
    const made = await reviewed(tab, adds('as meant'));
    x.state.onTheWay = () => void (x.state.reads = false);
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted', filled: '0.2', protected: false });
  });

  // Catches: "protected" while a part has no stop, an order that goes out twice, or more bought than was confirmed.
  it.each<Fault | 'none'>(['none', 'orders', 'stops', 'cut before', 'cut after', 'half', 'nothing'])(
    'holds with two tabs, two presses each, another device and this fault: %s',
    async (fault) => {
      const x = exchange();
      const a = await holding(x);
      const [b, c] = [x.tab(), x.device()];
      const made = await Promise.all([a, b, c].map((tab) => reviewed(tab, adds('as meant'))));
      if (fault !== 'none') x.faults.set(BTC, fault);
      let done = false;
      const jobs = Promise.all(made.flatMap((one, i) => [[a, b, c][i]!.send(one), [a, b, c][i]!.send(one)])).finally(() => (done = true));
      while (!done) await vi.advanceTimersByTimeAsync(100);
      const answers = await jobs;
      expect(compare(dec(x.held(BTC))!, dec('0.6')!)).toBeLessThanOrEqual(0);
      if (answers.some((one) => one.result === 'accepted' && one.protected)) expect(holds(x)).toBe(true);
      if (x.held(BTC) === '0.6' && fault === 'none') expect(answers).toContainEqual(expect.objectContaining({ protected: true }));
    },
  );
});
