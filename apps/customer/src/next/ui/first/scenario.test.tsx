// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Account, Live, Plug, Position } from '../../plug.ts';
import type { Copied } from '../../plug/copy.ts';
import { cash, HouseIs, type House } from '../columns/kit.tsx';
import type { Times } from '../columns/times.tsx';
import { Line } from '../sheet/moment.ts';
import { FirstHome } from './book.tsx';
import { PriceTotal, useScenario, usePriceCommand } from './scenario.tsx';
import type { First } from './entry.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const READ = Date.now() - 3600000;
const known = <T,>(value: T) => ({ is: 'known' as const, value, at: READ });
function cell<T>(start: ReturnType<typeof known<T>>): Live<T> {
  return { read: () => start, watch: () => () => undefined };
}
function HomePanel() {
  const s = useScenario();
  return (
    <div data-home="">
      {s ? (
        <>
          <PriceTotal />
          <span>{cash(s.result?.ends.get('BTC-PERP')?.profit, true)}</span>
        </>
      ) : (
        <span>Live $5,200</span>
      )}
    </div>
  );
}
const worth = (everything: string): Account => partial<Account>({ everything });
// A held price question used to change only the rows. The balance stayed live and the question survived a trip out of Home.
it.each([false, true])('keeps the projected total and trades together and clears the question on exit (copy %s)', (copied) => {
  const plug = partial<Plug>({
    quotes: cell(known({})),
    markets: cell(known([])),
    who: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    positions: cell(known([partial<Position>({ market: 'BTC-PERP', side: 'long', mark: '100', profit: '20', size: '10', value: '1000' })])),
    holdings: cell(known([])),
    orders: cell(known([])),
    account: cell(known(worth('5200'))),
    whatIf: () => ({
      change: '-100',
      equity: '5100',
      openProfit: '-80',
      free: null,
      positions: [{ market: 'BTC-PERP', price: '90', profit: '-80', ends: null }],
    }),
  });
  const line = new Line();
  const made = partial<Copied>({ address: null, at: READ, copied: READ, past: null });
  const first = partial<First>({
    active: copied,
    copied,
    waits: false,
    now: copied ? { at: 'copied', made, found: null, asks: null, refused: null } : { at: 'none' },
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  const home = () =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times: { line } as Times })}>
          <FirstHome first={first}>
            <HomePanel />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
  const ask = () => act(() => line.put({ is: 'if', move: -0.1, typed: true }, true));
  home();
  const panel = box.querySelector('[data-home]');
  expect(panel).not.toBeNull();
  ask();
  expect(box.querySelector('[data-home]')).toBe(panel);
  expect(box.querySelector('table')).toBeNull();
  expect(box.textContent).toContain('If every price falls 10%');
  expect(box.textContent).toContain('$5,100');
  expect(box.textContent).toContain('−$80');
  expect(box.textContent).not.toContain('Live');
  const back = Array.from(box.querySelectorAll('button')).find((b) => b.textContent === 'Back to now')!;
  act(() => back.click());
  expect(box.textContent).toBe('Live $5,200');
  ask();
  act(() => root.render(null));
  home();
  expect(box.textContent).toBe('Live $5,200');
  act(() => root.unmount());
});

it('ends a held question before review and closes an unpinned question with one press', () => {
  const line = new Line();
  const box = document.createElement('div'),
    root = createRoot(box);
  let closed = 0;
  function Command({ move, home }: { move: number | null; home: boolean }) {
    const stays = usePriceCommand(line, move === null ? null : { move }, home, () => {
      closed += 1;
    });
    return (
      <button
        type="button"
        onClick={() => {
          stays.current = true;
        }}
      >
        Keep it so
      </button>
    );
  }
  const render = (move: number | null, home = true) => act(() => root.render(<Command move={move} home={home} />));
  render(-0.1);
  expect(line.moment).toEqual({ is: 'if', move: -0.1, typed: true });
  act(() => line.now());
  expect(closed).toBe(1);
  render(null);
  render(0.05);
  act(() => box.querySelector('button')!.click());
  render(null);
  expect(line.moment).toEqual({ is: 'if', move: 0.05, typed: true });
  render(null, false);
  expect(line.moment.is).toBe('now');
  render(-0.1, false);
  expect(line.moment.is).toBe('now');
  act(() => root.unmount());
});
