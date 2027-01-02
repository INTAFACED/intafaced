import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { orderSummary, reviewStop, targetOf } from '../../base/exits';
import { answersTo } from '../../base/answer-to';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';
import { cents, shown } from './words';

/** A press without an answer says under which name its answer will come, and the answer comes under exactly that one. Every figure is TEST. */
const [BTC, ETH, SOL] = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'] as const;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-30T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  return () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  };
});
const limit = (market: string, price: string): Draft =>
  ({ do: 'open', market, side: 'long', size: { in: 'base', amount: '1' }, kind: 'limit', price, stop: 'none', target: 'none' }) as Draft;
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function press(tab: Orders, draft: Draft): Promise<{ made: Reviewed; answer: Outcome }> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  const answer = await running(tab.send(made));
  await vi.advanceTimersByTimeAsync(1_000);
  return { made, answer };
}
/** What the page has heard once the exchange answered after all. */
async function heard(tab: Orders) {
  const stop = tab.start();
  await vi.advanceTimersByTimeAsync(5_000);
  stop();
  const now = tab.became.read();
  return 'value' in now ? now.value : [];
}
async function rests(tab: Orders, market: string, price: string): Promise<string> {
  const { answer } = await press(tab, limit(market, price));
  if (answer.result !== 'accepted') throw new Error(answer.words);
  return answer.orders[0]!;
}

