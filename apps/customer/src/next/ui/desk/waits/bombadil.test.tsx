// @vitest-environment happy-dom
/** What Bombadil reads in the list of open orders (`tooling/bombadil/rules.ts`), held against the rows the desk really draws. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Market, Plug } from '../../../plug.ts';
import type { Wait } from '../../../plug/waits.ts';
import { Engine, Shell } from '../core.tsx';
import { WaitRow, waitsHere } from './index.tsx';

interface Seen {
  orders: readonly { ref: string | null }[] | null;
  wrongFor: { orders: number; stops: number };
}
/** What the rules read off a page, without Bombadil itself: it is a program of its own, and its file is plain JavaScript that asks it for two things. */
function reader(): (state: object) => Seen {
  const rules = readFileSync(path.join(import.meta.dirname, '../../../../../../../tooling/bombadil/rules.ts'), 'utf8')
    .replace(/^(?:import|export \{).*$/gm, '')
    .replace(/^export const/gm, 'const');
  let read: ((state: object) => Seen) | null = null;
  new Function('extract', 'always', rules)(
    (look: typeof read) => (read = look),
    () => null,
  );
  return read!;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;

// Catches: an order that waits here for a price told as one the exchange should hold (#23476), and one of the exchange's that lost its name let pass.
it('an order that waits here is none of the exchange’s, and one of the exchange’s without its name is wrong', async () => {
  const read = reader(),
    plug = partial<Plug>({ markets: still<readonly Market[]>({ is: 'known', value: [], at: 0 }) }),
    shell = partial<Parameters<typeof Shell.Provider>[0]['value']>({ market: 'BTC-PERP' }),
    wait = partial<Wait>({
      id: 'w',
      market: 'BTC-PERP',
      when: { is: 'touch', way: 'down', price: '44000' },
      draft: null,
      does: null,
      words: 'BTC falls to 44,000',
      act: 'tell me',
      state: 'waiting',
      mode: 'ask',
      at: 0,
      closes: null,
    });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  /** The list with the order that waits here above `refs`, seen for three seconds beside an exchange that holds `held`. */
  const seen = (refs: readonly (string | undefined)[], held: readonly string[]): Seen => {
    act(() =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={shell}>
            <table className="openOrders">
              <tbody>
                <WaitRow wait={wait} />
                {refs.map((ref, i) => (
                  <tr key={i} data-order-ref={ref}>
                    <td>BTC</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    sessionStorage.clear();
    const from = Date.now(),
      clock = vi.spyOn(Date, 'now');
    const look = (at: number): Seen => {
      clock.mockReturnValue(from + at);
      const truth = { who: 'me', at: from + at, calmFor: 60_000, positions: [], orders: held.map((ref) => ({ ref })), wrong: [] };
      Object.assign(window, { __truth: truth });
      return read({ document, window });
    };
    look(0);
    const last = look(3000);
    clock.mockRestore();
    return last;
  };
  const judged = (): void => {
    expect(seen(['1'], ['1'])).toMatchObject({ orders: [{ ref: '1' }], wrongFor: { orders: 0 } });
    expect(seen([], []).wrongFor.orders).toBe(0);
    // what the exchange holds isn't listed, or stands there without its name
    expect(seen([], ['1'])).toMatchObject({ orders: [], wrongFor: { orders: 3000 } });
    expect(seen([undefined], ['1']).wrongFor.orders).toBe(3000);
  };
  // first in words alone, then as its files draw it
  judged();
  expect(box.querySelector('[data-state]')).toBeNull();
  await act(() => waitsHere());
  judged();
  expect(box.querySelector('[data-state=waiting]')).not.toBeNull();
  act(() => root.unmount());
});

// Catches: an order that enters on a breakout taken for the stop of the trade beside it, and a stop that the desk doesn't show let pass.
it('an order that enters on a breakout is no stop of the trade', () => {
  const read = reader();
  document.body.innerHTML = `<table class="openPositions"><tbody><tr><td><button class="marketLink"><b>SOL</b> Short</button></td><td>4</td>${'<td></td>'.repeat(6)}<td>No stop loss / None</td></tr></tbody></table>`;
  const wrongFor = (reduceOnly: boolean): number => {
    sessionStorage.clear();
    const from = Date.now(),
      clock = vi.spyOn(Date, 'now');
    const look = (at: number): Seen => {
      clock.mockReturnValue(from + at);
      const positions = [{ market: 'SOL-PERP', side: 'short', size: '4', entry: '149', mark: '149', pnl: '0' }],
        orders = [
          { ref: '1', market: 'SOL-PERP', side: 'buy', left: '26.4', price: '150.74', role: 'stop_loss', reduceOnly, waits: false },
        ];
      Object.assign(window, { __truth: { who: 'me', at: from + at, calmFor: 60_000, positions, orders, wrong: [] } });
      return read({ document, window });
    };
    look(0);
    const last = look(3000);
    clock.mockRestore();
    return last.wrongFor.stops;
  };
  expect(wrongFor(false)).toBe(0);
  expect(wrongFor(true)).toBe(3000);
});
