import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mul } from '@intafaced/money-math';
import { dec, str, ZERO } from '../../../data/decimal';
import { accountHeard } from '../../../shared/account-stands';
import { holdBook } from '../../../features/trade/plain';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { SwapAsk } from '../../plug/markets';
import { clock } from '../orders/names';
import { OWNER, world, type AcceptFault, type QuoteFault, type World } from './coins.testkit';

const T0 = Date.parse('2026-12-24T01:00:00.000Z');
const buying = (amount: string): Draft => ({
  do: 'open',
  market: 'BTC-USDC',
  side: 'long',
  size: { in: 'base', amount },
  kind: 'market',
  stop: 'none',
  target: 'none',
});
const selling = (share: string): Draft => ({ do: 'close', market: 'BTC-USDC', share, kind: 'market', orders: 'keep' });

let w: World;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  w = world();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Tab = ReturnType<World['tab']>;
const reviewed = async ({ coins }: Tab, draft: Draft): Promise<Reviewed> => {
  const answer = await coins.review(draft);
  if ('refused' in answer) throw new Error(`${answer.refused}: ${answer.words}`);
  return answer;
};
const refusedBy = async ({ coins }: Tab, draft: Draft): Promise<string> => {
  const answer = await coins.review(draft);
  return 'refused' in answer ? answer.refused : 'reviewed';
};
/** The button that stands under a refusal. */
const stepAfter = async ({ coins }: Tab, draft: Draft) => {
  const answer = await coins.review(draft);
  return 'refused' in answer ? answer.next : undefined;
};
/** Whoever waits for the exchange: our side asks every three seconds. */
const later = (tab: Tab, ms = 7_000) => {
  const stop = tab.orders.start();
  return vi.advanceTimersByTimeAsync(ms).finally(stop);
};
const holdsOf = ({ orders }: Tab) => {
  orders.lookAgain();
  const now = orders.holds.read();
  return 'value' in now ? now.value : null;
};
const toldBy = ({ orders }: Tab) => {
  const now = orders.told.read();
  return 'value' in now ? now.value.map((one) => one.words) : [];
};

describe('what was reviewed is what is sent', () => {
  it('buys the amount, at the worst price and for the fee that the review named', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    expect(review.preview.arrives).toEqual({ asset: 'BTC', amount: '0.0019986' });
    expect(tab.coins.preview(buying('0.002')).arrives).toEqual(review.preview.arrives);
    // 0.002 at 50,000 is 100 dollars. The price may run 1.5 percent, and the exchange keeps 0.07 percent of the coin.
    expect(review.words).toBe(
      'Buy 0.002 BTC at market for about 100.00 USDC, at most 101.50 USDC. You receive 0.0019986 BTC after a fee of about 0.07 USDC. Anything above 50,750 USDC stays unfilled.',
    );
    expect(review.preview).toMatchObject({ size: '0.002', value: '100', price: '50000', worst: '50750', fee: '0.07', effect: 'adds' });
    expect(await tab.coins.send(review)).toEqual({
      result: 'accepted',
      filled: '0.002',
      price: '50000',
      orders: [expect.any(String)],
      protected: false,
    });
    expect(w.went).toEqual([
      { key: expect.stringMatching(new RegExp(`^convert:${OWNER}:cq-`)), side: 'buy', size: '0.002', limit: '50750' },
    ]);
    expect([w.dollars(), w.coin()]).toEqual(['900', '0.5019986']);
    expect(holdsOf(tab)).toEqual([]);
  });

  it('sells the share of what is there, and names the least that arrives with both fees taken off', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, selling('0.5'));
    expect(review.preview.arrives).toEqual({ asset: 'USDC', amount: '12476.25425' });
    expect(tab.coins.preview(selling('0.5')).arrives).toEqual(review.preview.arrives);
    // 0.25 at 49,990 is 12,497.50. The exchange takes 8.74825 and we take 12.4975. At 49,241 the least is 12,310.25 less both.
    expect(review.words).toBe(
      'Sell 0.25 BTC at market for about 12,476.25 USDC after fees of about 21.25 USDC, at least 12,289.00 USDC if all of it fills. Anything below 49,241 USDC stays unsold.',
    );
    expect(review.preview).toMatchObject({ effect: 'shrinks', feeParts: { venue: '8.74825', platform: '12.4975' } });
    expect((await tab.coins.send(review)).result).toBe('accepted');
    expect(w.went).toMatchObject([{ side: 'sell', size: '0.25', limit: '49241' }]);
    expect(w.coin()).toBe('0.25');
  });

  it('sends the reviewed amount and worst price while the price moves, or nothing', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    w.state.ask = '51000';
    expect(await tab.coins.send(review)).toMatchObject({ result: 'refused', code: 'next.not_filled' });
    expect(w.dollars()).toBe('1000');
  });

  it('takes nothing but what the review made: no copy, no edit, no draft of a futures market', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    for (const one of [{ ...review }, structuredClone(review), { ...review, draft: buying('0.01') }] as Reviewed[])
      expect(await tab.coins.send(one)).toMatchObject({ result: 'refused', code: 'next.not_reviewed' });
    expect(() => Object.assign(review.draft, { side: 'short' })).toThrow();
    expect(tab.coins.isMine({ ...buying('1'), market: 'BTC-PERP' } as Draft)).toBe(false);
    expect(w.state.submits).toBe(0);
  });

  it('fixes exactly the typed amount when the price moves while it is asked, and gives up on one that runs away', async () => {
    const tab = w.tab();
    w.state.onQuote = () => {
      w.state.ask = '50400';
      w.state.onQuote = null;
    };
    expect((await reviewed(tab, buying('0.002'))).preview.size).toBe('0.002');
    let step = 0;
    const real = w.state;
    real.onQuote = null;
    const { ask } = real;
    Object.defineProperty(real, 'ask', { configurable: true, get: () => str(dec(ask)! + dec(String((step += 700)))!) });
    expect(await refusedBy(tab, buying('0.01'))).toBe('next.price_moving');
  });

  it('refuses when our service answers for anything else than what was asked', async () => {
    const tab = w.tab();
    const others: Exclude<QuoteFault, string>[] = [
      { quoteId: 'cq-another-one' },
      { venueId: 'other' },
      { owner: '0x00000000000000000000000000000000000000ff' },
      { market: 'ETH-USDC' },
      { side: 'sell' },
      { from: 'BTC', to: 'USDC' },
      { spend: '1' },
      { test: false },
      { cashLeg: { cash: 'EUR', coin: 'USDC', rate: '1', coinSpend: '1', label: 'x', test: true } },
    ];
    for (const other of others) {
      w.state.quote = other;
      expect([Object.keys(other), await refusedBy(tab, buying('0.002'))]).toEqual([Object.keys(other), 'next.not_the_same']);
    }
    w.state.quote = { size: '0.1' };
    expect(await refusedBy(tab, selling('0.5'))).toBe('next.not_the_same');
  });

  it('signs nothing when what comes back to sign is another order, another signer or another exchange', async () => {
    for (const fault of ['other key', 'other order', 'other signer', 'other exchange'] as AcceptFault[]) {
      const tab = w.tab();
      w.state.accept = null;
      const review = await reviewed(tab, buying('0.002'));
      w.state.accept = fault;
      expect(await tab.coins.send(review)).toMatchObject({ result: 'refused', code: 'next.not_the_same' });
    }
    expect([w.state.prompts, w.state.submits, holdsOf(w.tab())]).toEqual([0, 0, []]);
  });

  it('says so when only a part goes through, and what became of the rest', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    w.state.submit = 'half';
    expect(await tab.coins.send(review)).toMatchObject({
      result: 'accepted',
      filled: '0.001',
      parts: [{ words: 'Only 0.001 of 0.002 BTC was bought: the price moved beyond the limit for the rest.', state: 'done' }],
    });
  });
});