describe('a press without an answer', () => {
  it('names itself, and so does what became of it: of two cancels in one market each hears only its own', async () => {
    const x = exchange();
    const tab = x.tab();
    const [one, two] = [await rests(tab, BTC, '45000'), await rests(tab, BTC, '44000')];
    x.faults.set(BTC, 'cut after');
    const first = await press(tab, { do: 'cancel', market: BTC, orders: [one] });
    expect(first.answer).toMatchObject({ result: 'unanswered', presses: [first.made.id] });
    // The desk gives back what was typed for exactly this press by that name.
    expect(tab.holds.read()).toMatchObject({ value: [{ market: BTC, review: first.made.id }] });
    const early = await heard(tab);
    expect(answersTo([first.made.id], early)).toMatchObject([{ market: BTC, review: first.made.id, reached: true }]);

    const second = await press(tab, { do: 'cancel', market: BTC, orders: [two] });
    if (second.answer.result !== 'unanswered') throw new Error(second.answer.result);
    expect(second.answer.presses).toEqual([second.made.id]);
    expect(second.made.id).not.toBe(first.made.id);
    expect(answersTo(second.answer.presses, early), 'the answer to the first says nothing about the second').toBeUndefined();
    expect(answersTo(second.answer.presses, await heard(tab))).toMatchObject([{ review: second.made.id }]);
  });

  it('gives each market of one press its own name, and keeps what the rest was told at once', async () => {
    const x = exchange();
    const tab = x.tab();
    const ids = [await rests(tab, BTC, '45000'), await rests(tab, ETH, '2500'), await rests(tab, SOL, '90')];
    x.faults.set(BTC, 'cut after');
    x.faults.set(ETH, 'cut after');
    x.faults.set(SOL, 'cancels');
    const { made, answer } = await press(tab, { do: 'cancel', orders: ids });
    if (answer.result !== 'unanswered') throw new Error(`${answer.result}`);
    expect([...answer.presses!].sort()).toEqual([`${made.id}.${BTC}`, `${made.id}.${ETH}`]);
    expect(answer.atOnce).toMatch(/^SOL: /);
    expect(answer.atOnce).not.toMatch(/BTC|ETH/);
    const told = await heard(tab);
    expect(
      answersTo(answer.presses, told)
        ?.map((one) => one.market)
        .sort(),
    ).toEqual([BTC, ETH]);
    expect(answersTo(answer.presses, told.slice(1)), 'one of them still waits').toBeUndefined();
  });

  // Catches: a cancellation that never arrived sending the reader to settings while the order can still fill.
  it('points to orders and fills when a cancellation never reached the exchange', async () => {
    const x = exchange();
    const tab = x.tab();
    const id = await rests(tab, BTC, '45000');
    x.faults.set(BTC, 'cut before');
    const { made, answer } = await press(tab, { do: 'cancel', market: BTC, orders: [id] });
    expect(answer).toMatchObject({ result: 'unanswered', presses: [made.id] });
    const [told] = await heard(tab);
    expect(told).toMatchObject({ review: made.id, reached: false });
    expect(told!.words).toMatch(
      /^Your cancellation in BTC at \d\d:\d\d never reached the exchange\. Check Open orders and History for fills\.$/,
    );
  });

  // Catches: "did reach the exchange" of a cancel that never arrived, because its order had filled and so no longer waited.
  it('never says that a cancel arrived when its order filled instead', async () => {
    const x = exchange();
    const tab = x.tab();
    const id = await rests(tab, BTC, '45000');
    x.faults.set(BTC, 'cut before');
    const { made, answer } = await press(tab, { do: 'cancel', market: BTC, orders: [id] });
    expect(answer).toMatchObject({ result: 'unanswered', presses: [made.id] });
    x.fill(id, '1');
    const [told] = await heard(tab);
    expect(told).toMatchObject({ review: made.id });
    expect(told!.words).toBe('What you cancelled in BTC no longer waits at the exchange. It was cancelled, or it filled first.');
  });

  // Catches: "the cancel did reach the exchange" in front of an order that wasn't placed. The old one may have filled, and whoever places another one then
  // holds both.
  it.each(['change order', 'move orders'] as const)('never says so of the cancel in front of a new order either: %s', async (does) => {
    const x = exchange();
    const tab = x.tab();
    const id = await rests(tab, BTC, '45000');
    x.faults.set(BTC, 'cut before');
    const draft = (
      does === 'change order'
        ? { do: does, orderId: id, price: '46000' }
        : { do: does, market: BTC, which: 'all', by: { in: 'price', amount: '100' } }
    ) as Draft;
    const { made, answer } = await press(tab, draft);
    expect(answer).toMatchObject({ result: 'unanswered', presses: [made.id] });
    x.fill(id, '1');
    const [told] = await heard(tab);
    expect(told).toMatchObject({ review: made.id });
    expect(told!.words).not.toContain('did reach the exchange');
    expect(told!.words).toContain(' no longer waits at the exchange. It was cancelled, or it filled first.');
    expect(told!.words).toMatch(/The new order wasn't placed\.|No new one was placed for it\./);
  });

  describe('that cancels more orders than the exchange takes at once', () => {
    /** Four orders, one signature each. `faults`: what happens to each of them on its way. */
    async function four(...faults: (Parameters<ReturnType<typeof exchange>['faults']['set']>[1] | null)[]) {
      const x = exchange();
      x.state.cancelsPerAction = 1;
      const tab = x.tab();
      const ids: string[] = [];
      for (const price of ['45000', '44000', '43000', '42000']) ids.push(await rests(tab, BTC, price));
      const before = x.state.submits;
      x.state.onTheWay = () => {
        const fault = faults[x.state.submits - before - 1];
        if (fault) x.faults.set(BTC, fault);
        else x.faults.delete(BTC);
      };
      const { made, answer } = await press(tab, { do: 'cancel', market: BTC, orders: ids });
      expect(answer).toMatchObject({ result: 'unanswered', presses: [made.id] });
      return { x, answer, told: (await heard(tab))[0]!, left: () => x.resting(BTC).map((one) => one.price) };
    }

    // Catches: "What you cancelled no longer waits", while the exchange turned one of them down and never heard of another.
    it('keeps what was refused, what went and what never left beside the one without an answer', async () => {
      const { answer, told, left } = await four('cancels', null, 'cut after');
      expect(left()).toEqual(['45000', '42000']);
      for (const words of [(answer as { words: string }).words, told.words]) {
        expect(words).toContain(
          "This didn't go through before it: The exchange didn't cancel that order, so it still rests: cancels are down.",
        );
        expect(words).toContain("The cancel of 1 other BTC order wasn't sent.");
        expect(words).toContain('This did go through before it: 1 BTC order is cancelled.');
      }
      expect(told.words).toMatch(/^1 BTC order no longer waits at the exchange\. It was cancelled, or it filled first\./);
      expect(told.words).not.toMatch(/What you cancelled|did reach/);
    });

    it('says of the first one that the others never left', async () => {
      const { told, left } = await four('cut after');
      expect(left()).toEqual(['44000', '43000', '42000']);
      expect(told.words).toBe(
        "1 BTC order no longer waits at the exchange. It was cancelled, or it filled first. The cancel of 3 other BTC orders wasn't sent.",
      );
    });
  });

  // Catches: "What was sent did reach the exchange" about two cancels in one signature, of which the exchange turned one down.
  it('says of several cancels in one signature when not all of them are gone', async () => {
    const x = exchange();
    const tab = x.tab();
    const ids = [await rests(tab, BTC, '45000'), await rests(tab, BTC, '44000')];
    x.state.keeps = ids[1]!;
    x.faults.set(BTC, 'cut after');
    const { answer } = await press(tab, { do: 'cancel', market: BTC, orders: ids });
    expect(answer.result).toBe('unanswered');
    expect(x.resting(BTC).map((one) => one.price)).toEqual(['44000']);
    const [told] = await heard(tab);
    expect(told!.words).toBe(
      'What you cancelled in BTC did reach the exchange, but not every order was gone when we looked. Check your open orders.',
    );
  });

  // Catches: "What you cancelled no longer waits" after a stop was moved. Nobody cancelled anything, and nothing is said of the new stop.
  it('says of a stop that was moved that the new one is there, when only taking off the old one had no answer', async () => {
    const x = exchange();
    const tab = x.tab();
    const { answer: opened } = await press(tab, { ...limit(BTC, '60000'), stop: '48000' } as Draft);
    expect(opened).toMatchObject({ result: 'accepted' });
    const before = x.state.submits;
    x.state.onTheWay = () => {
      if (x.state.submits !== before + 2) return;
      x.faults.set(BTC, 'cut after');
      x.state.reads = false;
    };
    const { made, answer } = await press(tab, { do: 'protect', market: BTC, stop: '49000', target: 'keep' });
    expect(answer).toMatchObject({ result: 'unanswered', presses: [made.id] });
    expect(x.resting(BTC).map((one) => one.trigger?.price)).toEqual(['49000']);
    x.state.reads = true;
    x.state.onTheWay = null;
    const stop = tab.start();
    await vi.advanceTimersByTimeAsync(180_000);
    stop();
    const now = tab.became.read();
    expect('value' in now && now.value.map((one) => one.words)).toEqual(['The stop loss in BTC at 49,000 did reach the exchange.']);
  });

  it('names the part of a press that has no answer, beside the one that is done', async () => {
    const x = exchange();
    const tab = x.tab();
    const ids = [await rests(tab, BTC, '45000'), await rests(tab, ETH, '2500')];
    x.faults.set(ETH, 'cut after');
    const { made, answer } = await press(tab, { do: 'cancel', orders: ids });
    if (answer.result !== 'accepted') throw new Error(answer.words);
    expect(answer.parts?.find((one) => one.market === ETH)).toMatchObject({ state: 'unanswered', press: `${made.id}.${ETH}` });
    expect(answer.parts?.find((one) => one.market === BTC)).not.toHaveProperty('press');
  });
});

it('itemizes routine orders only while the exact reviewed terms match', async () => {
  const tab = exchange().tab();
  const summary = async (draft: Draft) => {
    const made = await running(tab.review(draft));
    if ('refused' in made) throw new Error(made.words);
    expect(orderSummary({ ...made, words: made.words + ' Extra warning.' })).toBeNull();
    const result = orderSummary(made);
    if (!result) throw new Error(made.words);
    return result;
  };
  const ladder = await summary({
    do: 'ladder',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount: '0.03' },
    from: '49000',
    to: '49500',
    count: 3,
    stop: 'none',
    target: 'none',
  });
  expect(ladder.title).toBe('Buy 0.03 BTC · 3 limit orders');
  expect(ladder.notes.join(' ')).toContain('No stop loss');
  await press(tab, {
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount: '0.4' },
    kind: 'market',
    stop: '48000',
    target: 'none',
  });
  const close = await summary({ do: 'close', market: BTC, share: '1', kind: 'market' });
  expect(close.title).toBe('Close 0.4 BTC long · Market');
  expect(close.notes.join(' ')).toContain('stop loss');
  const move = await summary({ do: 'protect', market: BTC, stop: '49000', target: 'keep' });
  expect(move.rows).toContainEqual(['Mark trigger', '48,000 → 49,000']);
  const flip = await summary({ do: 'flip', market: BTC });
  expect(flip.title).toBe('Reverse 0.4 BTC · long → short');
  expect(flip.rows.map(([name]) => name)).toEqual(
    expect.arrayContaining(['Est. exit', 'Worst exit', 'Est. entry', 'Worst entry', 'Stop loss 52,000 · Est. loss']),
  );
  expect(flip.notes.join(' ')).toContain('may fail to open');
  await press(tab, { do: 'protect', market: BTC, stop: 'keep', target: '53000' });
  const aims = await summary({ do: 'flip', market: BTC });
  expect(aims.rows.map(([name]) => name)).toEqual(
    expect.arrayContaining(['Stop loss 52,000 · Est. loss', 'Loss at worst entry', 'Take profit 47,000 · Est. PnL', 'PnL at worst entry']),
  );
  expect(aims.notes.join(' ')).toContain('may fail to open');
});

