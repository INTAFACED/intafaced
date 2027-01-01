import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noBetter } from '../../base/cents';
import { add, places } from '../../base/dec';
import type { Draft, Outcome, Preview, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';
import { aimsOf, partsOf, shareOf, sharesWrong } from './targets';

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
const HALVES = [
  { at: '60000', share: '0.5' },
  { at: '55000', share: '0.5' },
];
const buy = (over: Partial<Extract<Draft, { do: 'open' }>> = {}): Draft => ({
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.4' },
  kind: 'market',
  stop: '48000',
  target: '55000',
  targets: HALVES,
  ...over,
});
const world = (over: Partial<ReturnType<typeof exchange>['state']> = {}) => {
  const x = exchange();
  Object.assign(x.state, { severalTargets: true, ...over });
  const targets = () =>
    x
      .resting(BTC)
      .filter((o) => o.trigger?.role === 'take_profit')
      .map((o) => [o.trigger?.price, o.amount]);
  return { x, tab: x.tab(), targets };
};

describe('several targets on one entry', () => {
  it('goes out as one order with its stop and each target, and each closes its own part', async () => {
    const { x, tab, targets } = world();
    const made = await reviewed(tab, buy());
    expect(made.words).toContain('Take profits: 0.2 BTC at 55,000 and 0.2 BTC at 60,000.');
    expect(made.preview.targets).toMatchObject([
      { at: '55000', size: '0.2' },
      { at: '60000', size: '0.2' },
    ]);
    expect(made.preview.exits).toEqual({ stop: '48000', target: '55000' });
    // Each part alone, added up, is the figure for all of it that a review leads with: from the price that is shown.
    const sum = add('0', ...made.preview.targets!.map((one) => one.makes!));
    expect(sum).toBe(noBetter(made.preview.filled!.ifTarget!));
    expect(await press(tab, buy())).toMatchObject({ result: 'accepted' });
    expect(targets()).toEqual([
      ['55000', '0.2'],
      ['60000', '0.2'],
    ]);
    x.priceTo(BTC, '55000');
    expect(x.held(BTC)).toBe('0.2');
    x.priceTo(BTC, '60000');
    expect(x.held(BTC)).toBe('0');
  });

  it('counts each part of a limit order that fills at once from its limit, like the figure for all of it', async () => {
    const { preview } = await reviewed(world().tab, buy({ kind: 'limit', price: '51000' }));
    const sum = add('0', ...preview.targets!.map((one) => one.makes!));
    expect(sum).toBe(noBetter(preview.ifTarget!));
  });

  // Catches: +$3.72 and +$7.73 over a total of +$11.46, each rounded by itself (#21962).
  it('says each part in cents that come to the total as it is written, before the trade and on it', async () => {
    const { x, tab } = world();
    const thirds = ['0.33', '0.33', '0.34'].map((share, i) => ({ at: ['53000', '56000', '59000'][i]!, share }));
    const parts = (preview: Preview) => preview.targets!.map((one) => one.makes!);
    for (const size of ['0.1', '0.077', '0.333']) {
      const entry = { size: { in: 'base', amount: size }, target: '53000', targets: thirds } as const;
      const market = (await reviewed(tab, buy(entry))).preview;
      const limit = (await reviewed(tab, buy({ ...entry, kind: 'limit', price: '49777' }))).preview;
      for (const [preview, whole] of [
        [market, market.filled!.ifTarget!],
        [limit, limit.ifTarget!],
      ] as const) {
        for (const one of parts(preview)) expect(places(one)).toBeLessThanOrEqual(2);
        expect(add('0', ...parts(preview))).toBe(noBetter(whole));
      }
      expect(parts(tab.preview(buy(entry)))).toEqual(parts(market));
    }
    await press(tab, buy({ size: { in: 'base', amount: '0.077' }, target: 'none', targets: undefined }));
    x.priceTo(BTC, '50777');
    const set: Draft = { do: 'protect', market: BTC, stop: 'keep', target: 'keep', targets: thirds };
    const { preview } = await reviewed(tab, set);
    expect(add('0', ...parts(preview))).toBe(noBetter(preview.aheadIfTarget!));
    expect(parts(tab.preview(set))).toEqual(parts(preview));
  });

  it('leaves the rest to the stop where they close less than all, and says so', async () => {
    const { tab, targets } = world();
    const some = buy({ targets: [{ at: '55000', share: '0.25' }] });
    const made = await reviewed(tab, some);
    expect(made.words).toContain('Take profit: 0.1 BTC at 55,000. The other 0.3 BTC has no take profit.');
    // No one figure says what the whole trade makes when three quarters of it go on.
    expect(made.preview.ifTarget).toBeNull();
    await press(tab, some);
    expect(targets()).toEqual([['55000', '0.1']]);
  });

  it('refuses in words what the exchange would not take', async () => {
    const { x, tab } = world();
    const why = async (draft: Draft) => {
      const made = await tab.review(draft);
      return 'refused' in made ? [made.refused, made.words] : 'taken';
    };
    const [one, two] = [HALVES[1]!, HALVES[0]!];
    expect(await why(buy({ targets: [one, { ...two, share: '0.6' }] }))).toEqual([
      'next.targets_too_much',
      'Your take profits close more than the whole trade. Reduce one.',
    ]);
    expect(await why(buy({ targets: [one, { ...two, at: '55000' }] }))).toMatchObject(['next.targets_same', expect.anything()]);
    expect(await why(buy({ targets: [one, { at: '47000', share: '0.5' }] }))).toEqual([
      'trade.protection_wrong_side',
      expect.stringContaining('For a long, take profit 2 has to be above'),
    ]);
    expect(await why(buy({ targets: [one, { at: '60000', share: '0' }] }))).toMatchObject(['next.target_share', expect.anything()]);
    x.state.severalTargets = false;
    expect(await why(buy())).toMatchObject(['next.several_not_offered', expect.anything()]);
  });

  // Catches: a change of the order that keeps only one of its targets, or gives each of them all of it.
  it('end with the order that waits for its price, and the review names them once', async () => {
    const { x, tab } = world();
    await press(tab, buy({ kind: 'limit', price: '45000', stop: '44000' }));
    const waits = x.resting(BTC).find((o) => !o.trigger)!;
    const cancel: Draft = { do: 'cancel', orders: [waits.venueClientOrderId!] };
    expect((await reviewed(tab, cancel)).words).toContain(
      'Its waiting stop loss at 44,000 and take profits at 55,000 and 60,000 also end.',
    );
    expect(await press(tab, cancel)).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)).toEqual([]);
  });

  it('come along in their shares when the order that waits is changed', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy({ kind: 'limit', price: '49500' }));
    const entry = x.resting(BTC).find((o) => !o.trigger)!;
    expect(await press(tab, { do: 'change order', orderId: entry.venueClientOrderId!, price: '49400', size: '0.2' })).toMatchObject({
      result: 'accepted',
    });
    expect(targets()).toEqual([
      ['55000', '0.1'],
      ['60000', '0.1'],
    ]);
  });
});

