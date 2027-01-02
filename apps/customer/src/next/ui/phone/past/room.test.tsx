// @vitest-environment happy-dom
/** The replay in one hand. TEST figures. */
import '../../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Position, Preview, Quote, Step } from '../../../plug.ts';
import type { Asset } from '../../../plug/markets.ts';
import type { PastCandle } from '../../../plug/past.ts';
import { lasts } from '../../desk/chart/steps.ts';
import { backToNow, replayFrom } from '../../desk/past/now.ts';
import { placeOf } from '../place.ts';
import { PastRoom } from './room.tsx';

vi.mock('../study-way.ts', async (real) => ({
  ...(await real<typeof import('../study-way.ts')>()),
  Study: { useWay: () => ({ is: null, failed: false, again: () => {} }) },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const AT = Date.UTC(2026, 11, 1, 8);
/** Each hour closes at its own number: 100 at the candle they tapped, 101 an hour on. */
const page = (step: Step, before: number): readonly PastCandle[] =>
  Array.from({ length: 720 }, (_, i) => {
    const t = (Math.ceil(before / lasts(step)) - 720 + i) * lasts(step),
      c = String(100 + Math.round((t + lasts(step) - AT) / lasts('1h')));
    return { t, o: c, h: c, l: c, c, v: '1' };
  });

it('shows the candle they tapped and nothing of now, moves on by one, and lends the sheets that moment', async () => {
  // Catches: today's price over a past chart, a press that moves nothing, and an order sheet that still speaks of the real account.
  const btc = partial<Asset>({ symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] }),
    real = partial<Plug>({
      longAgo: { page: (_, step, before) => Promise.resolve(page(step, before)) },
      who: live({ as: 'person', name: 'TEST', blocked: null }),
      markets: live([
        partial<Market>({ id: 'BTC-PERP', base: 'BTC', priceStep: () => '1', sizeStep: '1', open: true, kind: 'perp', group: 'crypto' }),
      ]),
      quotes: live({}),
      quote: () => live(partial<Quote>({ mark: '98765' })),
      preview: () => partial<Preview>({ fee: null }),
      watchlist: { ...live([]), set() {} },
      positions: live([partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', profit: '98765' })]),
      daily: partial<NonNullable<Plug['daily']>>({ assets: live([btc]), asset: () => live(btc) }),
    }),
    lend = vi.fn<(past: Plug | null) => void>(),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    says = (): string => box.textContent ?? '';
  await act(async () => root.render(<PastRoom plug={real} lend={lend} back={backToNow} />));
  expect(says()).toBe('');
  await act(async () => replayFrom({ market: 'BTC-PERP', iv: '1h', at: AT }));
  expect(says()).toContain('BTC 100');
  expect(says()).toContain('Real BTC long open');
  expect(says()).not.toContain('98');
  await act(async () => box.querySelector<HTMLElement>('[aria-label="One candle on"]')!.click());
  expect(says()).toContain('BTC 101');
  const past = lend.mock.calls.at(-1)![0]!;
  expect([past.mode, past.replayAt]).toEqual(['practice', AT + lasts('1h')]);
  expect(past.positions.read()).toMatchObject({ is: 'known', value: [] });
  // The order page asks this before it draws.
  expect(placeOf(past, btc, 'BTC-PERP')).toBe('');
  await act(async () => root.unmount());
  expect(lend).toHaveBeenLastCalledWith(null);
});