describe('nothing goes out twice', () => {
  it('sends one order for two presses, and for the same review pressed again later', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    const [one, two] = await Promise.all([tab.coins.send(review), tab.coins.send(review)]);
    expect(two).toEqual(one);
    expect(await tab.coins.send(review)).toEqual(one);
    expect([w.state.submits, w.went.length]).toEqual([1, 1]);
  });

  it('refuses a review that was made before something else went out in that coin, in this tab or another', async () => {
    const [here, there] = [w.tab(), w.tab()];
    const [first, second] = [await reviewed(here, buying('0.002')), await reviewed(there, buying('0.002'))];
    expect((await here.coins.send(first)).result).toBe('accepted');
    expect(await there.coins.send(second)).toMatchObject({ result: 'refused', code: 'next.turn_passed' });
    expect(w.went).toHaveLength(1);
  });

  // Catches: a coin sold from the copy that another tab put in the place of the account it was reviewed on.
  it('uses the practice account already read for the review, never just the wallet', async () => {
    const other = '0x00000000000000000000000000000000000000b7';
    w.state.owner = other;
    w.state.practice = true;
    const tab = w.tab();
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.account_unread');
    accountHeard(other, { venueId: 'sim', account: '7', asOf: new Date(T0 - 1000).toISOString() });
    const review = await reviewed(tab, buying('0.002'));
    expect(review.id).toContain('cq-p7_');
    expect((await tab.coins.send(review)).result).toBe('accepted');
    expect(w.went[0]?.key).toContain(`convert:${other}:cq-p7_`);
  });

  it('refuses a review of the account that stood behind the wallet before', async () => {
    const tab = w.tab();
    const stands = (account: string, seconds: number) =>
      accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date(Date.now() + seconds * 1_000).toISOString() });
    stands('1', 0);
    const before = await reviewed(tab, buying('0.002'));
    stands('2', 1);
    expect(await tab.coins.send(before)).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect(w.went).toEqual([]);
    expect((await tab.coins.send(await reviewed(tab, buying('0.002')))).result).toBe('accepted');
  });

  it('lets one tab send at a time', async () => {
    const [here, there] = [w.tab(), w.tab()];
    const first = await reviewed(here, buying('0.002'));
    expect(await refusedBy(there, selling('0.1'))).toBe('trade.convert_quote_key_reused');
    vi.setSystemTime(T0 + 1);
    const second = await reviewed(there, selling('0.1'));
    let beside: Outcome | null = null;
    w.state.onTheWay = async () => {
      w.state.onTheWay = null;
      beside = await there.coins.send(second);
    };
    expect((await here.coins.send(first)).result).toBe('accepted');
    expect(beside).toMatchObject({ result: 'refused', code: 'next.busy' });
    expect(w.went).toHaveLength(1);
  });

  it('leaves its note behind when the page is closed while the order is on its way', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    let after: Awaited<ReturnType<typeof holdsOf>> = [];
    w.state.onTheWay = () => void (after = holdsOf(w.tab()));
    await tab.coins.send(review);
    expect(after).toMatchObject([{ market: 'BTC-USDC', words: expect.stringContaining('Don’t send it again') }]);
    expect(holdsOf(w.tab())).toEqual([]);
  });

  it.each([
    ['cut after', true],
    ['silent', false],
  ] as const)(
    'holds the coin back after an answer that was lost (%s), also after a reload, until the exchange is heard',
    async (fault, reached) => {
      const tab = w.tab();
      const review = await reviewed(tab, buying('0.002'));
      w.state.submit = fault;
      w.state.settle = false;
      const answer = await tab.coins.send(review);
      expect(answer).toMatchObject({
        result: 'unanswered',
        words: expect.stringMatching(/Buy 0\.002 BTC .* no response yet\. Don’t send it again/),
      });
      expect(await tab.coins.send(review)).toEqual(answer);
      const again = w.tab();
      expect(holdsOf(again)).toMatchObject([{ market: 'BTC-USDC' }]);
      await later(again);
      for (const one of [tab, again]) {
        expect(await refusedBy(one, buying('0.002'))).toBe('next.held');
        expect(await refusedBy(one, selling('0.1'))).toBe('next.held');
        expect(one.coins.swap({ from: 'USDC', to: 'BTC', give: '100' })).toMatchObject({ draft: null });
      }
      expect([w.state.submits, w.went.length]).toEqual([1, reached ? 1 : 0]);
    },
  );

  it('finds out that a lost one did arrive, says so in plain words, and says it before the same goes out again', async () => {
    const tab = w.tab();
    w.state.submit = 'cut after';
    w.state.settle = false;
    await tab.coins.send(await reviewed(tab, buying('0.002')));
    w.state.settle = true;
    w.state.submit = null;
    const again = w.tab();
    await later(again);
    expect(toldBy(again)).toEqual(['Your order did reach the exchange: bought 0.002 of 0.002 BTC at 50,000.']);
    expect(await refusedBy(again, buying('0.002'))).toBe('next.arrived');
    expect(await refusedBy(again, buying('0.002'))).toBe('reviewed');
    expect(w.went).toHaveLength(1);
  });

  // Catches: the window of a lost purchase that never hears its own answer, because a coin's press goes by another name than its review.
  it.each(['cut after', 'cut before'] as const)('says under which name the answer to a lost one will come (%s)', async (fault) => {
    const tab = w.tab();
    w.state.submit = fault;
    w.state.settle = false;
    const answer = await tab.coins.send(await reviewed(tab, buying('0.002')));
    if (answer.result !== 'unanswered') throw new Error(answer.result);
    w.state.settle = true;
    w.state.submit = null;
    await later(tab);
    const now = tab.orders.became.read();
    expect(answer.presses).toHaveLength(1);
    expect('value' in now && now.value.map((one) => one.review)).toEqual(answer.presses);
  });

  // Catches: an earlier purchase sounding like a receipt for the order being reviewed now.
  it('dates the previous coin order by the press and sends nothing on the new review', async () => {
    const tab = w.tab();
    w.state.submit = 'cut after';
    w.state.settle = false;
    const earlier = await reviewed(tab, buying('0.002'));
    const pressed = Date.now();
    expect((await tab.coins.send(earlier)).result).toBe('unanswered');
    vi.setSystemTime(pressed + 120_000);
    w.state.settle = true;
    w.state.submit = null;
    const again = w.tab();
    await later(again);
    const review = await again.coins.review(selling('0.1'));
    expect(review).toMatchObject({ refused: 'next.arrived' });
    if (!('refused' in review)) throw new Error('Expected the earlier result.');
    expect(review.words).toContain(`Earlier order at ${clock(pressed)}`);
    expect(review.words).not.toContain(clock(Date.now()));
    expect(review.words).toContain('bought 0.002 of 0.002 BTC at 50,000');
    expect(review.words).toContain('Nothing was sent now.');
    expect(w.went).toHaveLength(1);
    expect(w.state.submits).toBe(1);
  });

  it('finds out that a lost one never left, takes it back so that it never can, and lets the person go on', async () => {
    const tab = w.tab();
    w.state.submit = 'cut before';
    expect((await tab.coins.send(await reviewed(tab, buying('0.002')))).result).toBe('unanswered');
    w.state.submit = null;
    await later(tab);
    expect(toldBy(tab)).toEqual(["What was sent in BTC never reached the exchange, and it can't any more. You can send it again."]);
    expect([...w.rows.values()].every((row) => row.withdrawn)).toBe(true);
    expect((await tab.coins.send(await reviewed(tab, buying('0.002')))).result).toBe('accepted');
    expect(w.went).toHaveLength(1);
  });

  it('never calls an order filled that the exchange took without showing it', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    w.state.submit = 'blind';
    w.state.settle = false;
    expect(await tab.coins.send(review)).toMatchObject({
      result: 'unanswered',
      words: expect.stringContaining('the filled amount isn’t known yet'),
    });
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.held');
    w.state.settle = true;
    await later(tab);
    expect(toldBy(tab)).toEqual(['Your order did reach the exchange: bought 0.002 of 0.002 BTC at 50,000.']);
  });

  it('sends nothing when this browser can’t write down that it does', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    w.state.storage = false;
    expect(await tab.coins.send(review)).toMatchObject({ result: 'refused', code: 'next.no_memory' });
    expect(w.state.submits).toBe(0);
  });

  it('still tells what became of it when the browser stops keeping things right after it left', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    w.state.onTheWay = () => void (w.state.storage = false);
    expect((await tab.coins.send(review)).result).toBe('accepted');
    expect(w.went).toHaveLength(1);
  });

  it('knows of one that today’s page sent without an answer, and asks about it too', async () => {
    const key = `convert:${OWNER}:cq-from-today`;
    w.box.set(
      `venue-convert-unconfirmed:${OWNER.toUpperCase().replace('0X', '0x')}`,
      JSON.stringify({
        actionKey: key,
        venueClientOrderId: '0x1',
        sent: { at: new Date(T0).toISOString(), side: 'buy', from: 'USDC', to: 'BTC', amount: '100' },
      }),
    );
    const tab = w.tab();
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.held');
    expect(holdsOf(tab)).toMatchObject([{ market: 'BTC-USDC', since: T0 }]);
    w.box.clear();
    w.box.set(`venue-convert-unconfirmed:${OWNER}`, '{"broken');
    expect(await refusedBy(w.tab(), buying('0.002'))).toBe('next.no_memory');
  });

  /** An account is heard once for all of them, so each answer is newer than the last. */
  let heardAt = T0 + 3_600_000;
  // Catches: a copy on which that coin is held back by a purchase of the account before it, or which asks its own exchange about it and then says
  // that it never came, also once it was answered.
  it.each([
    ['says so', { account: 'before' }],
    ['was written down before anybody noted the account', {}],
  ])('leaves one that today’s page sent from another account to that account: it %s', async (_name, noted) => {
    const stands = (account: string) => accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date((heardAt += 1_000)).toISOString() });
    const actionKey = `convert:${OWNER}:cq-from-the-one-before`;
    const sent = { at: new Date(T0).toISOString(), side: 'buy', from: 'USDC', to: 'BTC', amount: '100' };
    w.box.set(`venue-convert-unconfirmed:${OWNER}`, JSON.stringify({ actionKey, venueClientOrderId: '0x1', sent, ...noted }));
    const tab = w.tab();
    const seen = async () => [await refusedBy(tab, buying('0.002')), holdsOf(tab)?.length, toldBy(tab).length];
    if ('account' in noted) {
      stands('copy');
      expect(await seen()).toEqual(['reviewed', 0, 0]);
    }
    stands('before');
    expect(await seen()).toEqual(['next.held', 1, 0]);
    const [held] = holdBook(OWNER, w.storage).list();
    holdBook(OWNER, w.storage).settle(held!, 'next', { reached: true, words: '' });
    stands('copy');
    expect(await seen()).toEqual(['reviewed', 0, 0]);
  });

  it('asks once more at the press, for what today’s page sent after the review', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    const sent = { at: new Date(T0).toISOString(), side: 'sell', from: 'BTC', to: 'USDC', amount: '0.1' };
    w.box.set(
      `venue-convert-unconfirmed:${OWNER}`,
      JSON.stringify({ actionKey: `convert:${OWNER}:cq-later`, venueClientOrderId: '0x1', sent }),
    );
    expect(await tab.coins.send(review)).toMatchObject({ result: 'refused', code: 'next.held' });
    expect(w.state.submits).toBe(0);
  });
});

