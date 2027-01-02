// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Market, Plug } from '../../../plug';
import { Engine, Shell } from '../core';
import type { Stage } from './stage';
import { Levels } from './Traded';

const partial = <T,>(some: Partial<T>): T => some as T;

// Catches: an alert at New York's price for somebody who opened the menu on Asia, because the pointer crossed New York on its way to the button.
it('sets the alert at the price of the session the menu was opened on', async () => {
  const make = vi.fn(() => Promise.resolve({})),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    show = (of: string, low: number): Promise<void> =>
      act(async () =>
        root.render(
          <Engine.Provider value={partial<Plug>({ daily: { alerts: { look: () => ({ problem: null }), make } } as never })}>
            <Shell.Provider value={{} as never}>
              <Levels
                at={{ poc: low + 200, high: low + 400, low }}
                of={of}
                stage={partial<Stage>({ exact: String })}
                m={partial<Market>({ id: 'BTC-PERP', base: 'BTC', priceStep: () => '1' })}
                close={() => {}}
              />
            </Shell.Provider>
          </Engine.Provider>,
        ),
      );
  await show('Asia Sat 2 Jan', 46_580);
  await show('New York Fri 1 Jan', 48_880);
  const val = [...box.querySelectorAll('button')].find((b) => b.textContent!.includes('VAL'))!;
  expect([box.querySelector('h4')!.textContent, val.textContent]).toEqual(['Asia Sat 2 Jan', 'Alert at VAL46,580']);
  await act(async () => val.click());
  expect(make).toHaveBeenCalledWith({ market: 'BTC-PERP', price: '46580' });
  act(() => root.unmount());
});
