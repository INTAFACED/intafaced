// @vitest-environment happy-dom
/** Which market a person actually opens when the coin and its future share a name. TEST markets. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../live/cell.ts';
import type { Account, Known, Market, Plug, Quote } from '../plug.ts';
import type { Asset } from '../plug/markets.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { useMeant } from './desk/asked.ts';
import { Engine } from './desk/core.tsx';
import { Dock } from './phone/dock.tsx';

vi.mock('./phone/lens.tsx', () => ({ Lens: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(fields: Partial<T>) => fields as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: 1, value });
const market = (base: string, kind: Market['kind'] = 'perp') =>
  partial<Market>({
    id: base + (kind === 'perp' ? '-PERP' : '-USDC'),
    base,
    name: base,
    kind,
    open: true,
    group: 'crypto',
    quote: 'USDC',
    priceStep: () => '1',
  });
const btc = market('BTC'),
  spot = market('BTC', 'spot'),
  other = market('BTCX');

let box: HTMLDivElement, root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

// Catches: opening the default market for a link to another one (#17465, #17478). All the ids are legal, and a full price list hides the race.
test('the desk opens a plain symbol before quotes, but waits for names before declaring a link unknown', () => {
  const markets = cell<readonly Market[]>(),
    assets = cell<readonly Asset[]>(),
    plug = partial<Plug>({
      markets,
      daily: partial<NonNullable<Plug['daily']>>({ assets }),
      quotes: cell<Readonly<Record<string, Quote>>>(),
    });
  function Link({ name }: { name: string }) {
    const result = useMeant(name);
    return <output>{result ? [result.market, String(result.known)].join(' ') : ''}</output>;
  }
  const visit = (name: string) =>
    act(() =>
      root.render(
        <Engine.Provider value={plug}>
          <Link name={name} />
        </Engine.Provider>,
      ),
    );
  visit('btcx');
  expect(box.textContent).toBe('');
  act(() => markets.set(known([btc, { ...other, id: 'xyz:BTCX-PERP' }, other, spot])));
  expect(box.textContent).toBe('BTCX-PERP true');
  visit('btc-usdc');
  expect(box.textContent).toBe('BTC-USDC true');
  visit('Bitcoin');
  act(() => assets.set({ is: 'old', value: [], at: 0 }));
  expect(box.textContent).toBe('');
  act(() => assets.set(known([partial<Asset>({ id: 'BTC', name: 'Bitcoin', main: spot.id, markets: [spot.id, btc.id] })])));
  expect(box.textContent).toBe('BTC-PERP true');
  visit('absent');
  expect(box.textContent).toBe('BTC-PERP false');
});

function search() {
  const empty = cell(known([])),
    open = vi.fn(),
    plug = partial<Plug>({
      mode: 'test',
      markets: cell(known([btc, spot, other])),
      positions: empty,
      holdings: empty,
      dangers: empty,
      orders: empty,
      watchlist: { ...cell(known([btc.id, spot.id])), set: () => {} },
      who: cell(known({ as: 'person' as const, name: null, blocked: null })),
      quotes: cell(known({})),
      quote: () => cell<Quote>(),
      book: () => cell(known({ bids: [], asks: [] })),
      account: cell<Account>(),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({}) })}>
        <Dock plug={plug} open={open} under={false} covered={false} here={null} room="home" visit={() => {}} box={{ current: box }} />
      </HouseIs.Provider>,
    ),
  );
  const field = box.querySelector<HTMLInputElement>('[role=combobox]')!;
  act(() => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'bt');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { field, open };
}

// Catches: reversed arrows (#17738), or Enter landing on a hidden second BTC (#18098). Only the phone folds spot and futures into one choice.
test('Up chooses the next distinct coin above the field and Enter opens what the keyboard selected', () => {
  const { field, open } = search(),
    key = (value: string) =>
      act(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
      }),
    options = box.querySelectorAll('[role=option]'),
    selected = () => document.getElementById(field.getAttribute('aria-activedescendant')!);
  expect(selected()).toBe(options[0]);
  key('ArrowUp');
  expect(selected()).toBe(options[1]);
  expect(selected()?.getAttribute('aria-selected')).toBe('true');
  key('ArrowDown');
  expect(selected()).toBe(options[0]);
  key('ArrowUp');
  expect(open).not.toHaveBeenCalled();
  key('Enter');
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0]![0]).toEqual({ k: 'coin', id: 'BTCX' });
  expect(field.value).toBe('');
});

// Catches: dismissing search at pointerdown so the same tap reached a control behind it (#17364). A synthetic click skips the dangerous interval.
test('a tap outside search keeps its target until release and opens nothing', () => {
  const { field, open } = search(),
    veil = box.querySelector<HTMLElement>('.found-veil')!,
    down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });
  act(() => {
    veil.dispatchEvent(down);
  });
  expect(down.defaultPrevented).toBe(true);
  expect(field.value).toBe('bt');
  act(() => veil.click());
  expect(field.value).toBe('');
  expect(open).not.toHaveBeenCalled();
});
