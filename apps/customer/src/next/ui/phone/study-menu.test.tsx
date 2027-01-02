// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Tools } from './coin.tsx';
import { choiceOf, type Choice } from './study-way.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;

// Catches: the indicators somebody chose gone on every coin, because they opened the list from a range and pressed one (found in review, 1 Jan 2027).
it('keeps the indicators they have when the list is opened from a range', async () => {
  let choice: Choice = choiceOf({
    step: null,
    span: '1W',
    last: '1h',
    studies: [
      { key: 'a', id: 'ema', p: [200] },
      { key: 'b', id: 'rsi', p: [14] },
    ],
    strips: 1,
  });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    draw = () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({}) })}>
          <Tools
            market="kPEPE-PERP"
            choice={choice}
            set={(next) => {
              choice = { ...choice, ...next };
              draw();
            }}
            grown={false}
            grow={null}
            draw={null}
            draws={false}
            tell={() => {}}
          />
        </HouseIs.Provider>,
      ),
    press = async (name: string) =>
      act(async () =>
        [...box.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name)!.click(),
      );
  await act(async () => draw());
  await press('Indicators');
  // The list stands beside the candles it speaks of.
  expect(choice.step).toBe('1h');
  await act(async () => vi.dynamicImportSettled());
  await press('VWAP');
  // The link to the same market and candles elsewhere passes nothing on.
  expect(box.querySelector('.st-menu a')!.outerHTML).toBe(
    '<a class="st-wide" href="https://www.tradingview.com/chart/?symbol=HYPERLIQUID%3AKPEPEUSDC.P&amp;interval=60" target="_blank" rel="noopener noreferrer">Open in TradingView</a>',
  );
  expect(choice.studies.map((u) => `${u.id} ${u.p.join()}`)).toEqual(['ema 200', 'rsi 14', 'vwap 1']);
  await press('RSI 14');
  expect(choice.studies.map((u) => u.id)).toEqual(['ema', 'vwap']);
  expect(choice.strips).toBe(0);
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  expect(box.querySelector('.st-menu')).toBeNull();
  await act(async () => root.unmount());
});
