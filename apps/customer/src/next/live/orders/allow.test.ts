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
