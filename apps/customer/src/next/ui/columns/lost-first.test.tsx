// @vitest-environment happy-dom
/** News of an order whose fate somebody doesn't know, beside Home's one sentence. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Hold, Known, Live, Plug, Told } from '../../plug.ts';
import type { Line as Sentence } from '../../plug/lines.ts';
import { GlassHome } from '../glass/home.tsx';
import { PhoneHome } from '../phone/home.tsx';
import { HouseIs, type House } from './kit.tsx';
import { Line } from '../sheet/moment.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => undefined };
};
const nothing: Live<never> = { read: () => LOADING, watch: () => () => undefined };
const LOADING = { is: 'loading' } as const;

// Catches: "ETH: it didn’t go through" standing nowhere on Home until somebody pressed "Later" on a sentence about today's loss (seen on the beta).
test.each<[string, JSX.Element]>([
  ['laptop', <GlassHome under={false} dock={null} />],
  ['phone', <PhoneHome under={false} />],
])('%s: what became of an order stands before the one sentence, and stays there after "Later"', async (_, page) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const line = partial<Sentence>({
      id: 'day:loss',
      moment: 'day',
      words: 'You’ve lost $239.21 since 08:00 with no daily limit.',
      button: 'Set $325 limit',
      press: { open: 'day-limit', most: '325' },
      stake: '239.21',
      until: null,
    }),
    plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: null, blocked: null }) as never,
      account: nothing,
      positions: live([]),
      holdings: live([]),
      orders: live([]),
      trades: live([]) as never,
      fills: live([]),
      past: live([]) as never,
      previewChanges: nothing,
      events: live([]) as never,
      quotes: live({}) as never,
      worth: () => nothing,
      change: () => nothing,
      candles: () => nothing as never,
      daily: partial<NonNullable<Plug['daily']>>({
        todo: live([]) as never,
        asset: () => nothing,
        assets: live([]) as never,
        board: nothing as never,
        alerts: nothing as never,
      }),
      dangers: live([]),
      markets: live([]),
      watchlist: live([]) as never,
      leaving: nothing,
      told: live([]),
      holds: live([partial<Hold>({ market: 'ETH-PERP', since: Date.now() - 60_000, words: 'TEST' })]),
      became: live([partial<Told>({ market: 'BTC-PERP', at: Date.now() - 30_000, reached: false, words: 'TEST' })]),
      quote: () => nothing,
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(line), ignore: () => undefined, dismiss: () => undefined }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    says = () => box.textContent!;
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider
          value={partial<House>({
            plug,
            open: () => undefined,
            times: partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' }),
          })}
        >
          {page}
        </HouseIs.Provider>,
      ),
    );
    const lost = ['ETH: no answer yet', 'BTC: it didn’t go through'];
    for (const one of lost) expect(says()).toContain(one);
    expect(says().indexOf(lost[1]!)).toBeLessThan(says().indexOf(line.words));
    await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Later')!.click());
    expect(says()).not.toContain(line.words);
    for (const one of lost) expect(says().split(one)).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});
