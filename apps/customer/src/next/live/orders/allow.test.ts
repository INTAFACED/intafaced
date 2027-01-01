import { describe, expect, it, vi } from 'vitest';
import type { Draft } from '../../plug';
import SPANISH from '../../speech/app/spanish/orders';
import { exchange } from './exchange.testkit';

// Catches: a review that names what has to be allowed first and keeps the step to itself. TEST figures.
it('brings the step that is missing with its no, and reviews the same order once it is allowed', async () => {
  const x = exchange();
  x.state.stopsAllowed = false;
  const start = vi.fn(async () => void (x.state.stopsAllowed = true));
  const tab = x.tab({ offer: (what) => ({ words: what, start }), makesRoom: (what) => ` The tablet makes room for ${what}.` });
  const draft: Draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.4' },
    kind: 'limit',
    price: '49000',
    stop: '48000',
    target: 'none',
  };
  const no = await tab.review(draft);
  expect(no).toMatchObject({
    refused: 'next.stops_not_allowed',
    words: expect.stringMatching(/ The tablet makes room for stops\.$/),
    next: { words: 'stops' },
  });
  if ('refused' in no) await no.next?.start();
  expect(await tab.review(draft)).toMatchObject({ draft });
});

// Catches: a new phone that is told "Allow trading first" only after the order was held to send, with nothing to press, for an open and a close.
it('asks for trading in the review, before anything can be sent, keeps the figures of what is only tried out, and then reviews the same order', async () => {
  const x = exchange();
  let first = true;
  const start = vi.fn(async () => void (first = false));
  const tab = x.tab({ offer: (what) => ({ words: what, start }), tradingFirst: () => first, makesRoom: () => ' The tablet makes room.' });
  const open: Draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.4' },
    kind: 'market',
    stop: '48000',
    target: 'none',
  };
  const all: Draft[] = [open, { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' }, { do: 'close all' }];
  for (const draft of all) {
    expect(await tab.review(draft)).toMatchObject({
      refused: 'trade.venue_session_needed',
      words: expect.stringMatching(/never withdraw\. The tablet makes room\.$/),
      next: { words: 'trading' },
    });
    expect(tab.preview(draft).problems.some((one) => one.next || one.field === 'account')).toBe(false);
  }
  expect(tab.preview(open)).toMatchObject({ problems: [], size: '0.4' });
  expect(x.state.submits).toBe(0);
  const no = await tab.review(open);
  if ('refused' in no) await no.next?.start();
  expect(await tab.review(open)).toMatchObject({ draft: open });
});

// Catches: a review, awake and ready to be held, that came before the page knew whether this browser may trade (#18051).
it.each([
  ['may not', true, { refused: 'trade.venue_session_needed', next: { words: 'trading' } }],
  ['may', false, { draft: { do: 'leverage', leverage: '2' } }],
])('waits with the review until it is known that this browser %s trade', async (_, first, is) => {
  let answer: (may: boolean) => void = () => {};
  const tab = exchange().tab({
    offer: (what) => ({ words: what, start: async () => {} }),
    tradingFirst: () => new Promise((go) => (answer = go)),
  });
  const review = tab.review({ do: 'leverage', market: 'BTC-PERP', leverage: '2', marginMode: 'cross' });
  answer(first);
  expect(await review).toMatchObject(is);
});

// Catches: a form that asks the wallet again for what it just gave, because its own last look at the account is older than that.
it.each([['stops', 'stopsAllowed', false, true]] as const)(
  'doesn’t ask for the %s again once the exchange showed that it was given',
  async (what, kept, before, after) => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:00:00.000Z') });
    try {
      const x = exchange();
      Object.assign(x.state, { [kept]: before });
      const shown = new Map<string, number>();
      const start = async (one: string) => {
        Object.assign(x.state, { [kept]: after });
        shown.set(one, Date.now());
      };
      const tab = x.tab({ offer: (one) => ({ words: one, start: () => start(one) }), shownAt: (one) => shown.get(one) ?? null });
      const draft: Draft = {
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.4' },
        kind: 'limit',
        price: '49000',
        stop: '48000',
        target: 'none',
      };
      const asked = () => tab.preview(draft).problems.flatMap(({ next }) => next ?? []);
      asked();
      await vi.advanceTimersByTimeAsync(100);
      expect(asked()).toMatchObject([{ words: what }]);
      await asked()[0]!.start();
      expect(asked()).toEqual([]);
      // Only what was given: a look from later that says no is believed, and a review always asks the exchange itself.
      Object.assign(x.state, { [kept]: before });
      expect(await tab.review(draft)).toMatchObject({ next: { words: what } });
      await vi.advanceTimersByTimeAsync(10_000);
      await tab.review(draft);
      expect(asked()).toMatchObject([{ words: what }]);
    } finally {
      vi.useRealTimers();
    }
  },
);