describe('the targets of an open trade', () => {
  it('are set together, and only the one that is moved moves', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy({ target: 'none', targets: undefined }));
    const set: Draft = { do: 'protect', market: BTC, stop: 'keep', target: 'keep', targets: HALVES };
    expect((await reviewed(tab, set)).words).toBe(
      'Set take profit on 0.2 of your 0.4 BTC long at a mark price of 55,000. Set take profit on 0.2 of your 0.4 BTC long at a mark price of 60,000.',
    );
    expect(await press(tab, set)).toMatchObject({ result: 'accepted' });
    const far = x.resting(BTC).find((o) => o.trigger?.price === '60000')!;
    const moved: Draft = { do: 'change order', orderId: far.venueClientOrderId!, price: '62000' };
    const made = await reviewed(tab, moved);
    expect(made.words).toBe('Move take profit for BTC long from 60,000 to 62,000.');
    expect(made.preview.targets).toMatchObject([{ at: '55000' }, { at: '62000', size: '0.2' }]);
    expect(await press(tab, moved)).toMatchObject({ result: 'accepted' });
    expect(targets().sort()).toEqual([
      ['55000', '0.2'],
      ['62000', '0.2'],
    ]);
    expect(x.resting(BTC).filter((o) => o.trigger?.role === 'stop_loss')).toHaveLength(1);
  });

  it('count each part from now, like the figure for all of them, once the price has moved from the entry', async () => {
    const { x, tab } = world();
    await press(tab, buy({ target: 'none', targets: [] }));
    x.priceTo(BTC, '51000');
    const { preview } = await reviewed(tab, { do: 'protect', market: BTC, stop: 'keep', target: '55000', targets: HALVES });
    const sum = add('0', ...preview.targets!.map((one) => one.makes!));
    expect(preview.aheadIfTarget).not.toBeNull();
    expect(sum).toBe(noBetter(preview.aheadIfTarget!));
    // The form opens on what stands, and says what each makes before anybody changes one.
    const set: Draft = { do: 'protect', market: BTC, stop: 'keep', target: 'keep', targets: HALVES };
    await press(tab, set);
    expect(tab.preview(set)).toMatchObject({ problems: [{ code: 'next.no_change' }], targets: preview.targets });
    // One for a part has no sum beside it, and still says from where it is counted.
    const half = await reviewed(tab, { do: 'protect', market: BTC, stop: 'keep', target: '55000', targets: [HALVES[1]!] });
    expect(half.preview.aheadIfTarget).toBeNull();
    expect(half.preview.targets).toEqual([{ ...preview.targets![0], ahead: true }]);
  });

  it('change only where they differ from what stands', async () => {
    const { tab, targets } = world();
    await press(tab, buy());
    const thirds: Draft = {
      do: 'protect',
      market: BTC,
      stop: 'keep',
      target: 'keep',
      targets: [HALVES[1]!, { at: '65000', share: '0.5' }],
    };
    expect((await reviewed(tab, thirds)).words).toBe('Move take profit for BTC long from 60,000 to 65,000.');
    await press(tab, thirds);
    expect(targets().sort()).toEqual([
      ['55000', '0.2'],
      ['65000', '0.2'],
    ]);
  });
});

