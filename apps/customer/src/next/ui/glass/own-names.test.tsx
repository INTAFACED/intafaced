// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Holding, Known, Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Have } from './home.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./small.tsx', async (whole) => ({ ...(await whole<object>()), Small: () => null }));
const partial = <T,>(value: Partial<T>): T => value as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });

// Catches: "E…" for Ethereum under "What you own" (#21275). Where a whole name has no room its symbol stands there, and the name comes back.
test('a coin under "What you own" is called by its whole name or its symbol, never by a part of either', async () => {
  let room = 200;
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.textContent!.length * 6;
    }),
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => room),
  ];
  const asks = new Set<() => void>();
  class Observer {
    seen = new Set<Element>();
    constructor(told: (all: { target: Element }[]) => void) {
      asks.add(() => told([...this.seen].map((target) => ({ target }))));
    }
    observe = (el: Element) => void this.seen.add(el);
    unobserve = (el: Element) => void this.seen.delete(el);
    disconnect = () => this.seen.clear();
  }
  vi.stubGlobal('ResizeObserver', Observer);
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    plug = partial<Plug>({
      markets: cell(known([])),
      quotes: cell(known({})),
      holdings: cell(known([partial<Holding>({ asset: 'ETC', name: 'Ethereum Classic', where: 'wallet', amount: '12', value: '300' })])),
    });
  const shown = (px: number): string => {
    room = px;
    act(() => asks.forEach((ask) => ask()));
    const all = [...host.querySelectorAll('.name > .fits > span')];
    return all.at(-1)?.textContent ?? 'a name that is cut where it ends';
  };
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Have asset="ETC" name="Ethereum Classic" />
        </HouseIs.Provider>,
      ),
    );
    expect(shown(200)).toBe('Ethereum Classic');
    expect(shown(43)).toBe('ETC');
    expect(host.querySelector('.name small')!.textContent).toBe('12');
    expect(shown(200)).toBe('Ethereum Classic');
  } finally {
    act(() => root.unmount());
    host.remove();
    spies.forEach((spy) => spy.mockRestore());
    vi.unstubAllGlobals();
  }
});
