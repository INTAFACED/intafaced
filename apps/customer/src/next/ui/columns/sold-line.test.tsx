// @vitest-environment happy-dom
/** What a stop sold, on Home and on the phone. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Hold, Known, Live, Plug } from '../../plug.ts';
import type { Line as Sentence } from '../../plug/lines.ts';
import { GlassHome } from '../glass/home.tsx';
import { PhoneHome } from '../phone/home.tsx';
import { Line } from '../sheet/moment.ts';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => undefined };
};
const LOADING = { is: 'loading' } as const;
const nothing: Live<never> = { read: () => LOADING, watch: () => () => undefined };

const SOLD = partial<Sentence>({
  id: 'sold:0xstop',
  moment: 'sold',
  words: 'Your stop loss sold at $49,000. The price is now $48,840: 1.5 BTC is worth $240.00 less.',
  button: 'OK',
  press: { open: 'dismiss' },
  stake: '240',
  until: null,
  market: 'BTC-PERP',
  side: 'long',
});
const BOUGHT_BACK = partial<Sentence>({
  ...SOLD,
  id: 'sold:0xshort',
  words: 'Your stop loss bought back at $49,000. The price is now $49,160: 1.5 BTC costs $240.00 more.',
  side: 'short',
});
const HELD = partial<Sentence>({
  ...SOLD,
  id: 'held:1',
  moment: 'held',
  words: 'Your daily limit held back your BTC long of $1,999.80 at $60,000. The price is now $59,065: the same size costs $31.16 less.',
});

// Catches: "Last trade" over a stop loss although another trade was closed since, "stop loss" over a short's, "Needs you" over a sentence that
// asks for nothing, a sentence that can't be put away, and one that stands where an order without an answer should.
test.each<[string, JSX.Element]>([
  ['laptop', <GlassHome under={false} dock={null} />],
  ['phone', <PhoneHome under={false} />],
])('%s: what a stop sold is said under “Last stop loss”, goes with OK, and waits behind what needs somebody', async (_, page) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const line = cell<Sentence | null>({ is: 'known', value: SOLD, at: 0 }),
    holds = cell<readonly Hold[]>({ is: 'known', value: [], at: 0 }),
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
      holds,
      became: live([]),
      quote: () => nothing,
      lines: partial<NonNullable<Plug['lines']>>({
        on: true,
        now: line,
        ignore: () => undefined,
        dismiss: () => line.set({ is: 'known', value: null, at: 1 }),
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    said = (title = 'Last stop loss') => box.querySelector(`[aria-label="${title}"]`)?.textContent ?? null;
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
    expect(said()).toBe(`Last stop loss${SOLD.words}OK`);
    expect(box.textContent).not.toContain('Needs you');

    const lost = partial<Hold>({ market: 'ETH-PERP', since: Date.now() - 60_000, words: 'TEST' });
    await act(async () => holds.set({ is: 'known', value: [lost], at: 1 }));
    expect(box.textContent).toContain('ETH: no answer yet');
    expect(said()).toBeNull();
    await act(async () => holds.set({ is: 'known', value: [], at: 2 }));

    await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'OK')!.click());
    expect(box.textContent).not.toContain(SOLD.words);

    // A short was bought back, so nothing was sold.
    await act(async () => line.set({ is: 'known', value: BOUGHT_BACK, at: 2 }));
    expect(said()).toBe(`Last stop loss${BOUGHT_BACK.words}OK`);
    expect(said()).not.toContain(SOLD.words);
    expect(said('Last auto-sell')).toBeNull();

    await act(async () => line.set({ is: 'known', value: HELD, at: 3 }));
    expect(said('Your own limit')).toBe(`Your own limit${HELD.words}OK`);
    expect(said()).toBeNull();
    expect(box.textContent).not.toContain('Needs you');
  } finally {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});
