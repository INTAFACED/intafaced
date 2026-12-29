// @vitest-environment happy-dom
/** One price of a stop, wherever it is written. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Known, Live, Market, Order, Plug, Position, Quote } from '../../plug.ts';
import { asked } from '../glass/asked.tsx';
import { GlassHome } from '../glass/home.tsx';
import { NextIs } from '../glass/stage-lists.tsx';
import { PhoneHome } from '../phone/home.tsx';
import { Line } from '../sheet/moment.ts';
import { HouseIs, type House } from './kit.tsx';
import { Next } from './lists.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => undefined };
};
const LOADING = { is: 'loading' } as const;
const nothing: Live<never> = { read: () => LOADING, watch: () => () => undefined };

const market = 'SOL-PERP',
  quote = partial<Quote>({ mark: '60' }),
  position = partial<Position>({
    market,
    side: 'long',
    size: '10',
    entry: '60',
    mark: '60',
    value: '600',
    leverage: '2',
    profit: '0',
    share: '0',
    margin: '300',
    marginMode: 'cross',
    liquidation: '31',
    room: '0.48',
    paid: null,
    openedAt: null,
    guardsRead: 'known',
    stop: { orderId: 's', trigger: '59.09', result: null, open: null },
    target: { orderId: 't', trigger: '61.5', result: null, open: null },
  }),
  // more digits than the market's step: every one of them stands
  order = partial<Order>({ id: 'o', market, side: 'buy', role: 'entry', size: '1', filled: '0', price: '58.00012', trigger: null }),
  plug = partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: null, blocked: null }) as never,
    account: nothing,
    positions: live([position]),
    holdings: live([]),
    orders: live([order]),
    trades: live([]) as never,
    fills: live([]),
    past: live([]) as never,
    previewChanges: nothing,
    events: live([]) as never,
    quotes: live({ [market]: quote }),
    worth: () => nothing,
    change: () => nothing,
    candles: () => nothing as never,
    dangers: live([]),
    markets: live([partial<Market>({ id: market, base: 'SOL', kind: 'perp', priceStep: () => '0.001' })]),
    watchlist: live([]) as never,
    leaving: nothing,
    told: live([]),
    holds: live([]),
    became: live([]),
    quote: () => live(quote),
  });

async function drawn<T>(page: JSX.Element, read: (box: HTMLElement) => T): Promise<T> {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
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
    return read(box);
  } finally {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
}

// Catches: one stop as 59.090 under "Open trades" and as 59.09 right beside it under "Comes next" (#19800). Both are text, so no type sees it.
test.each<[string, JSX.Element]>([
  ['laptop', <GlassHome under={false} dock={null} />],
  ['phone', <PhoneHome under={false} />],
])('%s: "Comes next" writes the stop and the target of a trade as "Open trades" does', async (_, home) => {
  const [open, next] = await drawn(home, (box) => [
    [...box.querySelectorAll('[aria-label="Open trades"] .track small')].map((x) => x.textContent),
    [...box.querySelectorAll('[aria-label="Comes next"] .soon .name small, [aria-label="Comes next"] .thin em')].map((x) => x.textContent),
  ]);
  expect(open).toEqual(['59.090', '61.500']);
  expect(next).toEqual([...open!, '58.00012']);
  // The search beside the card says the very same prices (#19821).
  expect(asked(plug, 'what comes next', false)?.lines.map((x) => /^at ([\d.,]*\d)/.exec(x.text ?? '')?.[1])).toEqual(next);
});
test.each<[string, JSX.Element]>([
  ['computer', <NextIs />],
  ['column', <Next />],
])('%s: the page "What comes next" writes them the same way', async (_, page) => {
  const text = await drawn(page, (box) => box.textContent);
  for (const price of ['59.090', '61.500', '58.00012']) expect(text).toContain(price);
});
