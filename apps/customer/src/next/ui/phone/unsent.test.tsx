// @vitest-environment happy-dom
/** What was begun in the phone's form is there again after its sheet was closed or the page was loaded again, as a form and nothing more. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Draft, Known, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Unsent, UnsentPart } from '../../plug/unsent.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { TradeForm } from './forms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  live = <T,>(value: T) => still(is(value)),
  none = live([] as never);
type Trade = Extract<Page, { k: 'trade' }>;
const LONG: Trade = { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' };
let orders: Readonly<Record<string, Unsent>>, root: Root, box: HTMLElement, asked: Draft[], unit: 'quote' | 'base' | 'loss';
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  orders = {};
  unit = 'quote';
  counts(false);
});
/** Whether amounts can count losses here at all. */
const counts = (losses: boolean) => localStorage.setItem('intafaced:switch:one-line', losses ? '1' : '0');
const keep: UnsentPart['keep'] = (place, one) => {
  const { [place]: _, ...rest } = orders;
  orders = one ? { ...rest, [place]: { ...one, at: Date.now() } } : rest;
};
/** One opening of the form, and what `work` finds there. */
async function opened(
  work: () => Promise<void> | void,
  {
    page = LONG,
    mark = '60000',
    open = [],
    whose,
  }: { page?: Trade; mark?: string; open?: Partial<Position>[]; whose?: UnsentPart['all'] } = {},
) {
  asked = [];
  const plug = partial<Plug>({
    mode: 'test',
    account: live(partial<Account>({ equity: '5000', free: '5000', marginUsed: '0' })),
    positions: live(open as Position[]),
    orders: none,
    holdings: none,
    fills: none,
    records: none,
    stopEntries: live(true),
    markets: live([
      partial<Market>({
        id: 'BTC-PERP',
        base: 'BTC',
        quote: 'USDC',
        kind: 'perp',
        open: true,
        maxLeverage: 40,
        sizeStep: '0.001',
        priceStep: () => '1',
        minValue: '10',
      }),
    ]),
    quote: () => live(partial<Quote>({ mark, bid: mark, ask: mark, high24h: mark, low24h: mark, change24h: '0' })),
    book: () => live({ bids: [], asks: [] }),
    candles: () => Object.assign(none, { older: async () => false }),
    kept: <T,>(name: string, first: T) => ({ ...live(name === 'phone:order-unit' ? (unit as T) : first), set: () => undefined }),
    preview: (draft) => (asked.push(draft), partial<Preview>({ problems: [], liquidation: { before: null, after: null } })),
    daily: partial<NonNullable<Plug['daily']>>({
      asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', markets: ['BTC-PERP'], future: 'BTC-PERP' })),
      assets: none,
    }),
    unsent: { all: whose ?? live({ of: 'TEST', orders }), keep },
  });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <TradeForm page={page} at={0} />
        </HouseIs.Provider>,
      ),
    );
    await work();
  } finally {
    await act(async () => root.unmount());
    box.remove();
  }
}
const field = (name: string) => box.querySelector<HTMLInputElement>(`input[aria-label^="${name}"]`);
const write = (name: string, value: string) =>
  act(async () => {
    const input = field(name)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = (words: string) => act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
const begun = async () => {
  await write('Worth', '777');
  await press('At a price');
  await write('Stop loss', '55000');
};

// Catches: "Worth 777" gone because a thumb closed the sheet, or a price from then that stands there as if somebody had typed it.
it('has what they typed again, and proposes its other prices anew', async () => {
  await opened(begun);
  await opened(
    () => {
      expect([field('Worth')!.value, field('Stop loss')!.value]).toEqual(['777', '55000']);
      expect(asked.at(-1)).toMatchObject({
        do: 'open',
        side: 'long',
        size: { in: 'quote', amount: '777' },
        kind: 'limit',
        price: '49000',
        stop: '55000',
      });
      expect(box.textContent).toContain('Unsent order from');
    },
    { mark: '50000' },
  );
});
// Catches: half of their free money that comes back as half of their account to lose, because amounts count losses by now.
it('counts a share and an amount as it did when they left, whatever amounts count by now', async () => {
  const size = () => asked.at(-1)!;
  for (const [begin, is] of [
    [() => press('50%'), { in: 'free', amount: '0.5' }],
    [() => write('Worth', '77'), { in: 'quote', amount: '77' }],
  ] as const) {
    orders = {};
    unit = 'quote';
    counts(false);
    await opened(begin);
    unit = 'loss';
    counts(true);
    await opened(() => expect(size()).toMatchObject({ size: is }));
  }
});
it('is the form they left for that side alone, and a page that says what the order is stays that order', async () => {
  await opened(begun);
  await opened(() => expect(field('Worth')!.value).toBe(''), { page: { ...LONG, side: 'short' } });
  await opened(() => expect([field('Worth')!.value, asked.at(-1)]).toMatchObject(['50', { kind: 'market' }]), {
    page: { ...LONG, amount: '50' },
  });
  // The other side is open by now: the same amount would close a part of it.
  await opened(() => expect(field('Worth')!.value).toBe(''), {
    open: [{ market: 'BTC-PERP', side: 'short', size: '1', mark: '60000', value: '60000' }],
  });
});
it('comes late where nobody knew whose account this is, unless they have begun another, and one press ends it', async () => {
  await opened(begun);
  const then = orders,
    late = () => cell<{ of: string; orders: typeof orders } | null>(is(null));
  let whose = late();
  await opened(
    async () => {
      expect(field('Worth')!.value).toBe('');
      await act(async () => whose.set(is({ of: 'TEST', orders: then })));
      expect(field('Worth')!.value).toBe('777');
      await press('Start again');
      expect([field('Worth')!.value, orders]).toEqual(['', {}]);
    },
    { whose },
  );
  whose = late();
  await opened(
    async () => {
      await write('Worth', '20');
      await act(async () => whose.set(is({ of: 'TEST', orders: then })));
      expect(field('Worth')!.value).toBe('20');
    },
    { whose },
  );
});

// Catches: "0.5" that counts coins sent or kept as half a dollar, or an amount in dollars read as coins because that is what they chose the last time.
it('keeps what an amount counts, coins or dollars, with its order and against an open trade', async () => {
  const toCoins = () => act(async () => box.querySelector<HTMLButtonElement>('.f-unit')!.click());
  await opened(async () => {
    await toCoins();
    await write('Size', '0.5');
    await press('At a price');
    await act(async () => box.querySelector<HTMLInputElement>('.f-tick input')!.click());
    expect(asked.at(-1)).toMatchObject({ size: { in: 'base', amount: '0.5' }, kind: 'limit', lasts: 'maker only' });
  });
  await opened(() => {
    expect(field('Size')!.value).toBe('0.5');
    expect(asked.at(-1)).toMatchObject({ size: { in: 'base', amount: '0.5' }, lasts: 'maker only' });
  });
  orders = {};
  await opened(begun);
  unit = 'base';
  counts(true);
  await opened(() => expect(asked.at(-1)).toMatchObject({ size: { in: 'quote', amount: '777' } }));
  orders = {};
  await opened(() => expect(asked.at(-1)).toMatchObject({ size: { in: 'quote', amount: '50' } }), { page: { ...LONG, amount: '50' } });
  await opened(
    async () => {
      await write('Size', '0.5');
      expect(asked.at(-1)).toMatchObject({ do: 'close', share: '0.25' });
    },
    { open: [{ market: 'BTC-PERP', side: 'short', size: '2', mark: '60000', value: '120000' }] },
  );
});