describe('what isn’t known, or isn’t allowed, stops it with a reason', () => {
  it.each([
    ['fee unknown', buying('0.002'), 'next.fee_unknown'],
    ['fee unknown', selling('0.5'), 'next.fee_unknown'],
    ['own fee unknown', selling('0.5'), 'next.fee_unknown'],
    ['fill unknown', buying('0.002'), 'next.price_unknown'],
    ['thin', buying('0.002'), 'next.too_thin'],
    ['cut', buying('0.002'), 'next.uncertain'],
  ] as const)('%s', async (fault, draft, code) => {
    const tab = w.tab();
    w.state.quote = fault;
    expect(await refusedBy(tab, draft)).toBe(code);
  });

  it('a balance that can’t be read, one that is too small, and dollars that lie with the futures', async () => {
    const tab = w.tab();
    w.state.haveUnread = true;
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.error');
    expect(tab.coins.swap({ from: 'USDC', to: 'BTC', give: '100' })).toMatchObject({ draft: null, gives: null });
    w.state.haveUnread = false;
    // 100 dollars at the price of now, and up to 101.50 when it runs.
    w.state.dollars = dec('101.49')!;
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.not_enough');
    w.state.dollars = dec('101.5')!;
    expect(await refusedBy(tab, buying('0.002'))).toBe('reviewed');
    w.state.dollars = ZERO;
    w.state.aside = dec('500')!;
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.dollars_aside');
    expect(tab.coins.swap({ from: 'USDC', to: 'BTC', give: '100' }).problems[0]!.words).toContain('500.00 USDC is in your futures balance');
  });

  // Catches: "buy $10 of BTC", the smallest order the app names, asked to allow trading and then refused with no amount that can go (#20054).
  it('a purchase that is too small says first which amount can go, and that amount can', async () => {
    const tab = w.tab();
    const dollars = (amount: string): Draft => ({ ...buying('1'), size: { in: 'quote', amount } }) as Draft;
    const words = 'Too small: the exchange’s minimum order is 10 USDC, and BTC trades in increments of 0.00001. Enter 11 USDC or more.';
    // 10 dollars buy 0.00019 at 50,750, the worst price, and that is worth 9.65.
    for (const session of ['needed', w.state.session] as const) {
      w.state.session = session;
      expect(await tab.coins.review(dollars('10'))).toEqual({ refused: 'next.too_small', words });
      expect(tab.coins.preview(dollars('10')).problems).toEqual([{ field: 'size', words, weight: 'stops' }]);
    }
    expect(w.state.asked).toBe(0);
    // Only our service sees that it is too small, because the price rose just before it was asked.
    w.state.quote = 'too small';
    expect(await tab.coins.review(dollars('10.16'))).toEqual({ refused: 'next.too_small', words });
    w.state.quote = null;
    // The amount it names still goes at a higher price.
    w.state.ask = '51000';
    const review = await reviewed(tab, dollars('11'));
    expect(review.preview.size).toBe('0.00021');
    expect(await tab.coins.send(review)).toMatchObject({ result: 'accepted' });
  });

  // Catches: somebody who paid in, can't buy a coin with it and is told of no way, or is offered one balance where even that wouldn't pay.
  it('dollars that lie with the futures come with the step that makes one balance, as long as both together would pay', async () => {
    const tab = w.tab();
    const ask = { from: 'USDC', to: 'BTC', give: '100' } as const;
    const first = () => tab.coins.swap(ask).problems[0];
    const step = { words: 'balance' };
    w.state.dollars = ZERO;
    w.state.aside = dec('500')!;
    expect(first()).toMatchObject({ field: 'account', next: step });
    expect(await stepAfter(tab, buying('0.002'))).toMatchObject(step);
    w.state.dollars = dec('40')!;
    expect(first()).toMatchObject({ field: 'size', fits: '40', next: step });
    expect(first()!.words).toContain('Available to buy: 40.00 USDC. Another 500.00 USDC is in your futures balance.');
    expect(await stepAfter(tab, buying('0.002'))).toMatchObject(step);
    w.state.turnedDown = { balance: 'Rejected in your wallet.' };
    expect(first()).toMatchObject({ words: 'Rejected in your wallet.', next: step });
    w.state.aside = dec('59.99')!;
    expect(first()).toMatchObject({ words: 'Available: 40.00 USDC.', fits: '40' });
    expect(first()!.next).toBeUndefined();
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.not_enough');
  });

  // Catches: "You have no USDC" beside $10,000 that stand behind an open trade, and what a coin costs gone with the dollars for it.
  it('dollars held behind an open trade are named as held, and what the coin would cost is still told', () => {
    const tab = w.tab();
    const ask = { from: 'USDC', to: 'BTC', give: '100' } as const;
    const before = tab.coins.swap(ask);
    w.state.dollars = ZERO;
    w.state.held = dec('1000')!;
    const now = tab.coins.swap(ask);
    expect(now.problems.map((one) => one.words)).toEqual([
      'Your USDC in trading is used as margin by your positions and orders, so it can’t buy a coin right now.',
    ]);
    expect(now).toMatchObject({ draft: null, gets: before.gets, cost: before.cost, fee: before.fee });
    expect(before.fee).not.toBeNull();
    expect(tab.coins.swap({ ...ask, give: 'all' })).toMatchObject({ draft: null, gives: null, problems: now.problems });
    w.state.held = ZERO;
    expect(tab.coins.swap(ask).problems[0]!.words).toBe('No USDC available in your trading account.');
  });

  it('a wallet that isn’t there, trading that isn’t allowed, and a fee nobody agreed to', async () => {
    const tab = w.tab();
    w.state.agreed = '9';
    expect(await refusedBy(tab, selling('0.5'))).toBe('next.fee_not_agreed');
    expect(await stepAfter(tab, selling('0.5'))).toMatchObject({ words: 'fee' });
    expect(await refusedBy(tab, buying('0.002'))).toBe('reviewed');
    w.state.session = 'needed';
    expect(await refusedBy(tab, buying('0.002'))).toBe('trade.venue_session_needed');
    expect(await stepAfter(tab, buying('0.002'))).toMatchObject({ words: 'trading' });
    w.state.missing = ['trading'];
    expect(tab.coins.swap({ from: 'USDC', to: 'BTC', give: '100' })).toMatchObject({
      draft: null,
      problems: [{ field: 'account', next: { words: 'trading' } }],
    });
    w.state.owner = null;
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.no_wallet');
  });

  // Catches: "Allow trading" in a frozen account, which our service refuses, so that the button does nothing.
  it.each([buying('0.002'), selling('0.5')])('offers no permission in a frozen account, and says why: $do', async (draft) => {
    const tab = w.tab();
    w.state.session = 'needed';
    w.state.missing = ['trading', 'fee'];
    const ask = draft.do === 'open' ? { from: 'USDC', to: 'BTC', give: '100' } : { from: 'BTC', to: 'USDC', give: '0.5' };
    for (const frozen of ['asked', 'read'] as const) {
      w.state.frozen = frozen;
      const no = await tab.coins.review(draft);
      expect(no).toMatchObject({ refused: 'next.frozen', words: expect.stringContaining('Your account is frozen') });
      expect(no).not.toHaveProperty('next');
    }
    const { problems } = tab.coins.swap(ask);
    expect(problems.map(({ words, next }) => [words, next])).toEqual([[expect.stringContaining('Your account is frozen'), undefined]]);
  });

  // Catches: whoever just chose their wallet sees "Review", and the same button asks for "Allow trading" a moment later, or is told
  // to allow what they had allowed already.
  it('offers no review before it is known whether this browser may trade, and a review waits for that', async () => {
    const tab = w.tab();
    const ask = { from: 'USDC', to: 'BTC', give: '100' } as const;
    w.state.missing = null;
    expect(tab.coins.swap(ask)).toMatchObject({ draft: null, problems: [{ field: 'account', weight: 'stops', reading: true }] });
    let known = () => {};
    w.state.checking = new Promise((go) => (known = go));
    w.state.session = 'needed';
    const heard = vi.fn();
    const answer = refusedBy(tab, buying('0.002')).then(heard);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(heard).not.toHaveBeenCalled();
    w.state.session = 'none';
    known();
    await answer;
    expect(heard).toHaveBeenCalledWith('reviewed');
    w.state.missing = [];
    expect(tab.coins.swap(ask).draft).not.toBeNull();
  });

  // Catches: Review appears between permission answers. An empty missing list can mean either allowed or still being checked.
  it('waits only for the permissions needed by each side, then offers the right step', () => {
    const { coins } = w.tab();
    const buy = () => coins.swap({ from: 'USDC', to: 'BTC', give: '100' });
    const sell = () => coins.swap({ from: 'BTC', to: 'USDC', give: 'all' });
    const checking = { field: 'account', weight: 'stops', reading: true };

    w.state.unread = ['trading'];
    expect(buy()).toMatchObject({ draft: null, problems: [checking] });
    expect(sell()).toMatchObject({ draft: null, problems: [checking] });

    w.state.unread = ['fee'];
    expect(buy().draft).not.toBeNull();
    expect(sell()).toMatchObject({ draft: null, problems: [checking] });
    expect(coins.preview(selling('1')).problems).toMatchObject([checking]);
    w.state.missing = ['trading'];
    expect(sell()).toMatchObject({ draft: null, problems: [checking] });

    w.state.unread = ['stops'];
    w.state.missing = ['trading', 'fee'];
    expect(sell().problems).toMatchObject([{ next: { words: 'trading and fee' } }]);
    w.state.missing = ['fee'];
    expect(sell().problems).toMatchObject([{ next: { words: 'fee' } }]);
    w.state.missing = [];
    expect(sell().draft).toEqual(selling('1'));
    expect(coins.preview(selling('1')).problems).toEqual([]);
  });

  it('never opens a wallet from a review, and offers the step where one is needed', async () => {
    const tab = w.tab();
    w.state.quote = 'no connection';
    expect(await refusedBy(tab, buying('0.002'))).toBe('next.confirm_wallet');
    expect(w.state.prompts).toBe(0);
    expect(await stepAfter(tab, buying('0.002'))).toMatchObject({ words: 'Confirm your wallet' });
    const [problem] = tab.coins.swap({ from: 'USDC', to: 'BTC', give: '100' }).problems;
    await problem!.next!.start();
    expect(w.state.prompts).toBe(1);
    expect(tab.coins.swap({ from: 'USDC', to: 'BTC', give: '100' }).draft).not.toBeNull();
  });

  it('a review that is too old by how long the price lives, whatever this device’s clock says', async () => {
    w.state.windowMs = 5_000;
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    expect(review.until).toBe(T0 + 5_000);
    vi.setSystemTime(T0 + 5_000);
    expect(await tab.coins.send(review)).toMatchObject({ result: 'refused', code: 'next.review_old' });
    expect(w.state.submits).toBe(0);
  });

  it('a wallet that signs only after the price has run out', async () => {
    const tab = w.tab();
    const review = await reviewed(tab, buying('0.002'));
    w.state.signsIn = 20_000;
    expect(await tab.coins.send(review)).toEqual({
      result: 'refused',
      code: 'trade.convert_quote_expired',
      words: 'Quote expired. Nothing was sent. Review it again.',
    });
    expect([w.went, holdsOf(tab)]).toEqual([[], []]);
  });

  it('another wallet, one that says no, and an exchange that does', async () => {
    const tab = w.tab();
    const first = await reviewed(tab, buying('0.002'));
    w.state.owner = '0x00000000000000000000000000000000000000c3';
    expect(await tab.coins.send(first)).toMatchObject({ result: 'refused', code: 'next.other_wallet' });
    w.state.owner = OWNER;
    w.state.declines = true;
    expect(await tab.coins.send(await reviewed(tab, buying('0.002')))).toMatchObject({ result: 'refused', code: 'next.wallet_rejected' });
    expect(w.state.submits).toBe(0);
    w.state.declines = false;
    w.state.submit = 'refused';
    expect(await tab.coins.send(await reviewed(tab, buying('0.002')))).toMatchObject({
      result: 'refused',
      code: 'insufficient_funds',
      words: 'Not enough USDC.',
    });
    expect(holdsOf(tab)).toEqual([]);
    w.state.submit = null;
    w.state.accept = 'cut';
    expect(await tab.coins.send(await reviewed(tab, buying('0.002')))).toMatchObject({ result: 'refused', code: 'next.no_answer' });
    expect(holdsOf(tab)).toEqual([]);
  });

  it.each([
    ['a bet on a fall', { ...buying('0.002'), side: 'short' }, 'next.not_for_coins'],
    ['a stop', { ...buying('0.002'), stop: '40000' }, 'next.not_for_coins'],
    ['a price of one’s own', { ...buying('0.002'), kind: 'limit', price: '40000' }, 'next.not_for_coins'],
    ['borrowed money', { ...buying('0.002'), leverage: '3' }, 'next.not_for_coins'],
    ['a nearer bound than ours', { ...buying('0.002'), slip: '0.001' }, 'next.bound_too_near'],
    ['a nearer worst price than ours', { ...buying('0.002'), price: '50100' }, 'next.bound_too_near'],
    ['more than all of it', selling('1.1'), 'next.no_size'],
    ['an amount between two steps', buying('0.0020001'), 'next.off_step'],
  ] as [string, Draft, string][])('%s', async (_, draft, code) => {
    expect(await refusedBy(w.tab(), draft)).toBe(code);
    expect(w.state.asked).toBe(code === 'next.bound_too_near' ? 1 : 0);
  });
});