// Catches: "Agree to our fee first" on an idea that nobody asked to send yet, on every card and form before the review.
it.each(['market', 'limit'] as const)('tells and asks our fee in the review alone, once (%s)', async (kind) => {
  const x = exchange();
  Object.assign(x.state, { feeAgreed: '0', stopsAllowed: false });
  const tab = x.tab({
    offer: (words) => ({ words, start: async () => void Object.assign(x.state, { feeAgreed: '1', stopsAllowed: true }) }),
  });
  const draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.4' },
    kind,
    ...(kind === 'limit' ? { price: '49000' } : {}),
    stop: '48000',
    target: 'none',
  } as Draft;
  const no = await tab.review(draft);
  if (!('refused' in no)) throw new Error('it was reviewed although the exchange turns it down');
  expect(no).toMatchObject({ words: expect.stringContaining('0.01%'), next: { words: kind === 'limit' ? 'stops and fee' : 'fee' } });
  expect(tab.preview(draft)).toMatchObject({ size: '0.4', problems: [] });
  await no.next!.start();
  expect(await tab.review(draft)).toMatchObject({ draft });
});

// Catches: an order of somebody who agreed to nothing yet that the exchange turns down after it was held to send, three times in a row. What opens a
// trade or sells a coin asks for the fee in its review, with its number, and goes on as it was typed. A way out asks for nothing: our service sends it
// at what they agreed to, or without a fee of ours.
describe('an account that agreed to nothing yet', () => {
  const FEE = '0.01%';
  const OUT: readonly (readonly [string, Draft])[] = [
    ['a stop', { do: 'protect', market: 'BTC-PERP', stop: '48000', target: 'keep' }],
    ['a target', { do: 'protect', market: 'BTC-PERP', stop: 'keep', target: '56000' }],
    ['a close', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' }],
    ['half of it', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' }],
    ['a close at a price', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'limit', price: '56000' }],
    ['everything', { do: 'close all' }],
  ];
  const FIRST: readonly (readonly [string, Draft])[] = [
    ['a turn around', { do: 'flip', market: 'BTC-PERP' }],
    [
      'a new trade',
      { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'base', amount: '0.1' }, kind: 'market', stop: '48000', target: 'none' },
    ],
    ['a coin that is sold', { do: 'close', market: 'SOL-USDC', share: '0.5', kind: 'limit', price: '101' }],
  ];
  /** Trades that were there before the person came to us, and a wallet that allowed nothing here. */
  async function newcomer(trading: boolean) {
    const x = exchange();
    const before = x.tab();
    const old = await before.review({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.4' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    });
    if ('refused' in old) throw new Error(old.words);
    expect(await before.send(old)).toMatchObject({ result: 'accepted' });
    x.state.feeAgreed = '0';
    let allowed = trading;
    const asked: string[] = [];
    const tab = x.tab({
      offer: (what) => ({
        words: what,
        start: async () => {
          asked.push(what);
          if (what !== 'fee') allowed = true;
          if (what !== 'trading') x.state.feeAgreed = '1';
        },
      }),
      tradingFirst: () => !allowed,
      feeFirst: () => x.state.feeAgreed === '0',
    });
    return { x, tab, asked, sent: x.state.submits };
  }

  describe.each([
    ['nothing at all', false, 'trading and fee'],
    ['trading and not the fee', true, 'fee'],
  ] as const)('%s', (_, trading, what) => {
    it.each(FIRST)('%s: asked once, with the number, and then reviewed and sent as it was typed', async (_, draft) => {
      const { x, tab, asked, sent } = await newcomer(trading);
      const no = await tab.review(draft);
      if (!('refused' in no)) throw new Error('it was reviewed although the exchange turns it down');
      expect(no.next?.words).toBe(what);
      expect(no.words).toContain(FEE);
      expect(x.state.submits).toBe(sent);
      await no.next!.start();
      const review = await tab.review(draft);
      if ('refused' in review) throw new Error(review.words);
      expect(review.draft).toEqual(draft);
      expect(asked).toEqual([what]);
      expect(await tab.send(review)).toMatchObject({ result: 'accepted' });
    });
  });

  // Catches: a trade nobody can close, or a stop nobody can set, before a yes to our fee: also for whoever said yes before it rose.
  describe.each(['0', '0.5'])('agreed to %s of a fee of 1', (agreed) => {
    it.each(OUT)('%s goes without a question', async (_, draft) => {
      const { x, tab, asked, sent } = await newcomer(true);
      x.state.feeAgreed = agreed;
      const review = await tab.review(draft);
      if ('refused' in review) throw new Error(review.words);
      expect(await tab.send(review)).toMatchObject({ result: 'accepted' });
      expect(asked).toEqual([]);
      expect(x.state.submits).toBeGreaterThan(sent);
    });

    it.each(OUT)('%s asks to let this browser trade, and for nothing else', async (_, draft) => {
      const { x, tab } = await newcomer(false);
      x.state.feeAgreed = agreed;
      expect(await tab.review(draft)).toMatchObject({ next: { words: 'trading' } });
    });
  });

  // Catches: a close or a sale that names the fee we ask now, while their order goes at the lower one they agreed to.
  it('names the fee they agreed to on a way out, and asks once before the next trade', async () => {
    const { x, tab, asked } = await newcomer(true);
    const close: Draft = { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' };
    const costs = async (agreed: string) => {
      x.state.feeAgreed = agreed;
      const review = await tab.review(close);
      if ('refused' in review) throw new Error(review.words);
      return Number(review.preview.fee);
    };
    const [full, half, none] = [await costs('1'), await costs('0.5'), await costs('0')];
    expect(full).toBeGreaterThan(half);
    expect(full - half).toBeCloseTo(half - none, 6);
    x.state.feeAgreed = '0.5';
    const coin: Draft = { do: 'close', market: 'SOL-USDC', share: '0.5', kind: 'limit', price: '101' };
    expect(await tab.review(coin)).toMatchObject({ draft: coin });
    const more = await tab.review(FIRST[1]![1]);
    if (!('refused' in more)) throw new Error('it was reviewed although the exchange turns it down');
    await more.next!.start();
    expect(asked).toEqual(['fee']);
    expect(await tab.review(FIRST[1]![1])).toMatchObject({ draft: FIRST[1]![1] });
  });

  // Catches: a coin sold at the fee of a trade in its review, and a yes that names one of our three fees and agrees to another.
  it('names the fee of a sale in its review, and all of them before the one yes', async () => {
    const { x, tab } = await newcomer(true);
    Object.assign(x.state, { ourOther: { saleFeeBps: '9', waitingFeeBps: '0.6', mostFeeBps: '9' }, feeAgreed: '9' });
    const coin: Draft = { do: 'close', market: 'SOL-USDC', share: '0.5', kind: 'limit', price: '101' };
    const own = async () => {
      const review = await tab.review(coin);
      if ('refused' in review) throw new Error(review.words);
      return [review.preview.feeParts!.platform, review.preview.value!].map(Number) as [number, number];
    };
    const [full, worth] = await own();
    expect(full).toBeCloseTo(worth * 0.0009, 6);
    // Who agreed to less sells at that, and is asked for the rest before the next trade of their own.
    x.state.feeAgreed = '1';
    expect((await own())[0]).toBeCloseTo(worth * 0.0001, 6);
    expect(await tab.review(FIRST[1]![1])).toMatchObject({
      refused: 'next.fee_not_allowed',
      words: expect.stringContaining('takes 0.01% of each order, 0.006% if it is post only and 0.09% when you sell a coin, on top of'),
    });
  });

  it('asks for no fee where there is none: a coin that is bought, a stop that is taken away, another leverage', async () => {
    const { x, tab } = await newcomer(false);
    const none: Draft[] = [
      {
        do: 'open',
        market: 'SOL-USDC',
        side: 'long',
        size: { in: 'base', amount: '1' },
        kind: 'limit',
        price: '95',
        stop: 'none',
        target: 'none',
      },
      { do: 'protect', market: 'BTC-PERP', stop: 'none', target: 'keep' },
      { do: 'leverage', market: 'BTC-PERP', leverage: '3', marginMode: 'cross' },
    ];
    for (const draft of none) expect(await tab.review(draft)).toMatchObject({ next: { words: 'trading' } });
    expect(x.state.feeAgreed).toBe('0');
  });

  it('never holds up a close because nobody can say whether the fee was agreed to', async () => {
    const { x, tab } = await newcomer(true);
    x.state.feeAgreed = 'unread';
    expect(await tab.review({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' })).toMatchObject({ draft: { do: 'close' } });
  });

  // Catches: a reviewed close that stays behind because the yes to our fee was taken back, or can't be read, before it was held to send.
  it.each(['0', 'unread'])('still closes when the last answer about the fee is %s', async (answer) => {
    const { x, tab, sent } = await newcomer(true);
    x.state.feeAgreed = '1';
    const review = await tab.review({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
    if ('refused' in review) throw new Error(review.words);
    x.state.feeAgreed = answer;
    expect(await tab.send(review)).toMatchObject({ result: 'accepted' });
    expect(x.state.submits).toBe(sent + 1);
  });

  // Catches: a trade that goes out after its yes to our fee was taken back, for the exchange to turn down.
  it('checks the fee again before a trade opens', async () => {
    const { x, tab, sent } = await newcomer(true);
    x.state.feeAgreed = '1';
    const review = await tab.review(FIRST[1]![1]);
    if ('refused' in review) throw new Error(review.words);
    x.state.feeAgreed = '0';
    expect(await tab.send(review)).toMatchObject({ result: 'refused', code: 'next.fee_not_allowed' });
    expect(x.state.submits).toBe(sent);
  });

  it('says why it didn’t come, and still what it is', async () => {
    const x = exchange();
    x.state.feeAgreed = '0';
    const tab = x.tab({
      offer: (what) => ({ words: what, start: async () => {} }),
      turnedDown: () => 'You turned it down in your wallet.',
    });
    const no = await tab.review({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'market',
      stop: '48000',
      target: 'none',
    });
    expect(no).toMatchObject({ words: expect.stringMatching(/^You turned it down in your wallet\. .*0\.01%/) });
  });
});

// Catches: a press on "Allow stops" that seems to do nothing, because the exchange's no is kept from the ticket (daily run 51675835453).
it('the ticket says why the permission didn’t come, until it did', async () => {
  const x = exchange();
  x.state.stopsAllowed = false;
  let no: string | null = null;
  const tab = x.tab({ offer: (what) => ({ words: what, start: async () => {} }), turnedDown: (what) => (what === 'stops' ? no : null) });
  const draft: Draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.4' },
    kind: 'limit',
    price: '49000',
    stop: '48000',
    target: 'none',
  };
  await tab.review(draft);
  const asked = () => tab.preview(draft).problems.filter((one) => one.weight === 'stops');
  expect(asked()).toMatchObject([{ words: expect.stringMatching(/^A limit order can fill in parts\./), next: { words: 'stops' } }]);
  no = 'All 3 permissions of your account are in use.';
  expect(asked()).toMatchObject([{ words: no, next: { words: 'stops' } }]);
  no = null;
  expect(asked()).toMatchObject([{ words: expect.stringMatching(/^A limit order can fill in parts\./) }]);
});

// Catches: a freeze that keeps somebody in a trade, a close that promises what a frozen account can't do beside it, and one that says yes to more.
describe('in a frozen account', () => {
  const stand = (closesByWallet: (lacks: boolean) => Promise<boolean>, isFrozen = true) => {
    const x = exchange();
    x.place({ symbol: 'BTC-PERP', side: 'buy', type: 'market', amount: '0.4', price: '51000', timeInForce: 'IOC' });
    const session = { tradesSignedBy: 'session_key' as const, live: null, ...(isFrozen ? { closesByWallet: true } : {}) };
    const tab = x.tab({ offer: (what) => ({ words: what, start: async () => {} }), tradingFirst: () => true, closesByWallet });
    return { x, tab, session };
  };
  const half: Draft = { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' };
  it('closes a part and then the rest without a key, and says what stays', async () => {
    const asked = vi.fn(async () => true);
    const { x } = stand(asked);
    const tab = x.tab({ tradingFirst: () => true, closesByWallet: asked, acting: x.byWallet });
    for (const [draft, left] of [
      [half, '0.2'],
      [{ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' }, '0'],
    ] as const) {
      const seen = await tab.review(draft);
      if ('refused' in seen) throw new Error(seen.words);
      expect(seen.words).toMatch(/About [\d,.]+ USDC comes free again\. Your account is frozen: this only closes, and the dollars stay/);
      expect(await tab.send(seen)).toMatchObject({ result: 'accepted' });
      expect(x.held('BTC-PERP')).toBe(left);
    }
    expect(asked).toHaveBeenCalledWith(true);
    expect(x.took.slice(1).every((one) => one.reduceOnly)).toBe(true);
  });
  it('says no to a price of its own and to a stop that moves, and still asks for a key to open anything', async () => {
    const { x } = stand(async () => true);
    const tab = x.tab({ tradingFirst: () => true, closesByWallet: async () => true, acting: x.byWallet });
    expect(await tab.review({ ...half, kind: 'limit', price: '52000' } as Draft)).toMatchObject({ refused: 'next.frozen_only_now' });
    expect(await tab.review({ ...half, stopTo: '49000' } as Draft)).toMatchObject({ refused: 'next.frozen_only_closes' });
    const open: Draft = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'market',
      stop: '48000',
      target: 'none',
    };
    expect(await tab.review(open)).toMatchObject({ refused: 'trade.venue_session_needed' });
  });
  const tabOf = (x: ReturnType<typeof exchange>) =>
    x.tab({
      offer: (what) => ({ words: what, start: async () => {} }),
      tradingFirst: () => true,
      closesByWallet: async () => true,
      frozenNow: async () => true,
      acting: x.byWallet,
    });
  const waits = (x: ReturnType<typeof exchange>, price = '45000') =>
    x.place({ symbol: 'BTC-PERP', side: 'buy', type: 'limit', amount: '0.1', price, clientOrderKey: `waits:${price}` });
  const stops = (x: ReturnType<typeof exchange>, over: object = {}) =>
    x.place({
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      amount: '0.4',
      price: '43000',
      reduceOnly: true,
      trigger: { price: '47000', source: 'mark', role: 'stop_loss' },
      clientOrderKey: 'stop:1',
      ...over,
    });
  // Catches: an order that fills in a frozen account because it couldn't be taken back, and a trade that loses its stop on the way.
  it('takes back what waits, one or all, and never the stop of an open trade', async () => {
    const { x } = stand(async () => true);
    const tab = tabOf(x);
    const [first, second, stop] = [waits(x), waits(x, '44000'), stops(x)];
    for (const orders of [[stop.venueClientOrderId!], [first.venueClientOrderId!, stop.venueClientOrderId!]]) {
      const no = await tab.review({ do: 'cancel', orders });
      expect(no).toMatchObject({ refused: 'next.frozen_exits_stay' });
    }
    expect(x.resting()).toHaveLength(3);
    for (const [orders, left] of [
      [[first.venueClientOrderId!], [second, stop]],
      ['all', [stop]],
    ] as const) {
      const seen = await tab.review({ do: 'cancel', orders });
      if ('refused' in seen) throw new Error(seen.words);
      expect(await tab.send(seen)).toMatchObject({ result: 'accepted' });
      expect(x.resting().map((one) => one.venueClientOrderId)).toEqual(left.map((one) => one.venueClientOrderId));
    }
    expect(x.held('BTC-PERP')).toBe('0.4');
  });
  // Catches: "Close all" that says what waits is cancelled and leaves it there, to open the trade again.
  it('closing everything also takes back what waits, as it says', async () => {
    const { x } = stand(async () => true);
    const tab = tabOf(x);
    waits(x);
    const seen = await tab.review({ do: 'close all' });
    if ('refused' in seen) throw new Error(seen.words);
    expect(seen.words).toMatch(/1 resting order is cancelled too\..*Your account is frozen: this only closes/);
    expect(await tab.send(seen)).toMatchObject({ result: 'accepted' });
    expect([x.held('BTC-PERP'), x.resting()]).toEqual(['0', []]);
  });
  // Catches: "Closed all positions" while an order that opens one again still waits for the wallet, and stays.
  it('says that everything is closed only once nothing is left that could open a trade', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { x } = stand(async () => true);
    const acting = x.slowly(() => vi.advanceTimersByTimeAsync(1_000));
    const tab = x.tab({ tradingFirst: () => true, closesByWallet: async () => true, acting });
    waits(x);
    const seen = await tab.review({ do: 'close all' });
    if ('refused' in seen) throw new Error(seen.words);
    x.faults.set('BTC-PERP', 'cancels');
    const said = await tab.send(seen).finally(() => vi.useRealTimers());
    expect([x.held('BTC-PERP'), x.resting()]).toMatchObject(['0', [{ side: 'buy' }]]);
    expect(said).toMatchObject({ result: 'accepted', parts: expect.arrayContaining([expect.objectContaining({ state: 'refused' })]) });
  });
  // Catches: "Your account is frozen" for somebody whose account is open, because the answer about it didn't come.
  it('where nobody can say whether it is frozen it closes too, never says that it is, and asks for the key for the rest', async () => {
    const { x } = stand(async () => true);
    const tab = x.tab({
      offer: (what) => ({ words: what, start: async () => {} }),
      tradingFirst: () => true,
      closesByWallet: async () => true,
      frozenNow: async () => false,
      acting: x.unread,
    });
    const stop = stops(x);
    for (const draft of [
      { ...half, kind: 'limit', price: '52000' },
      { ...half, stopTo: '49000' },
      { do: 'cancel', orders: [stop.venueClientOrderId!] },
    ] as Draft[])
      expect(await tab.review(draft)).toMatchObject({ refused: 'trade.venue_session_needed', next: { words: 'trading' } });
    for (const draft of [half, { do: 'close all' } as Draft]) {
      const seen = await tab.review(draft);
      if ('refused' in seen) throw new Error(seen.words);
      expect(seen.words).toContain('Your wallet signs this close itself, and the dollars stay in your trading account.');
      expect(seen.words).not.toContain('frozen');
      expect(await tab.send(seen)).toMatchObject({ result: 'accepted' });
    }
    expect(x.held('BTC-PERP')).toBe('0');
  });
  // Catches: "Allow trading in this tab first" after an order was taken back, where the review just said that no new stop can be set.
  it('sets no new stop for the part that filled, and says so before', async () => {
    const x = exchange();
    const before = x.tab();
    const size = { in: 'base', amount: '0.4' } as const;
    const [price, stop, target] = ['49000', '48000', '52000'];
    const open = await before.review({ do: 'open', market: 'BTC-PERP', side: 'long', size, kind: 'limit', price, stop, target });
    if ('refused' in open) throw new Error(open.words);
    await before.send(open);
    const id = x.resting().find((one) => !one.trigger)!.venueClientOrderId!;
    x.fill(id, '0.2');
    const tab = tabOf(x);
    const seen = await tab.review({ do: 'cancel', orders: [id] });
    if ('refused' in seen) throw new Error(seen.words);
    expect(seen.words).toContain('the filled part can’t get a new one');
    expect(seen.words).not.toContain('put back');
    const placed = x.took.length;
    const said = await tab.send(seen);
    expect(said).toMatchObject({ result: 'accepted' });
    expect(JSON.stringify(said)).not.toContain('Allow trading');
    expect([x.took.length, x.held('BTC-PERP')]).toEqual([placed, '0.2']);
  });
  // Catches: "Allow trading", which a frozen account refuses, offered for something it can't do.
  it('offers no permission that can’t be given', async () => {
    const { x } = stand(async () => true);
    x.state.closesFrozen = true;
    const no = await tabOf(x).review({ do: 'leverage', market: 'BTC-PERP', leverage: '2', marginMode: 'cross' });
    expect(no).toMatchObject({ refused: 'next.frozen', words: expect.stringMatching(/close a trade and take back an order/) });
    expect(no).not.toHaveProperty('next');
  });
  // Catches: "You can still close a trade" above a close that was just refused, and a way out promised where nobody knows of one (#22746).
  it.each<readonly [string, Draft, string, string]>([
    [
      'half of a trade',
      half,
      'this trade couldn’t be closed here. It stays open.',
      'esta operación no se pudo cerrar aquí. Sigue abierta.',
    ],
    [
      'everything',
      { do: 'close all' },
      'nothing could be closed here. Your trades stay open.',
      'no se pudo cerrar nada aquí. Tus operaciones siguen abiertas.',
    ],
    [
      'a cancel',
      { do: 'cancel', orders: 'all' },
      'nothing could be cancelled here. Nothing was sent.',
      'no se pudo cancelar nada aquí. No se envió nada.',
    ],
    [
      'a coin that is sold',
      { ...half, market: 'SOL-USDC' } as Draft,
      'this coin can’t be sold here.',
      'esta moneda no se puede vender aquí.',
    ],
    [
      'another leverage',
      { do: 'leverage', market: 'BTC-PERP', leverage: '2', marginMode: 'cross' },
      'nothing new starts.',
      'no empieza nada nuevo.',
    ],
  ])('refuses %s where a freeze leaves no way out, and says only that', async (_, draft, words, spanish) => {
    const { x } = stand(async () => false);
    waits(x);
    const before = [x.held('BTC-PERP'), x.resting().length, x.state.submits];
    const tab = x.tab({
      offer: (what) => ({ words: what, start: async () => {} }),
      tradingFirst: () => true,
      closesByWallet: async () => false,
      frozenNow: async () => true,
    });
    const no = await tab.review(draft);
    expect(no).toEqual({ refused: 'next.frozen', words: `Your account is frozen, so ${words}` });
    expect((SPANISH as Record<string, string>)[`Your account is frozen, so ${words}`]).toBe(`Tu cuenta está bloqueada, así que ${spanish}`);
    expect([x.held('BTC-PERP'), x.resting().length, x.state.submits]).toEqual(before);
  });
  it('asks for the key as before where the account isn’t frozen', async () => {
    const { tab } = stand(async () => false, false);
    for (const draft of [half, { do: 'close all' } as Draft])
      expect(await tab.review(draft)).toMatchObject({ refused: 'trade.venue_session_needed' });
  });
});
