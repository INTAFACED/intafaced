// @vitest-environment happy-dom
/** Which market a person actually opens when the coin and its future share a name. TEST markets. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../live/cell.ts';
import type { Account, Known, Market, Order, Plug, Quote } from '../plug.ts';
import type { Asset } from '../plug/markets.ts';
import { useMarks } from './columns/coin.tsx';
import { soon } from './columns/home.tsx';
import { HouseIs, type House } from './columns/kit.tsx';
import { useMeant } from './desk/asked.ts';
import { Engine } from './desk/core.tsx';
import { Palette, useCommand } from './glass/palette.tsx';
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
    sizeStep: '0.00001',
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

function search(desktop = false, chart = false) {
  const empty = cell(known([])),
    orders = cell<readonly Order[]>(known([])),
    open = vi.fn(),
    plug = partial<Plug>({
      mode: 'test',
      markets: cell(known([btc, spot, other])),
      positions: empty,
      holdings: empty,
      holds: empty,
      dangers: empty,
      orders,
      watchlist: { ...cell(known([btc.id, spot.id])), set: () => {} },
      who: cell(known({ as: 'person' as const, name: null, blocked: null })),
      quotes: cell(known({})),
      quote: () => cell<Quote>(),
      book: () => cell(known({ bids: [], asks: [] })),
      account: cell<Account>(),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    });
  const asset = partial<Asset>({ id: btc.base, markets: [btc.id] });
  function Chart() {
    const marks = useMarks(asset);
    return <output>{marks.map((m) => m.word).join()}</output>;
  }
  function Desktop() {
    const cmd = useCommand({ plug, go: open, room: () => {}, here: () => null });
    return <Palette plug={plug} go={open} cmd={cmd} home reviewing={false} />;
  }
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({}) })}>
        {chart ? <Chart /> : null}
        {desktop ? (
          <Desktop />
        ) : (
          <Dock plug={plug} open={open} under={false} covered={false} here={null} room="home" visit={() => {}} box={{ current: box }} />
        )}
      </HouseIs.Provider>,
    ),
  );
  const field = box.querySelector<HTMLInputElement>('[role=combobox]')!;
  const type = (value: string) =>
      act(() => {
        field.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    key = (key: string, options?: KeyboardEventInit) =>
      act(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
      });
  if (!desktop) type('bt');
  return { field, open, type, key, orders, plug };
}

// Catches: reversed arrows (#17738), or Enter landing on a hidden second BTC (#18098). Only the phone folds spot and futures into one choice.
test('Up chooses the next distinct coin above the field and Enter opens what the keyboard selected', () => {
  const { field, open, key } = search(),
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

// Catches: choosing a character with the keyboard changes markets or closes search on the phone.
test('composing and repeated Enter leave the phone search in place until a distinct press', () => {
  const { field, open, key } = search(),
    first = field.getAttribute('aria-activedescendant');
  expect(first).toBeTruthy();
  for (const k of ['ArrowUp', 'Enter'])
    for (const legacy of [false, true]) {
      const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, isComposing: !legacy });
      if (legacy) Object.defineProperty(event, 'keyCode', { value: 229 });
      act(() => {
        field.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(field.getAttribute('aria-activedescendant')).toBe(first);
    }
  key('ArrowUp');
  key('Enter', { repeat: true });
  expect(open).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('bt');
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'coin', id: 'BTCX' });
});

// Catches: account search going to the balance instead (#17731). Only the mounted search picks between an answer and a page.
test('clearing a coin keeps the keyboard and the next exact account search goes to the account', () => {
  const { field, open, key, type } = search();
  key('ArrowUp');
  act(() => box.querySelector<HTMLButtonElement>('button[aria-label="Clear"]')!.click());
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('');
  expect(field.hasAttribute('aria-activedescendant')).toBe(false);
  type('Your account');
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'account' });
});

// Catches: dismissing the room behind a search or accepting a repeated Enter on a money action.
// The command engine alone cannot see which keyboard events reach the page.
test('Escape clears then dismisses search, and a held key cannot open Send', () => {
  const { field, open, key, type } = search(true);
  key('k', { ctrlKey: true });
  expect(document.activeElement).toBe(field);
  type('Markets');
  const room = vi.fn();
  box.addEventListener('keydown', room);
  key('Escape');
  expect(field.value).toBe('');
  expect(field.getAttribute('aria-expanded')).toBe('true');
  key('Escape');
  expect(document.activeElement).not.toBe(field);
  expect(field.getAttribute('aria-expanded')).toBe('false');
  expect(room).not.toHaveBeenCalled();
  key('k', { metaKey: true });
  key('ArrowDown');
  key('Enter', { repeat: true });
  expect(open).not.toHaveBeenCalled();
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'people' });
});

// Catches: an answer and a chart still offering the original order while Home shows only the unfilled part.
// The id and price stay fixed. Only the filled quantity changes under an open question.
test.each([false, true])('a partial fill immediately changes what is waiting on the chart and in search (desktop %s)', (desktop) => {
  const { type, orders, plug } = search(desktop, true),
    pending = partial<Order>({ id: 'one', market: btc.id, kind: 'limit', price: '50000', side: 'buy', size: '3', trigger: null }),
    fill = (filled: string) => act(() => orders.set(known([{ ...pending, filled }]))),
    check = (left: string) => {
      expect(box.querySelector('output')?.textContent).toBe(`Buy ${left}`);
      const words = `Buy ${left} BTC`;
      expect(soon(plug)[0]?.name).toBe(words);
      expect(box.querySelector('.a-told')?.textContent).toContain(words);
    };
  fill('0');
  type('what are my open orders?');
  check('3');
  fill('0.87655');
  check('2.12345');
  fill('2.5');
  check('0.5');
  const resized = { ...pending, filled: '2.5', size: '2.7' };
  act(() => orders.set(known([resized])));
  check('0.2');
  act(() => orders.set({ is: 'old', value: [resized], at: 0 }));
  expect(box.textContent).toContain('being checked');
  act(() => orders.set(known([])));
  expect(box.querySelector('output')?.textContent).toBe('');
  expect(box.textContent).toContain('No order waits');
});