// Catches: a person's own largest slippage that holds for futures and is silently ignored for a coin, which then goes out at our service's far wider one.
describe('their own largest slippage', () => {
  it('holds a purchase and a sale of a coin, before the press and in what is sent', async () => {
    const tab = w.tab();
    const wide = await reviewed(tab, buying('0.002'));
    w.state.slips = { open: '0.001', close: '0.002' };
    const before = tab.coins.preview(buying('0.002'));
    expect(before).toMatchObject({ worst: '50050', slip: { at: '0.001', own: true } });
    const buys = await reviewed(tab, buying('0.002'));
    expect(buys.preview).toMatchObject({ worst: '50050', slip: { at: '0.001', own: true } });
    expect(Number(wide.preview.worst)).toBeGreaterThan(50_050);
    expect(await tab.coins.send(buys)).toMatchObject({ result: 'accepted' });
    expect(w.went.at(-1)).toMatchObject({ side: 'buy', limit: '50050' });
    const sells = await reviewed(tab, selling('0.1'));
    expect(sells.preview).toMatchObject({ slip: { at: '0.002', own: true } });
    expect(Number(sells.preview.worst)).toBeGreaterThanOrEqual(Number(w.state.bid) * 0.998);
  });
  it('sends nothing where our service answers with a wider one', async () => {
    w.state.slips = { open: '0.001', close: null };
    w.state.old = true;
    expect(await refusedBy(w.tab(), buying('0.002'))).toBe('next.bound_too_near');
  });
});

