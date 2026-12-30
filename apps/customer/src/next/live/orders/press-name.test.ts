import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { answersTo } from '../../base/answer-to';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';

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
