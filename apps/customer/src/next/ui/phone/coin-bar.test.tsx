// @vitest-environment happy-dom
/** The buttons at the foot of a coin's page while its answers come in one after the other. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Holding, Market, Plug, Position, Preview, Quote, Who } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import type { Gap, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Own, TradeCard } from '../glass/stage-own.tsx';
import { PhoneCoin } from './coin.tsx';
import { Opens } from './opens.ts';

vi.mock('./candles.tsx', () => ({ PhoneCandles: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => ({ is: 'known', value, at: 1 }) as const;
const sol = partial<Asset>({
  id: 'SOL',
  symbol: 'SOL',
  name: 'Solana',
  group: 'crypto',
  main: 'SOL-PERP',
  future: 'SOL-PERP',
  own: 'SOL-USDC',
  markets: ['SOL-PERP', 'SOL-USDC'],
  about: null,
});
const position = partial<Position>({
  market: 'SOL-PERP',
  side: 'long',
  size: '2',
  entry: '60',
  mark: '60',
  value: '120',
  leverage: '2',
  liquidation: null,
  stop: null,
  target: null,
  guardsRead: 'known',
});
const person: Who = { as: 'person', name: 'TEST', blocked: null };
function page(size: string | null = '1', somebody = person) {
  const positions = cell<readonly Position[]>({ is: 'loading' }),
    holdings = cell<readonly Holding[]>({ is: 'loading' }),
    quote = still(known(partial<Quote>({ mark: '60', change24h: '0.01' }))),
    coin = still(known(sol)),
    gaps = cell<readonly Gap[]>(known([])),
    changes = cell<number>({ is: 'known', value: 0, at: 1 }),
    who = cell<Who>(known(somebody)),
    now = { size };
  const plug = partial<Plug>({
    who,
    markets: still(known([partial<Market>({ id: 'SOL-PERP', base: 'SOL', quote: 'USDC', kind: 'perp', priceStep: () => '0.01' })])),
    quotes: still(known({})),
    quote: () => quote,
    positions,
    holdings,
    money: partial<Money>({ gaps, activity: () => ({ read: () => ({ is: 'loading' }), watch: () => () => {}, older: async () => false }) }),
    account: still(known(partial<Account>({ equity: '1000', free: '1000' }))),
    orders: still(known([])),
    dangers: still(known([])),
    trades: still(known([])),
    preview: () => partial<Preview>({ size: now.size, problems: [] }),
    previewChanges: changes,
    daily: partial<MarketsPart>({ assets: still(known([sol])), asset: () => coin, board: still(known({ rows: {}, groups: [] })) }),
  });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    open = vi.fn();
  const draw = (what: 'phone' | 'row' | 'card') =>
    act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, open })}>
          <Opens.Provider value={open}>
            {what === 'phone' ? <PhoneCoin id="SOL" at={0} /> : what === 'row' ? <Own id="SOL" /> : <TradeCard market="SOL-PERP" a={sol} />}
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
  const words = (of: string) => [...box.querySelectorAll(of)].map((one) => one.getAttribute('aria-label') ?? one.textContent);
  const end = async () => {
    await act(async () => root.unmount());
    box.remove();
  };
  return { who, positions, holdings, gaps, changes, now, box, open, draw, words, end };
}
const BAR = '.c-bar > :not(.dots)';

// Catches: "Sell" coming to the bar once the holdings are read and taking the place of "Long", or a trade’s own buttons taking all three (#19870).
it('gives no button of the phone’s bar a place that another one had while the page was read', async () => {
  for (const [owns, then] of [
    [true, ['Buy', 'Sell', 'Long', 'Short']],
    [false, ['Buy', 'Long', 'Short']],
  ] as const) {
    const p = page();
    await p.draw('phone');
    expect(p.words(BAR)).toEqual(['reading…', 'reading…', 'reading…', 'reading…']);
    await act(async () => p.positions.set(known([])));
    expect(p.words(BAR)).toEqual(['Buy', 'reading…', 'reading…', 'reading…']);
    // What isn't in the bar yet is behind the dots, and stays where it is there.
    await act(async () => p.box.querySelector<HTMLButtonElement>('.dots')!.click());
    expect(p.words('.c-more button')).toEqual(['Long', 'Short', 'Alert']);
    await act(async () =>
      p.holdings.set(known(owns ? [partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3', value: '180' })] : [])),
    );
    expect(p.words(BAR)).toEqual(then);
    expect(p.words('.c-more button')).toEqual(['Long', 'Short', 'Alert']);
    await p.end();
  }

  const p = page();
  await p.draw('phone');
  await act(async () => p.positions.set(known([position])));
  expect(p.words(BAR)).toEqual(['Set stop loss', 'Close half', 'Close']);
  await act(async () => p.holdings.set(known([])));
  expect(p.words(BAR)).toEqual(['Set stop loss', 'Close half', 'Close']);
  await p.end();
});

// Catches: the same in the row over the laptop's column (#19870).
it('gives no button of the laptop’s row a place that another one had while the page was read', async () => {
  for (const [owns, then] of [
    [true, ['Buy', 'Sell', 'Long', 'Short']],
    [false, ['Buy', 'Long', 'Short']],
  ] as const) {
    const p = page();
    await p.draw('row');
    expect(p.words('.s-do > :not(.bell)')).toEqual(['Buy', 'reading…', 'reading…', 'reading…']);
    await act(async () =>
      p.holdings.set(known(owns ? [partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3', value: '180' })] : [])),
    );
    expect(p.words('.s-do > :not(.bell)')).toEqual(then);
    await p.end();
  }
});

// Catches: somebody whose holdings can't be read left without "Long" and "Short" in the bar.
it('shows what can be done once an answer failed', async () => {
  const p = page();
  await p.draw('phone');
  await act(async () => {
    p.positions.set({ is: 'unknown', why: 'TEST' });
    p.holdings.set({ is: 'unknown', why: 'TEST' });
  });
  expect(p.words(BAR)).toEqual(['Buy', 'Long', 'Short']);
  await p.end();
});

// Catches: "Sell" taking the place of "Long" when the holdings are read after a read that failed (#19941). A failed read says either nothing at all, or a list
// without trading's coins and a gap beside it.
it('gives no button the place of another one when the holdings are read after a read that failed', async () => {
  const gap = partial<Gap>({ id: 'trading', where: 'trading', words: 'TEST couldn’t be read', asset: null, amount: null, since: 1 });
  const mine = [partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3', value: '180' })];
  for (const listed of [true, false])
    for (const owns of [true, false]) {
      const fail = async (p: ReturnType<typeof page>) =>
        act(async () => {
          p.positions.set(known([]));
          p.gaps.set(listed ? known([gap]) : { is: 'unknown', why: 'TEST' });
          p.holdings.set(listed ? known([]) : { is: 'unknown', why: 'TEST' });
        });
      const read = async (p: ReturnType<typeof page>) =>
        act(async () => {
          p.gaps.set(known([]));
          p.holdings.set(known(owns ? mine : []));
        });

      const phone = page();
      await phone.draw('phone');
      await fail(phone);
      expect(phone.words(BAR)).toEqual(['Buy', 'Long', 'Short']);
      const dots = async () => act(async () => phone.box.querySelector<HTMLButtonElement>('.dots')!.click());
      await dots();
      expect(phone.words('.c-more button')).toEqual(['Alert']);
      // Asked again: neither the wait nor the answer moves anything.
      if (!listed) await act(async () => phone.holdings.set({ is: 'loading' }));
      expect(phone.words(BAR)).toEqual(['Buy', 'Long', 'Short']);
      await read(phone);
      expect(phone.words(BAR)).toEqual(['Buy', 'Long', 'Short']);
      expect(phone.words('.c-more button')).toEqual(['Alert']);
      // Opened again, the list has it: who owns the coin can sell it.
      await dots();
      await dots();
      expect(phone.words('.c-more button')).toEqual(owns ? ['Sell', 'Alert'] : ['Alert']);
      await phone.end();

      const row = page();
      await row.draw('row');
      await fail(row);
      expect(row.words('.s-do > :not(.bell)')).toEqual(['Buy', 'not read', 'Long', 'Short']);
      await read(row);
      expect(row.words('.s-do > :not(.bell)')).toEqual(['Buy', owns ? 'Sell' : 'none to sell', 'Long', 'Short']);
      await row.end();
    }
});

// Catches: "reading…" for good, and no "Long", for somebody whose own wallet isn't open in this tab: nothing of theirs is read before they open it,
// and the way to open it is behind these buttons (#19877).
it('shows what can be done while their wallet still has to be opened', async () => {
  const closed: Who = { ...person, blocked: 'TEST', next: { words: 'Open your wallet', wallet: true, start: async () => {} } };
  for (const [what, bar] of [
    ['phone', BAR],
    ['row', '.s-do > :not(.bell)'],
  ] as const) {
    const p = page('1', closed);
    await p.draw(what);
    expect(p.words(bar)).toEqual(['Buy', 'Long', 'Short']);
    // Once it is open their answers are on their way, and the places wait for them again.
    await act(async () => p.who.set(known(person)));
    expect(p.words(bar)).toContain('reading…');
    expect(p.words(bar)).not.toContain('Long');
    await p.end();
  }
});

// Catches: "Close half" coming in front of "Close" on the laptop only once its size was read (#19870).
it('keeps the place of "Close half" on the laptop’s trade card, and opens nothing until its size is read', async () => {
  const p = page(null);
  p.positions.set(known([position]));
  await p.draw('card');
  const half = () => p.box.querySelector<HTMLButtonElement>('.half-size')!;
  expect(p.words('.g-lead nav button')).toEqual(['Close half', 'Close']);
  await act(async () => half().click());
  expect(p.open).not.toHaveBeenCalled();
  p.now.size = '1';
  await act(async () => p.changes.set(known(1)));
  expect(p.words('.g-lead nav button')).toEqual(['Close half', 'Close']);
  await act(async () => half().click());
  expect(p.open).toHaveBeenCalledOnce();
  expect(p.open.mock.calls[0]!.at(-1)).toEqual({ k: 'sure', draft: { do: 'close', market: 'SOL-PERP', share: '0.5', kind: 'market' } });
  await p.end();
});

// Catches: "Margin" missing behind the dots for a trade on its own margin (#23161), and standing there for one that shares the account's.
it('offers "Margin" behind the dots for an isolated trade only', async () => {
  for (const [marginMode, offered] of [
    ['isolated', true],
    ['cross', false],
  ] as const) {
    const p = page();
    await p.draw('phone');
    await act(async () => p.positions.set(known([{ ...position, marginMode }])));
    await act(async () => p.box.querySelector<HTMLButtonElement>('.dots')!.click());
    expect(p.words('.c-more button').includes('Margin')).toBe(offered);
    if (offered) {
      const margin = [...p.box.querySelectorAll<HTMLButtonElement>('.c-more button')].find((one) => one.textContent === 'Margin')!;
      await act(async () => margin.click());
      expect(p.open.mock.calls[0]![0]).toEqual({ k: 'margin', id: 'SOL', market: 'SOL-PERP' });
    }
    await p.end();
  }
});