// Catches: targets that vanish with the rest of an order that filled in part, and one for a part that grows to all of the trade.
describe('what is left of them', () => {
  it('stays in their shares on the part that filled when the rest is cancelled, with a target that was not moved', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy({ kind: 'limit', price: '49000' }));
    const id = x.resting(BTC).find((o) => !o.trigger)!.venueClientOrderId!;
    x.fill(id, '0.2');
    x.state.stopsAllowed = false;
    const made = await reviewed(tab, { do: 'cancel', orders: [id], market: BTC });
    expect(made.words).toBe(
      'Cancel 0.2 BTC at 49,000. Keep the 0.2 that filled. Your stop loss at 48,000 and take profit at 55,000 for 0.1 and take profit at 60,000 for 0.1 are put back on the 0.2.',
    );
    const job = tab.send(made);
    let done = false;
    void job.finally(() => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(100);
    expect((await job) as object).toMatchObject({ result: 'accepted' });
    expect(targets()).toEqual([
      ['55000', '0.1'],
      ['60000', '0.1'],
    ]);
    expect(x.resting(BTC).filter((o) => o.trigger?.role === 'stop_loss')).toMatchObject([{ amount: '0.2' }]);
  });

  it('closes only its own part when the last one that stands is moved', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy({ target: '55000', targets: [{ at: '55000', share: '0.25' }] }));
    const id = x.resting(BTC).find((o) => o.trigger?.role === 'take_profit')!.venueClientOrderId!;
    await press(tab, { do: 'change order', orderId: id, price: '56000' });
    expect(targets()).toEqual([['56000', '0.1']]);
  });
});

