// @vitest-environment happy-dom
/** Which fee is mine: "What trading costs you" has several rows called Futures, each with a rate of its own (#19908). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { still } from '../../base/still.ts';
import type { Live, Market, Plug } from '../../plug.ts';
import type { Fees, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { whoseRates } from './cost-rows.ts';
import { Costs } from './money-lately.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => still<T>({ is: 'known', value, at: 0 });
const market = (id: string, group: Market['group'], name: string | null = null): Market => ({ id, group, name, kind: 'perp' }) as Market;
const MARKETS = [
  market('BTC-PERP', 'crypto', 'Bitcoin'),
  market('ETH-PERP', 'crypto', 'Ethereum'),
  market('xyz:XYZ100-PERP', 'index'),
  market('xyz:TSLA-PERP', 'stock', 'Tesla'),
  market('xyz:SILVER-PERP', 'metal', 'Silver'),
  market('xyz:GOLD-PERP', 'metal', 'Gold'),
  market('xyz:MSTR-PERP', 'stock', 'Strategy'),
];
const at = (share: string) => ({ exchange: share, ours: '0' });
const futures = (markets: string[], now: string, waits: string) => ({ name: 'Futures', markets, now: at(now), waits: at(waits) });
const TRADING: Fees['trading'] = [
  futures(['xyz:XYZ100-PERP', 'xyz:TSLA-PERP', 'xyz:SILVER-PERP'], '0.00014', '0.00008'),
  futures(['BTC-PERP', 'ETH-PERP'], '0.0005', '0.0002'),
  futures(['xyz:GOLD-PERP', 'xyz:MSTR-PERP'], '0.00095', '0.00035'),
  { name: 'Buying a coin', markets: ['HYPE-USDC', 'SOL-USDC'], now: at('0.0007'), waits: at('0.0004') },
];

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});
function show(trading: Fees['trading']): HTMLElement {
  const fees = live<Fees>({ trading, volume: null, next: null, agreed: null });
  const plug = partial<Plug>({ markets: live(MARKETS), money: partial<Money>({ fees, ways: live([]) }) });
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() =>
    root!.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Costs />
      </HouseIs.Provider>,
    ),
  );
  return box;
}

// Catches: two rows "Futures" that only say how many markets they hold, so nobody can tell which rate gold or Tesla has.
it('tells for every market which of the rates called Futures is its own', () => {
  const box = show(TRADING);
  const rows = [...box.querySelectorAll<HTMLElement>('.co-line')].filter((x) => x.textContent!.startsWith('Futures'));
  expect(rows.map((x) => x.querySelector('small')!.textContent)).toEqual(['TSLA and 2 more', '2 coins', 'GOLD and 1 more']);
  act(() => rows.forEach((x) => x.click()));
  expect(rows.map((x) => [x.nextElementSibling!.textContent, x.children[1]!.textContent])).toEqual([
    ['SILVER, TSLA, XYZ100', '0.014%'],
    ['BTC, ETH', '0.050%'],
    ['GOLD, MSTR', '0.095%'],
  ]);
  act(() => rows[0]!.click());
  expect(rows[0]!.getAttribute('aria-expanded')).toBe('false');
  expect(box.textContent).not.toContain('SILVER');
});

it('leaves a name that stands alone as it is', () => {
  const box = show([TRADING[1]!, TRADING[3]!]);
  expect(box.querySelectorAll('.co-line button, button.co-line')).toHaveLength(0);
  expect(box.textContent).toContain('Futures2 markets');
});

// STX is a coin at the exchange itself and a company at XYZ, each at a rate of its own.
it('says the place of a name that has two rates, and claims no kind it can’t know', () => {
  const rows = [futures(['ZEC-PERP', 'STX-PERP'], '1', '1'), futures(['xyz:XYZ100-PERP', 'xyz:STX-PERP'], '2', '2')];
  expect(whoseRates(rows, new Map())).toEqual([
    { said: 'ZEC and 1 more', all: ['STX on Hyperliquid', 'ZEC'] },
    { said: 'XYZ100 and 1 more', all: ['STX on XYZ', 'XYZ100'] },
  ]);
});