describe('what a person types', () => {
  const swap = (ask: SwapAsk) => w.tab().coins.swap(ask);

  it('turns dollars into the coin and back, and never costs more than was typed, not even at the worst price', () => {
    expect(swap({ from: 'USDC', to: 'BTC', give: '100' })).toMatchObject({
      gives: { asset: 'USDC', amount: '98.5' },
      gets: { asset: 'BTC', amount: '0.001968621' },
      worst: '99.9775',
      price: '50000',
      problems: [],
      draft: { ...buying('0.002'), size: { in: 'quote', amount: '100' } },
    });
    expect(swap({ from: 'BTC', to: 'USDC', give: 'all' })).toMatchObject({ gives: { asset: 'BTC', amount: '0.5' }, draft: selling('1') });
    expect(swap({ from: 'USDC', to: 'BTC', get: '0.002' }).draft).toEqual(buying('0.002'));
  });

  it('keeps room for a price that runs when all of it goes in', async () => {
    const all = swap({ from: 'USDC', to: 'BTC', give: 'all' });
    expect(Number(all.worst)).toBeLessThanOrEqual(1000);
    const typed = swap({ from: 'USDC', to: 'BTC', give: '1000' });
    expect(typed).toMatchObject({ gets: all.gets, worst: all.worst, problems: [] });
    expect(await refusedBy(w.tab(), typed.draft!)).toBe('reviewed');
  });

  // Catches: "buy $120" that costs $120.57, because the size was fitted to the price of the moment it was typed in.
  it('buys less, and never for more than was typed, when the price rises before the review', async () => {
    const { draft } = swap({ from: 'USDC', to: 'BTC', give: '120' });
    w.state.ask = '52000';
    const tab = w.tab();
    const review = await reviewed(tab, draft!);
    const { size, worst } = review.preview;
    expect([size, mul(dec(size)!, dec(worst)!, 'ceil') <= dec('120')!]).toEqual(['0.00227', true]);
    expect(await tab.coins.send(review)).toMatchObject({ result: 'accepted' });
    expect(w.went).toEqual([expect.objectContaining({ size, limit: worst })]);
    expect(dec('1000')! - w.state.dollars <= dec('120')!).toBe(true);
  });

  // Catches: somebody whose coin is worth less than the smallest order, and who is told that it can't be sold although the exchange takes it.
  it('sells the last of a coin however little it is worth, and says no to a small part of more', async () => {
    w.state.coin = dec('0.0001567')!;
    const all = { from: 'BTC', to: 'USDC', give: 'all' } as const;
    const small = /^Minimum sale/;
    expect(swap({ ...all, give: '0.0001' }).problems.map((one) => one.words)).toEqual([expect.stringMatching(small)]);
    const { draft, problems } = swap(all);
    expect(problems).toEqual([
      expect.objectContaining({ weight: 'warns', words: '0.0000067 BTC can’t be sold: BTC trades in increments of 0.00001.' }),
    ]);
    const tab = w.tab();
    const review = await reviewed(tab, draft!);
    expect(review.preview.size).toBe('0.00015');
    expect(review.preview.problems).toEqual(problems);
    expect(await tab.coins.send(review)).toMatchObject({ result: 'accepted' });
    expect(w.went).toEqual([expect.objectContaining({ size: '0.00015' })]);
    // What another order keeps is still there, so this is a part, and the exchange takes no small one.
    w = world();
    w.state.coin = dec('0.0001567')!;
    w.state.kept = dec('0.5')!;
    expect(swap(all).problems.map((one) => one.words)).toEqual([expect.stringMatching(small)]);
  });

  // Catches: "Sell all of your BTC" over a sale of the free part, while a loan or an order holds the rest (#23634).
  it('calls a sale of all that is free a part while something holds the rest', async () => {
    const all = { from: 'BTC', to: 'USDC', give: 'all' } as const;
    const told = async () => {
      const { effect, partHeld, size } = (await reviewed(w.tab(), swap(all).draft!)).preview;
      return [size, effect, partHeld];
    };
    expect(await told()).toEqual(['0.5', 'closes', undefined]);
    w.state.kept = dec('0.0334957')!;
    expect(await told()).toEqual(['0.5', 'shrinks', true]);
  });

  // Catches: "You get about $10.53" for a leftover worth $0.61, because the smallest sale was counted instead (#18611).
  it('says of less than one step that it stays, and not what the smallest sale would bring', () => {
    w.state.coin = dec('0.0000067')!;
    for (const give of ['all', '0.000001'] as const) {
      const none = swap({ from: 'BTC', to: 'USDC', give });
      expect(none).toMatchObject({ gives: null, gets: null, worst: null, draft: null });
      expect(none.problems.map((one) => one.words)).toEqual(['Your 0.0000067 BTC can’t be sold: BTC trades in increments of 0.00001.']);
    }
  });

  // Catches: "You can only sell a coin you own", said to somebody who owns it (#18499).
  it('says how to sell a coin that is owned, and only without one that it has to be owned', () => {
    const short = {
      do: 'open',
      market: 'BTC-USDC',
      side: 'short',
      size: { in: 'base', amount: '0.1' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    } as const;
    const words = () =>
      w
        .tab()
        .coins.preview(short)
        .problems.map((one) => one.words)
        .join();
    expect(words()).toContain('Set a limit price to sell BTC here.');
    w.state.coin = 0n;
    expect(words()).toContain('You can only sell a coin you own.');
  });

  it('shows the exact unsellable remainder from the balance at review, only when a sale leaves less than one step', async () => {
    const tab = w.tab();
    const all = selling('1');
    expect(tab.coins.preview(all).problems).toEqual([]);
    w.state.coin = dec('0.500000000000000001')!;
    const warning = { weight: 'warns', words: '0.000000000000000001 BTC can’t be sold: BTC trades in increments of 0.00001.' };
    expect((await reviewed(tab, all)).preview).toMatchObject({ size: '0.5', problems: [warning] });
    expect(tab.coins.preview(all).problems).toMatchObject([warning]);
    expect((await reviewed(tab, selling('0.5'))).preview.problems).toEqual([]);
    w.state.coin = dec('0.5')!;
    expect((await reviewed(tab, all)).preview.problems).toEqual([]);
    expect(w.went).toEqual([]);
  });

  it('leaves one that waits for a price of its own to the orders, and shows the size they will review', () => {
    const ask: SwapAsk = { from: 'USDC', to: 'BTC', give: '100', at: '40000' };
    expect(swap(ask)).toMatchObject({
      gives: { asset: 'USDC', amount: '100' },
      gets: { asset: 'BTC', amount: '0.002499' },
      price: '40000',
      problems: [],
      draft: { do: 'open', market: 'BTC-USDC', side: 'long', size: { in: 'base', amount: '0.0025' }, kind: 'limit', price: '40000' },
    });
    w.state.waits = 'That price is on the other side of the market.';
    expect(swap(ask)).toMatchObject({ problems: [{ words: w.state.waits }], draft: null });
    // Not a price yet: nothing to say, and nothing to send.
    expect(swap({ ...ask, at: '0' })).toMatchObject({ problems: [], draft: null });
  });

  it('keeps a waiting order available in either direction when the market stops instant trades', () => {
    const buy = { from: 'USDC', to: 'BTC', give: '100' };
    const sell = { from: 'BTC', to: 'USDC', give: '0.1' };
    w.state.mode = 'limit_only';
    for (const ask of [buy, sell]) {
      expect(swap(ask)).toMatchObject({ draft: null, problems: [{ field: 'market', words: 'BTC takes only limit orders right now.' }] });
      expect(swap({ ...ask, at: '40000' }).draft).toMatchObject({
        kind: 'limit',
        market: 'BTC-USDC',
        do: 'open',
        side: ask === buy ? 'long' : 'short',
      });
    }
    w.state.mode = 'cancel_only';
    for (const ask of [buy, sell])
      for (const form of [ask, { ...ask, at: '40000' }]) {
        expect(swap(form)).toMatchObject({ draft: null, problems: [{ field: 'market', words: 'BTC takes no new orders right now.' }] });
      }
  });

  it('names what can’t be done in one sentence', () => {
    const words = (ask: SwapAsk) => swap(ask).problems.map((one) => one.words);
    expect(words({ from: 'BTC', to: 'ETH', give: '1' })).toEqual(['This goes through USDC: sell your BTC first, then buy ETH.']);
    expect(words({ from: 'USDC', to: 'AAPL', give: '1' })).toEqual(['You can’t buy or sell AAPL here to own it.']);
    expect(words({ from: 'USDC', to: 'OLD', give: '1' })).toEqual(['OLD can’t be bought or sold right now.']);
    expect(words({ from: 'USDC', to: 'BTC', give: '3' })).toEqual(['Minimum order about 10.15 USDC now.']);
    expect(words({ from: 'USDC', to: 'BTC', give: '5000' })).toEqual(['Available: 1,000.00 USDC.']);
    expect(words({ from: 'BTC', to: 'USDC', give: '2' })).toEqual(['Available to sell: 0.5 BTC.']);
    w.state.coin = ZERO;
    expect(words({ from: 'BTC', to: 'USDC', give: '1' })).toEqual([
      'No BTC available to sell in your trading account. Coins in your own wallet can’t be sold here.',
    ]);
    w.state.paused = true;
    expect(words({ from: 'USDC', to: 'BTC', give: '100' })).toEqual(['Buying and selling coins is paused right now.']);
  });
});

/** The same small generator everywhere, so that a failure can be run again. */
const chance = (seed: number) => () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed / 2_147_483_647;
};