describe('closing a part of a trade with several targets', () => {
  const half: Draft = { do: 'close', market: BTC, share: '0.5', kind: 'market' };

  // Catches: targets for a half each that still close those sizes when half of the trade is gone. The first then ended all of it.
  it('leaves each target its share of what stays open, and says so', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy());
    const made = await reviewed(tab, half);
    expect(made.words).toContain('Your take profits keep their shares: 0.1 BTC at 55,000 and 0.1 BTC at 60,000.');
    expect(made.preview.targets).toMatchObject([
      { at: '55000', size: '0.1' },
      { at: '60000', size: '0.1' },
    ]);
    const sum = add('0', ...made.preview.targets!.map((one) => one.makes!));
    expect(sum).toBe(noBetter(made.preview.aheadIfTarget!));
    expect(await press(tab, half)).toMatchObject({ result: 'accepted', filled: '0.2' });
    expect(targets()).toEqual([
      ['55000', '0.1'],
      ['60000', '0.1'],
    ]);
    expect(x.resting(BTC).filter((o) => o.trigger?.role === 'stop_loss')).toHaveLength(1);
    x.priceTo(BTC, '55000');
    expect(x.held(BTC)).toBe('0.1');
  });

  it('counts from what is really open when the close only filled in part', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy());
    x.faults.set(BTC, 'half');
    await press(tab, half);
    expect(x.held(BTC)).toBe('0.3');
    expect(targets()).toEqual([
      ['55000', '0.15'],
      ['60000', '0.15'],
    ]);
  });

  it.each(['nothing', 'orders'] as const)('leaves them as they were when nothing closed: %s', async (fault) => {
    const { x, tab, targets } = world();
    await press(tab, buy());
    x.faults.set(BTC, fault);
    const answer = await press(tab, half);
    expect(answer).toMatchObject({ result: 'refused' });
    expect(JSON.stringify(answer)).toContain('Your old take profits at 55,000 and 60,000 are still open.');
    expect(targets()).toEqual([
      ['55000', '0.2'],
      ['60000', '0.2'],
    ]);
  });

  // Catches: new targets beside the old ones with not a word about it. Together they would close more than the person chose.
  it('says that the old ones stay when a later new one is refused, or when none of them can be cancelled', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy());
    x.faults.get = () => (targets().length > 2 ? 'stops' : undefined);
    const second = await press(tab, half);
    expect(JSON.stringify(second)).toContain('No stop today. Your old take profits at 55,000 and 60,000 are still open.');
    expect(targets()).toEqual([
      ['55000', '0.2'],
      ['60000', '0.2'],
      ['55000', '0.1'],
    ]);
    const other = world();
    await press(other.tab, buy());
    other.x.faults.set(BTC, 'cancels');
    expect(JSON.stringify(await press(other.tab, half))).toContain('Your old take profits at 55,000 and 60,000 are still open.');
    expect(other.targets()).toHaveLength(4);
  });

  it('cancels the old ones in as many actions as the exchange asks for', async () => {
    const { x, tab, targets } = world();
    x.state.cancelsPerAction = 1;
    await press(tab, buy());
    await press(tab, half);
    expect(targets()).toEqual([
      ['55000', '0.1'],
      ['60000', '0.1'],
    ]);
  });

  // Catches: the first market's targets, listed as if they stood for every trade in the review.
  it('says it for each market when several trades are halved at once', async () => {
    const { tab } = world();
    await press(tab, buy());
    await press(tab, buy({ market: 'ETH-PERP', stop: 'none', target: 'none', targets: undefined }));
    const made = await reviewed(tab, { do: 'close all', share: '0.5' });
    expect(made.words).toContain('Your take profits keep their shares: 0.1 BTC at 55,000 and 0.1 BTC at 60,000.');
    expect(made.preview.targets).toBeUndefined();
    expect(made.preview.closes).toHaveLength(2);
  });

  it('touches neither one target for all of it nor any when all of it closes', async () => {
    const { x, tab, targets } = world();
    await press(tab, buy({ target: '55000', targets: undefined }));
    expect((await reviewed(tab, half)).words).not.toContain('keep');
    await press(tab, half);
    expect(targets()).toEqual([['55000', '0.4']]);
    await press(tab, { ...half, share: '1' });
    expect(x.resting(BTC)).toEqual([]);
  });

  it('sends nothing when a target was moved after the review', async () => {
    const { x, tab } = world();
    await press(tab, buy());
    const made = await reviewed(tab, half);
    const far = x.resting(BTC).find((o) => o.trigger?.price === '60000')!;
    expect(await press(x.tab(), { do: 'change order', orderId: far.venueClientOrderId!, price: '62000' })).toMatchObject({
      result: 'accepted',
    });
    let done: Outcome | null = null;
    void tab.send(made).then((is) => (done = is));
    while (!done) await vi.advanceTimersByTimeAsync(100);
    expect(done).toMatchObject({ result: 'refused' });
    expect(x.held(BTC)).toBe('0.4');
  });
});

