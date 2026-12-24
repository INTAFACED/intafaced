import { expect, it, vi } from 'vitest';
import type { Draft } from '../../plug';
import { exchange } from './exchange.testkit';

// Catches: a review that names what has to be allowed first and keeps the step to itself. TEST figures.
it('brings the step that is missing with its no, and reviews the same order once it is allowed', async () => {
  const x = exchange();
  x.state.stopsAllowed = false;
  const start = vi.fn(async () => void (x.state.stopsAllowed = true));
  const tab = x.tab({ offer: (what) => ({ words: what, start }) });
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
  expect(no).toMatchObject({ refused: 'next.stops_not_allowed', next: { words: 'stops' } });
  if ('refused' in no) await no.next?.start();
  expect(await tab.review(draft)).toMatchObject({ draft });
});

// Catches: a new phone that is told "Allow trading first" only after the order was held to send, with nothing to press, for an open and a close.
it('asks for trading in the review, before anything can be sent, keeps the figures of what is only tried out, and then reviews the same order', async () => {
  const x = exchange();
  let first = true;
  const start = vi.fn(async () => void (first = false));
  const tab = x.tab({ offer: (what) => ({ words: what, start }), tradingFirst: () => first });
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
    expect(await tab.review(draft)).toMatchObject({ refused: 'trade.venue_session_needed', next: { words: 'trading' } });
    expect(tab.preview(draft).problems.some((one) => one.next || one.field === 'account')).toBe(false);
  }
  expect(tab.preview(open)).toMatchObject({ problems: [], size: '0.4' });
  expect(x.state.submits).toBe(0);
  const no = await tab.review(open);
  if ('refused' in no) await no.next?.start();
  expect(await tab.review(open)).toMatchObject({ draft: open });
});

// Catches: a form that asks the wallet again for what it just gave, because its own last look at the account is older than that.
it.each([
  ['fee', 'feeAgreed', '0', '1'],
  ['stops', 'stopsAllowed', false, true],
] as const)('doesn’t ask for the %s again once the exchange showed that it was given', async (what, kept, before, after) => {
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
});