describe('invariants, over many amounts, prices and faults', () => {
  it('money moves only as reviewed, at most once for each press, and never beyond the worst that was named', async () => {
    const next = chance(20_261_224);
    const seen = { accepted: 0, refused: 0, unanswered: 0 };
    const pick = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!;
    for (let round = 0; round < 150; round += 1) {
      w = world();
      const cents = 100 + Math.floor(next() * 9_000_000);
      w.state.ask = String(cents + 1);
      w.state.bid = String(cents);
      w.pair.lotSize = pick(['0.00001', '0.001', '0.1']);
      w.state.coin = dec((next() * 90 + 1).toFixed(8))!;
      w.state.dollars = dec((next() * 900_000 + 20_000).toFixed(6))!;
      const tab = w.tab();
      const typed = (next() * 20_000 + 15).toFixed(pick([0, 2, 6]));
      const buys = next() < 0.5;
      const ask: SwapAsk = buys
        ? { from: 'USDC', to: 'BTC', give: typed }
        : { from: 'BTC', to: 'USDC', give: pick(['all', (next() * 2).toFixed(6)]) };
      const { draft, gives } = tab.coins.swap(ask);
      if (!draft) continue;
      const review = await tab.coins.review(draft);
      if ('refused' in review) throw new Error(`${review.refused} ${review.words} ${JSON.stringify(ask)} ${cents} ${w.pair.lotSize}`);
      const { size, worst, fee } = review.preview;
      // What somebody types to spend is the most it can cost, in the form and in the review.
      if (buys) expect([dec(gives!.amount)! <= dec(typed)!, mul(dec(size)!, dec(worst)!, 'ceil') <= dec(typed)!]).toEqual([true, true]);
      const [dollars, coin] = [w.state.dollars, w.state.coin];
      // The price of the moment it goes out is another one.
      w.state.ask = String(Math.max(1, Math.round(cents * (0.98 + next() * 0.04))) + 1);
      w.state.bid = String(Math.max(1, Number(w.state.ask) - 1));
      w.state.submit = pick([null, null, 'half', 'nothing', 'cut before', 'cut after', 'silent', 'refused', 'blind'] as const);
      w.state.accept = pick([null, null, null, 'cut', 'other key'] as const);
      const answers = await Promise.all([tab.coins.send(review), tab.coins.send(review), w.tab().coins.send(review)]);
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]!.result).toBe('refused');
      expect(w.went.length).toBeLessThanOrEqual(1);
      for (const one of w.went) expect([one.side, one.size, one.limit]).toEqual([buys ? 'buy' : 'sell', size, worst]);
      const [paid, got] = [dollars - w.state.dollars, w.state.coin - coin];
      const atWorst = mul(dec(size)!, dec(worst)!, 'ceil');
      if (buys) expect(paid >= ZERO && got >= ZERO && paid <= atWorst).toBe(true);
      else expect(-got >= ZERO && -got <= dec(size)! && -paid <= mul(dec(size)!, dec(w.state.bid)!, 'ceil')).toBe(true);
      expect(dec(fee)! > ZERO).toBe(true);
      const [answer] = answers;
      seen[answer!.result] += 1;
      if (answer!.result === 'refused') expect([paid, got]).toEqual([ZERO, ZERO]);
      if (answer!.result === 'accepted') expect(buys ? got > ZERO : -got === dec(answer!.filled)!).toBe(true);
      // Whoever got no answer is held back until there is one, and hears it.
      if (answer!.result === 'unanswered') {
        expect(await refusedBy(w.tab(), draft)).toBe('next.held');
        const again = w.tab();
        await later(again);
        if (w.state.submit !== 'silent') expect([holdsOf(again), toldBy(again).length]).toEqual([[], 1]);
      }
      expect(w.went.length).toBeLessThanOrEqual(1);
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(15);
  });
});