describe('the parts', () => {
  it('are whole steps that come to exactly the size, and a share read back is the same part again', () => {
    const thirds = ['0.34', '0.33', '0.33'].map((share, i) => ({ at: String(60000 + i), share }));
    expect(partsOf(thirds, '0.0101', '0.0001')).toEqual(['0.0034', '0.0033', '0.0034']);
    for (const [part, all] of [
      ['0.0033', '0.0101'],
      ['1', '3'],
      ['0.00001', '7.77777'],
    ] as const)
      expect(partsOf([{ at: '1', share: shareOf(part, all) }], all, '0.00001')).toEqual([part]);
    const back = ['1', '1', '1'].map((part, i) => ({ at: String(i + 1), share: shareOf(part, '3') }));
    expect(sharesWrong(aimsOf({ target: 'none', targets: back, side: 'long' }), true)).toBeNull();
    expect(partsOf(back, '3', '0.00001')).toEqual(['1', '1', '1']);
  });
});

// Hyperliquid: an entry takes one stop and one target, both for all of it, and the stop goes with that target (its test network, 1 Jan 2027).
describe('several targets where the exchange takes one with an entry', () => {
  const stops = (x: ReturnType<typeof exchange>) =>
    x
      .resting(BTC)
      .filter((o) => o.trigger?.role === 'stop_loss')
      .map((o) => [o.trigger?.price, o.amount]);

  it('goes out as one entry for each target, and the rest keeps its stop when the first one fills', async () => {
    const { x, tab, targets } = world({ byPart: true });
    const made = await reviewed(tab, buy());
    expect(made.words).toContain('Buy 0.4 BTC at market');
    expect(made.words).toContain('Placed as 2 orders at the exchange, each with its own stop loss and take profit.');
    expect(made.preview).toMatchObject({ size: '0.4', exits: { stop: '48000', target: '55000' } });
    const answer = await press(tab, buy());
    expect(answer).toMatchObject({ result: 'accepted', filled: '0.4', protected: true });
    expect(answer.result === 'accepted' && answer.parts?.map((one) => one.words)).toEqual([
      'Order 1 of 2 (buy 0.2 BTC, take profit 55,000) was placed. 0.2 of it filled at once.',
      'Order 2 of 2 (buy 0.2 BTC, take profit 60,000) was placed. 0.2 of it filled at once.',
    ]);
    expect(targets()).toEqual([
      ['55000', '0.2'],
      ['60000', '0.2'],
    ]);
    x.priceTo(BTC, '55000');
    expect([x.held(BTC), stops(x), targets()]).toEqual(['0.2', [['48000', '0.2']], [['60000', '0.2']]]);
    x.priceTo(BTC, '48000');
    expect([x.held(BTC), x.resting(BTC)]).toEqual(['0', []]);
  });

  it('gives what has no target a stop as well, and waits whole at a limit', async () => {
    const { x, tab, targets } = world({ byPart: true });
    const some = [
      { at: '55000', share: '0.25' },
      { at: '60000', share: '0.5' },
    ];
    await press(tab, buy({ kind: 'limit', price: '49000', targets: some }));
    expect(x.held(BTC)).toBe('0');
    x.priceTo(BTC, '49000');
    expect([x.held(BTC), targets()]).toEqual([
      '0.4',
      [
        ['55000', '0.1'],
        ['60000', '0.2'],
      ],
    ]);
    expect(stops(x)).toEqual([
      ['48000', '0.1'],
      ['48000', '0.2'],
      ['48000', '0.1'],
    ]);
  });

  it('says which target is too small for an order of its own, and what stays undone when one is refused', async () => {
    const { x, tab } = world({ byPart: true });
    const tiny = await tab.review(
      buy({
        size: { in: 'base', amount: '0.001' },
        targets: [
          { at: '55000', share: '0.5' },
          { at: '60000', share: '0.25' },
        ],
      }),
    );
    expect(tiny).toMatchObject({ refused: 'next.target_too_small' });
    const made = await reviewed(tab, buy());
    let n = 0;
    x.state.onTheWay = () => {
      n += 1;
      if (n === 2) x.faults.set(BTC, 'orders');
    };
    let answer: Outcome | null = null;
    void tab.send(made).then((one) => (answer = one));
    while (!answer) await vi.advanceTimersByTimeAsync(100);
    expect(answer).toMatchObject({ result: 'accepted', filled: '0.2', protected: true });
    expect(JSON.stringify(answer)).toContain("Order 2 of 2 (buy 0.2 BTC, take profit 60,000) wasn't placed.");
    expect([x.held(BTC), stops(x)]).toEqual(['0.2', [['48000', '0.2']]]);
  });
});