// Catches: the worst-entry loss told as the estimate where a reversal brings a take profit (#22451), and a loss named by the price of the half that closes.
it('leads a reversal with the loss at the price that is shown, and names the worst entry beside the other', async () => {
  const tab = exchange().tab();
  await press(tab, {
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount: '0.4' },
    kind: 'market',
    stop: '48000',
    target: '53000',
  });
  const made = await running(tab.review({ do: 'flip', market: BTC }));
  if ('refused' in made) throw new Error(made.words);
  const { filled, ifStop, ifTarget, worstEntry } = made.preview;
  expect(Number(filled!.ifStop)).toBeGreaterThan(Number(ifStop));
  expect(reviewStop(made.draft, made.preview)).toMatchObject({ makes: filled!.ifStop, other: { price: worstEntry, makes: ifStop } });
  expect(targetOf(made.preview)).toMatchObject({ makes: filled!.ifTarget, limit: { price: worstEntry, makes: ifTarget } });
  const rows = new Map(orderSummary(made)!.rows);
  expect([rows.get('Stop loss 52,000 · Est. loss'), rows.get('Loss at worst entry')]).toEqual(
    [filled!.ifStop, ifStop].map((one) => `${cents(one!)} USDC`),
  );
  expect(rows.get('Worst entry')).toBe(shown(worstEntry!));
  // Also where it stays a sentence.
  expect(made.words).toContain('The new position may fail to open after the close.');
});

// Catches: an estimate averaged over several levels of the book told with all its eighteen digits (#23105).
it('shows both estimates of a reversal on the price step, also where the order takes several levels of the book', async () => {
  const tab = exchange().tab({
    depth: () => ({
      bids: [
        { price: '49999', size: '0.1' },
        { price: '49990', size: '0.13' },
        { price: '49981', size: '5' },
      ],
      asks: [{ price: '50001', size: '5' }],
    }),
  });
  await press(tab, {
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount: '0.37' },
    kind: 'market',
    stop: '48000',
    target: '53000',
  });
  const made = await running(tab.review({ do: 'flip', market: BTC }));
  if ('refused' in made) throw new Error(made.words);
  // The sums keep the exact average: (0.1 × 49,999 + 0.13 × 49,990 + 0.14 × 49,981) ÷ 0.37.
  expect(made.preview.price).toMatch(/^49989\.027027/);
  const rows = new Map(orderSummary(made)!.rows);
  expect([rows.get('Est. exit'), rows.get('Est. entry')]).toEqual(['49,999', '49,989']);
});
