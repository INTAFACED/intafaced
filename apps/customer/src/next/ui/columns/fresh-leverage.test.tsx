// @vitest-environment happy-dom
/** A trade that is only typed so far, among the open ones on Home: which leverage its row names. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Dec, Draft, Known, Live, Market, Plug, Position, Preview, Setting } from '../../plug.ts';
import { GlassHome } from '../glass/home.tsx';
import { wouldOf } from '../glass/would.ts';
import { Would } from '../glass/would-here.ts';
import { WouldIs } from '../glass/would-is.ts';
import { PhoneHome } from '../phone/home.tsx';
import { Line } from '../sheet/moment.ts';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const LOADING = { is: 'loading' } as const;
function cell<T>(first: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = first;
  const ears = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => {
      ears.add(tell);
      return () => void ears.delete(tell);
    },
    set(next) {
      now = next;
      for (const tell of ears) tell();
    },
  };
}
const live = <T,>(value: T): Live<T> => cell<T>({ is: 'known', value, at: 0 });
const nothing: Live<never> = { read: () => LOADING, watch: () => () => undefined };

const BTC: Position = {
  market: 'BTC-PERP',
  side: 'long',
  size: '0.001',
  value: '60',
  entry: '60000',
  mark: '60000',
  leverage: '3',
  margin: '20',
  marginMode: 'cross',
  profit: '0',
  stop: null,
  target: null,
  liquidation: null,
  room: null,
  share: '0',
  guards: [],
  guardsRead: 'known',
  paid: null,
  openedAt: null,
};
const PREVIEW = partial<Preview>({
  problems: [],
  before: { equity: '1000' } as Preview['before'],
  after: { equity: '1000' } as Preview['after'],
  price: '3000',
  size: '0.01664',
  value: '49.92',
});

// The top glides to what is typed for 420 ms. The test's own clock goes there at once, instead of drawing thousands of frames until then.
beforeEach(() => void vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function row(page: JSX.Element, setting: Live<Setting>, leverage?: Dec) {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: null, blocked: null }) as never,
      account: nothing,
      positions: live([BTC]),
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
      markets: live([
        partial<Market>({ id: 'ETH-PERP', kind: 'perp', base: 'ETH', priceStep: () => '0.1' }),
        partial<Market>({ id: 'BTC-PERP', kind: 'perp', base: 'BTC', priceStep: () => '0.1' }),
      ]),
      watchlist: live([]) as never,
      leaving: nothing,
      told: live([]),
      holds: live([]),
      quote: () => nothing,
      setting: (market) => (market === 'ETH-PERP' ? setting : nothing),
    }),
    draft: Draft = {
      do: 'open',
      market: 'ETH-PERP',
      side: 'short',
      size: { in: 'quote', amount: '50' },
      kind: 'market',
      stop: '3150',
      target: 'none',
      ...(leverage ? { leverage } : {}),
    },
    would = new Would(),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  would.say(wouldOf(plug, { k: 'sure', draft }, PREVIEW));
  await act(async () =>
    root.render(
      <HouseIs.Provider
        value={partial<House>({
          plug,
          open: () => undefined,
          times: partial<NonNullable<House['times']>>({ line: new Line(), word: () => '' }),
        })}
      >
        <WouldIs.Provider value={would}>{page}</WouldIs.Provider>
      </HouseIs.Provider>,
    ),
  );
  await act(async () => void vi.advanceTimersByTime(1_000));
  return {
    says: () => box.querySelector('.trade.would')?.textContent ?? 'no row',
    done: async () => {
      await act(async () => root.unmount());
      box.remove();
    },
  };
}
const at = (leverage: Dec): Known<Setting> => ({ is: 'known', value: { leverage, marginMode: 'cross' }, at: 1 });

// Catches: a typed trade without a leverage standing on Home as "ETH 1×", while its review counted with the 20× its market is set to (#19329).
test.each<[string, JSX.Element]>([
  ['laptop', <GlassHome under={false} dock={null} />],
  ['phone', <PhoneHome under={false} />],
])('%s: a typed trade names the leverage it would open with, and none while that is not read', async (_, page) => {
  const setting = cell<Setting>(LOADING),
    one = await row(page, setting);
  try {
    expect(one.says()).toContain('ETH');
    expect(one.says()).toContain('Short');
    expect(one.says()).not.toContain('×');
    await act(async () => setting.set(at('20')));
    expect(one.says()).toContain('20×');
    await act(async () => setting.set({ is: 'unknown', why: 'TEST' }));
    expect(one.says()).not.toContain('×');
  } finally {
    await one.done();
  }
  const own = await row(page, cell(at('20')), '5');
  try {
    expect(own.says()).toContain('5×');
    expect(own.says()).not.toContain('20×');
  } finally {
    await own.done();
  }
});
