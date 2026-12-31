import { afterEach, expect, it, vi } from 'vitest';
import type { Refused } from '../../plug.ts';
import { askReview, triesAgain } from './ask-review.ts';

afterEach(() => vi.useRealTimers());

// Catches: a trade that can't be sent for as long as the exchange takes more than 4 seconds to answer. After one refusal the review asked again every 4 seconds
// and threw away the answer that was still on its way, so "the price isn't known right now" stood there for good (seen on the beta).
it('waits for a slow answer after a refusal, so that the review comes back', async () => {
  vi.useFakeTimers();
  const asked: ((x: Refused | { id: string }) => void)[] = [];
  let shown = 'nothing yet',
    stop = (): void => undefined;
  const ask = (): void => {
    stop();
    stop = askReview<{ id: string }>(() => new Promise((done) => asked.push(done)), 60, {
      got: (r) => void (shown = r.id),
      not: (words) => void (shown = words),
      again: ask,
    });
  };
  ask();
  await vi.advanceTimersByTimeAsync(9000);
  asked[0]!({ refused: 'next.no_price', words: 'No price' });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown).toBe('No price');
  await vi.advanceTimersByTimeAsync(20_000);
  expect(asked).toHaveLength(2);
  asked[1]!({ id: 'review' });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown).toBe('review');

  // A changed draft cancels the old read. Neither its late approval nor a late refusal may replace or retry the new one.
  for (let i = 0; i < 3; i++) {
    ask();
    await vi.advanceTimersByTimeAsync(100);
  }
  asked[4]!({ id: 'new size' });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown).toBe('new size');
  asked[2]!({ id: 'old size' });
  asked[3]!({ refused: 'next.no_price', words: 'No price' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(shown).toBe('new size');
  expect(asked).toHaveLength(5);
  stop();
});

// Catches: whoever agreed to what was missing waits up to four seconds more in front of the same refusal, or is asked again while the wallet still waits.
it('asks again at once when what was missing was given, and not while the wallet waits', async () => {
  vi.useFakeTimers();
  let allowed = false,
    signed: () => void = () => undefined,
    asked = 0,
    shown = '',
    step: Refused['next'],
    stop = (): void => undefined;
  const start = () => new Promise<void>((done) => (signed = () => ((allowed = true), done())));
  const ask = (): void => {
    stop();
    stop = askReview<{ id: string }>(
      async () => (
        asked++,
        allowed ? { id: 'review' } : { refused: 'next.fee', words: 'Our fee is 0.05%', next: { words: 'Agree', waits: 'Agreeing…', start } }
      ),
      60,
      {
        got: (r) => void (shown = r.id),
        not: (words, next) => void ((shown = words), (step = next)),
        again: ask,
      },
    );
  };
  ask();
  await vi.advanceTimersByTimeAsync(100);
  expect(step?.words).toBe('Agree');
  void step!.start();
  await vi.advanceTimersByTimeAsync(20_000);
  expect([asked, shown, step?.words]).toEqual([1, 'Our fee is 0.05%', 'Agreeing…']);
  signed();
  await vi.advanceTimersByTimeAsync(100);
  expect([asked, shown]).toEqual([2, 'review']);
  stop();
});

// Catches: a service error that stands there for four seconds with nothing to press, though the next question is answered at once.
it('asks again soon where nobody said no, says so, and does it at once on a press', async () => {
  vi.useFakeTimers();
  let away = true,
    asked = 0,
    shown = '',
    step: Refused['next'],
    stop = (): void => undefined;
  const ask = (): void => {
    stop();
    stop = askReview<{ id: string }>(
      async () => (
        asked++,
        away ? { refused: 'next.unreachable', words: 'No answer. Try again in a moment.', again: true } : { id: 'review' }
      ),
      60,
      { got: (r) => void (shown = r.id), not: (words, next) => void ((shown = words), (step = next)), again: ask },
    );
  };
  ask();
  await vi.advanceTimersByTimeAsync(100);
  expect(shown).toBe('No answer. Nothing is sent yet. Trying again…');
  await vi.advanceTimersByTimeAsync(1_300);
  expect(asked).toBe(2);
  away = false;
  void step!.start();
  await vi.advanceTimersByTimeAsync(100);
  expect([shown, asked]).toEqual(['review', 3]);
});

// Catches: the sentence that an earlier order did arrive gone after four seconds, with the next review standing in its place though nobody had asked for it.
it('lets the news of an earlier order stand until the person asks for another review', async () => {
  vi.useFakeTimers();
  const words = 'TEST Your order did reach the exchange.';
  let asked = 0,
    shown = '',
    step: Refused['next'],
    stop = (): void => undefined;
  const ask = (): void => {
    stop();
    stop = askReview<{ id: string }>(async () => (++asked === 1 ? { refused: 'next.arrived', words } : { id: 'review' }), 0, {
      got: (r) => void (shown = r.id),
      not: (says, next) => void ((shown = says), (step = next)),
      again: ask,
    });
  };
  ask();
  await vi.advanceTimersByTimeAsync(60_000);
  expect([asked, shown, step?.words]).toEqual([1, words, 'Review again']);
  void step!.start();
  await vi.advanceTimersByTimeAsync(100);
  expect([asked, shown]).toEqual([2, 'review']);
  stop();
});

// Catches: "This only checked the order, so Nothing is sent yet.", and an order said to be unsent twice in one line.
it('says once that nothing went out, in a sentence of its own', async () => {
  expect(triesAgain('No answer came back. This only checked the order, so nothing was sent. Try again in a moment.')).toBe(
    'No answer came back. This only checked the order. Nothing is sent yet. Trying again…',
  );
  expect(triesAgain('No answer. Nothing was sent. Try again.')).toBe('No answer. Nothing is sent yet. Trying again…');
});
