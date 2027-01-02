import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';
import { exitTold } from '../figures';
import { wayOutBps } from './so-far';
import { trailBegins, trailTo } from './trail';

const BTC = 'BTC-PERP';
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-31T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function press(tab: Orders, draft: Draft): Promise<Outcome> {
  let done = false;
  const job = reviewed(tab, draft).then((made) => tab.send(made));
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  const answer = await job;
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
const TWO = { by: 'percent', away: '2' } as const;
const buy = (over: object = {}): Draft => ({
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.4' },
  kind: 'market',
  stop: '48000',
  target: 'none',
  ...over,
});
const follow = (trail: { by: 'percent' | 'price'; away: string }): Draft => ({
  do: 'protect',
  market: BTC,
  stop: 'keep',
  trail,
  target: 'keep',
});
const world = () => {
  const x = exchange();
  x.state.trails = true;
  return { x, tab: x.tab(), stops: () => x.resting(BTC).filter((o) => o.trigger?.role === 'stop_loss') };
};

describe('a stop that follows the price', () => {
  it('goes out with the order as one stop, says who moves it, and closes the trade where the price turned', async () => {
    const { x, tab, stops } = world();
    const made = await reviewed(tab, buy({ trail: TWO }));
    expect(made.preview).toMatchObject({ trail: TWO, exits: { stop: '49000' } });
    expect(made.words).toContain(
      'It trails 2% behind the highest price BTC reaches and only moves up. The exchange moves it, also when INTAFACED is closed or down.',
    );
    expect(await press(tab, buy({ trail: TWO }))).toMatchObject({ result: 'accepted' });
    expect(stops()).toMatchObject([{ amount: '0.4', trigger: { price: '49000', trail: { by: 'percent', retracement: '2' } } }]);
    x.priceTo(BTC, '55000');
    x.priceTo(BTC, '54000');
    expect(stops()[0]?.trigger?.price).toBe('53900');
    x.priceTo(BTC, '53900');
    expect(x.held(BTC)).toBe('0');
  });

  // Catches: a trade sized by its loss whose review reads as if the stop stayed where it begins.
  it('says that it follows however the size was asked for', async () => {
    const { x } = world();
    x.alone(BTC, '10000');
    const tab = x.tab({ depth: () => ({ bids: [], asks: [{ price: '50001', size: '1' }] }) });
    for (const size of [
      { in: 'risk', amount: '50' },
      { in: 'quote', amount: '5000' },
      { in: 'free', amount: '0.5' },
    ] as const) {
      const made = await reviewed(tab, buy({ trail: TWO, size }));
      expect(made.words).toContain('Stop loss from 49,000');
      expect(made.words).toContain('It trails 2% behind the highest price BTC reaches');
    }
  });

  // Catches: more of a trade whose stop follows the price getting one that stays behind while the price rises.
  it('gives what is added a stop that follows as far behind, and says it where one stays', async () => {
    const { x, tab, stops } = world();
    await press(tab, buy({ trail: TWO }));
    x.priceTo(BTC, '52000');
    const more = buy({ stop: 'none', cover: 'as meant', size: { in: 'base', amount: '0.1' } });
    const made = await reviewed(tab, more);
    expect(made.preview.cover).toMatchObject({ taken: true, trail: TWO, stop: '50960' });
    expect(made.words).toContain('The added 0.1 BTC gets a stop loss of its own from 50,960');
    expect(made.words).toContain('It trails 2% behind the highest price BTC reaches');
    expect(await press(tab, more)).toMatchObject({ result: 'accepted' });
    x.priceTo(BTC, '55000');
    expect(stops().map((o) => [o.amount, o.trigger?.price])).toEqual(
      expect.arrayContaining([
        ['0.4', '53900'],
        ['0.1', '53900'],
      ]),
    );
    const written = await reviewed(tab, { ...more, stop: '53900' } as Draft);
    expect(written.preview.cover).toMatchObject({ taken: true, still: true, stop: '53900' });
    expect(written.words).toContain('This stop loss is fixed. The existing one still trails the price.');
    const rungs = await reviewed(tab, {
      do: 'ladder',
      market: BTC,
      side: 'long',
      size: { in: 'base', amount: '0.03' },
      from: '54000',
      to: '54500',
      count: 3,
      stop: 'none',
      target: 'none',
      cover: 'as meant',
    });
    expect(rungs.words).toContain('This stop loss is fixed. The existing one still trails the price.');
    x.priceTo(BTC, '53900');
    expect(x.held(BTC)).toBe('0');
  });

  it('takes the place of a stop that stands: the new one first, then the old one goes, and one is left', async () => {
    const { x, tab, stops } = world();
    await press(tab, buy());
    const [old] = stops();
    const made = await reviewed(tab, follow(TWO));
    expect(made.words).toContain('After that the stop loss at 48,000 is cancelled.');
    expect(made.preview).toMatchObject({ trail: TWO, exits: { stop: '49000' }, stood: { stop: '48000' } });
    expect(await press(tab, follow(TWO))).toMatchObject({ result: 'accepted' });
    expect(stops()).toMatchObject([{ trigger: { price: '49000', trail: { retracement: '2' } } }]);
    expect(stops()[0]!.venueClientOrderId).not.toBe(old!.venueClientOrderId);
    expect(x.cancels).toHaveLength(1);
  });

  // Catches: a stop that was asked to follow and stays where it began, where no one stop for the whole trade stood before.
  it('follows where the trade had no stop, or several that each covered a part', async () => {
    const { x, tab, stops } = world();
    await press(tab, buy({ stop: 'none' }));
    expect(await press(tab, follow(TWO))).toMatchObject({ result: 'accepted' });
    expect(stops()).toMatchObject([{ amount: '0.4', trigger: { price: '49000', trail: { by: 'percent', retracement: '2' } } }]);
    await press(tab, buy({ stop: '48000', size: { in: 'base', amount: '0.1' } }));
    expect(stops()).toHaveLength(2);
    await press(tab, follow({ by: 'percent', away: '1' }));
    expect(stops()).toMatchObject([{ amount: '0.5', trigger: { price: '49500', trail: { retracement: '1' } } }]);
    x.priceTo(BTC, '55000');
    x.priceTo(BTC, '54450');
    expect(x.held(BTC)).toBe('0');
  });

  it('changes its distance, goes back to a fixed price, and comes off', async () => {
    const { tab, stops } = world();
    await press(tab, buy({ trail: TWO }));
    await press(tab, follow({ by: 'price', away: '500' }));
    expect(stops()).toMatchObject([{ trigger: { price: '49500', trail: { by: 'price', retracement: '500' } } }]);
    await press(tab, { do: 'protect', market: BTC, stop: '49000', target: 'keep' });
    expect(stops()).toHaveLength(1);
    expect(stops()[0]!.trigger).toMatchObject({ price: '49000' });
    expect(stops()[0]!.trigger!.trail).toBeUndefined();
    await press(tab, { do: 'protect', market: BTC, stop: 'none', target: 'keep' });
    expect(stops()).toEqual([]);
  });

  // Catches: "all stops to entry" that quietly turns a trail somebody chose into a fixed price.
  it('keeps trailing when every stop goes to its entry in one press', async () => {
    const { x, tab, stops } = world();
    await press(tab, buy({ trail: { by: 'percent', away: '8' } }));
    x.priceTo(BTC, '52000');
    expect(await tab.review({ do: 'protect all', stops: [{ market: BTC, stop: 'entry' }] })).toMatchObject({ refused: 'next.stop_trails' });
    expect(stops()).toMatchObject([{ trigger: { trail: { retracement: '8' } } }]);
  });

  // Catches: "the stop losses at 49,000 and 49,000 are cancelled", and nothing about what the person gives up with them.
  it('says that it ends following when a fixed price takes the place of several at one price', async () => {
    const { tab, stops } = world();
    await press(tab, buy({ trail: TWO }));
    await press(tab, buy({ trail: TWO }));
    expect(stops()).toHaveLength(2);
    const still: Draft = { do: 'protect', market: BTC, stop: '48500', target: 'keep' };
    expect((await reviewed(tab, still)).words).toBe(
      'Set the stop loss of your BTC long at a mark price of 48,500, for all of it. Your stop loss no longer trails the price. After that the stop losses at 49,000 are cancelled.',
    );
    expect(await press(tab, still)).toMatchObject({ result: 'accepted' });
    expect(stops()).toMatchObject([{ amount: '0.8', trigger: { price: '48500' } }]);
    expect((await reviewed(tab, follow({ by: 'percent', away: '3' }))).words).not.toContain('no longer follows');
  });

  it('does nothing when it follows at that distance already, also after the price has moved', async () => {
    const { x, tab } = world();
    await press(tab, buy({ trail: TWO }));
    x.priceTo(BTC, '55000');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await tab.review(follow({ by: 'percent', away: '2.0' }))).toMatchObject({ refused: 'next.no_change' });
  });

  // Catches: the page of a stop nobody changed counting from a new one that would begin at the price of now (#22040).
  it('counts from where it stands while its distance is the same, and from a new beginning once it is another', async () => {
    const { x, tab } = world();
    await press(tab, buy({ trail: TWO }));
    x.priceTo(BTC, '55000');
    x.priceTo(BTC, '54500');
    // A screen opened now: each look is drawn again once what it asked for is there.
    const page = x.tab();
    for (let look = 0; look < 2; look += 1) {
      page.preview(follow(TWO));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    const [same, still] = [page.preview(follow(TWO)), page.preview({ do: 'protect', market: BTC, stop: '53900', target: 'keep' })];
    expect(same.exits?.stop).toBe('53900');
    expect(same.aheadIfStop).not.toBeNull();
    expect(same.aheadIfStop).toBe(still.aheadIfStop);
    expect(same.ifStop).toBe(still.ifStop);
    expect(page.preview(follow({ by: 'percent', away: '1' })).exits?.stop).toBe('53955');
  });

  // Catches: after an addition two stops follow alike, and the page nobody changed still quoted one that would begin at the price of now.
  it('counts several that follow alike from where they stand', async () => {
    const { x, tab } = world();
    await press(tab, buy({ trail: TWO }));
    await press(tab, buy({ trail: TWO }));
    x.priceTo(BTC, '55000');
    x.priceTo(BTC, '54500');
    await vi.advanceTimersByTimeAsync(5_000);
    await reviewed(tab, follow({ by: 'percent', away: '3' }));
    const f = tab.seen(BTC)!;
    const stop = exitTold(
      f.positions.find((one) => one.symbol === BTC)!,
      f.orders,
      'stop_loss',
      { sum: f.soFar ?? null, bps: wayOutBps(f) },
    );
    expect(stop).toMatchObject({ trigger: '53900', trail: TWO, ahead: expect.stringMatching(/^-\d/) });
    const stands = tab.preview({ do: 'protect', market: BTC, stop: 'keep', target: 'keep' });
    expect(stands).toMatchObject({ exits: { stop: '53900' }, aheadIfStop: stop!.ahead });
  });

  it('is dragged to another distance, and keeps following', async () => {
    const { tab, stops } = world();
    await press(tab, buy({ trail: TWO }));
    expect(await press(tab, { do: 'change order', orderId: stops()[0]!.venueClientOrderId!, price: '48500' })).toMatchObject({
      result: 'accepted',
    });
    expect(stops()).toMatchObject([{ trigger: { price: '48500', trail: { by: 'percent', retracement: '3' } } }]);
  });

  it('goes on following on the part that filled when the rest of its order is cancelled', async () => {
    const { x, tab, stops } = world();
    await press(tab, buy({ kind: 'limit', price: '49000', trail: TWO }));
    const entry = x.resting(BTC).find((o) => !o.trigger)!.venueClientOrderId!;
    x.fill(entry, '0.1');
    const made = await reviewed(tab, { do: 'cancel', orders: [entry], market: BTC });
    expect(made.words).toContain('Your 2% trailing stop is put back on the 0.1.');
    expect(await press(tab, { do: 'cancel', orders: [entry], market: BTC })).toMatchObject({ result: 'accepted' });
    expect(stops()).toMatchObject([{ remaining: '0.1', trigger: { trail: { by: 'percent', retracement: '2' } } }]);
  });

  it('is refused where the exchange has none, and no plain stop or bare order goes out in its place', async () => {
    const { x, tab } = world();
    x.state.trails = false;
    expect(await tab.review(buy({ trail: TWO }))).toMatchObject({ refused: 'next.trail_not_offered' });
    expect(x.resting()).toEqual([]);
    expect(x.held(BTC)).toBe('0');
  });

  it('refuses a distance that is none', async () => {
    const { tab } = world();
    for (const away of ['0', '-1', '100', '2.005', ''])
      expect(await tab.review(buy({ trail: { by: 'percent', away } })), away).toHaveProperty('refused');
  });
});

describe('the sums of a trail', () => {
  it('begins behind the price of a long and above that of a short', () => {
    expect(trailBegins(TWO, 'long', '50000', { tickSize: '1' })).toBe('49000');
    expect(trailBegins(TWO, 'short', '50000', { tickSize: '1' })).toBe('51000');
    expect(trailBegins({ by: 'price', away: '60000' }, 'long', '50000', { tickSize: '1' })).toBeNull();
  });
  it('turns a place on the chart into a distance, and has none on the wrong side', () => {
    expect(trailTo(TWO, 'long', '50000', '48500')).toEqual({ by: 'percent', away: '3' });
    expect(trailTo({ by: 'price', away: '10' }, 'short', '50000', '50750')).toEqual({ by: 'price', away: '750' });
    expect(trailTo(TWO, 'long', '50000', '50500')).toBeNull();
  });
});

// Hyperliquid: such a stop is an action of its own, without a name of ours (its test network, 1 Jan 2027).
describe('where a stop that follows goes out alone', () => {
  const alone = (over: object = {}) => {
    const made = world();
    Object.assign(made.x.state, { trailsAlone: true, severalTargets: true, byPart: true, ...over });
    return made;
  };
  const shown = (orders: ReturnType<ReturnType<typeof alone>['stops']>) =>
    orders.map((o) => [o.amount, o.trigger?.price, o.trigger?.trail?.retracement]);

  it('leaves with a plain stop, and the one that follows takes its place once the trade is open', async () => {
    const { x, tab, stops } = alone();
    const made = await reviewed(tab, buy({ trail: TWO }));
    expect(made.words).toContain('It trails 2% behind the highest price BTC reaches');
    expect(await press(tab, buy({ trail: TWO }))).toMatchObject({ result: 'accepted', protected: true });
    expect(shown(stops())).toEqual([['0.4', '49000', '2']]);
    x.priceTo(BTC, '55000');
    x.priceTo(BTC, '53900');
    expect(x.held(BTC)).toBe('0');
  });

  it('follows for all of an order with several targets, which keep standing', async () => {
    const { x, tab, stops } = alone();
    const targets = [
      { at: '55000', share: '0.5' },
      { at: '60000', share: '0.5' },
    ];
    await press(tab, buy({ trail: TWO, target: '55000', targets }));
    expect(shown(stops())).toEqual([['0.4', '49000', '2']]);
    x.priceTo(BTC, '55000');
    expect([x.held(BTC), x.resting(BTC).filter((o) => o.trigger?.role === 'take_profit').length]).toEqual(['0.2', 1]);
  });

  it('keeps the plain stop and says so when the one that follows is refused, and only what filled is guarded', async () => {
    const { x, tab, stops } = alone();
    x.faults.set(BTC, 'half');
    await press(tab, buy({ trail: TWO }));
    expect(shown(stops())).toEqual([['0.2', '49000', '2']]);
    const other = alone();
    let n = 0;
    other.x.state.onTheWay = () => {
      n += 1;
      if (n === 2) other.x.faults.set(BTC, 'stops');
    };
    const answer = await press(other.tab, buy({ trail: TWO }));
    expect(answer).toMatchObject({ result: 'accepted', protected: true });
    expect(JSON.stringify(answer)).toContain("Your stop loss is at 49,000 and doesn't trail the price.");
    expect(shown(other.stops())).toEqual([['0.4', '49000', undefined]]);
  });

  it('is set on an open trade, gets another distance and is taken off, each by its number', async () => {
    const { tab, stops } = alone();
    await press(tab, buy());
    expect(await press(tab, follow(TWO))).toMatchObject({ result: 'accepted' });
    expect(shown(stops())).toEqual([['0.4', '49000', '2']]);
    expect(await press(tab, follow({ by: 'percent', away: '3' }))).toMatchObject({ result: 'accepted' });
    expect(shown(stops())).toEqual([['0.4', '48500', '3']]);
    expect(await press(tab, { do: 'protect', market: BTC, stop: 'none', target: 'keep' })).toMatchObject({ result: 'accepted' });
    expect(stops()).toEqual([]);
  });

  it('is refused on an order that waits, and what is added at a limit gets a stop that stays', async () => {
    const { tab, stops } = alone();
    expect(await tab.review(buy({ trail: TWO, kind: 'limit', price: '49500' }))).toMatchObject({ refused: 'next.trail_once_open' });
    await press(tab, buy({ trail: TWO }));
    const more = buy({ kind: 'limit', price: '49500', stop: 'none', cover: 'as meant', size: { in: 'base', amount: '0.1' } });
    const made = await reviewed(tab, more);
    expect(made.preview.cover).toMatchObject({ taken: true, still: true });
    await press(tab, more);
    expect(shown(stops())).toEqual(
      expect.arrayContaining([
        ['0.4', '49000', '2'],
        ['0.1', '49000', undefined],
      ]),
    );
  });
});
