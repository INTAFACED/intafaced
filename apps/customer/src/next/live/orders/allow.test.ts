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
