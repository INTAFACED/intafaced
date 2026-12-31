// @vitest-environment happy-dom
/** What shows a read account comes with the first one, and the page around it goes on meanwhile. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Plug } from '../../plug.ts';
import type { Copied } from '../../plug/copy.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { First } from './entry.ts';
import { FirstHome, Reading, useReading } from './reading.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const loaded = vi.hoisted(() => ({ book: 0, risk: 0, phone: 0, glass: 0 }));
vi.mock('./book.tsx', async (real) => (loaded.book++, await real()));
vi.mock('./risk.tsx', async (real) => (loaded.risk++, await real()));
vi.mock('../phone/candles.tsx', async (real) => (loaded.phone++, await real()));
vi.mock('../glass/candles.tsx', async (real) => (loaded.glass++, await real()));

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: Date.now() });
const plug = partial<Plug>({
  quotes: live({}),
  markets: live([]),
  who: live({ as: 'person', name: null, blocked: null }),
  positions: live([]),
  holdings: live([]),
  orders: live([]),
  account: live(partial<Account>({ everything: '5200' })),
  worth: () => live([]) as never,
});
function Home() {
  const reading = useReading();
  return reading ? <reading.parts.ReadLine /> : <p>Ordinary Home</p>;
}

// Catches: every visit to Home, on either device, loading the copy-account pages and the charts of both devices (#19951).
it('loads nothing of a read account for somebody who has none, and shows the whole of it once there is one', async () => {
  await import('../glass/home.tsx');
  await import('../phone/home.tsx');
  expect(loaded).toEqual({ book: 0, risk: 0, phone: 0, glass: 0 });

  const box = document.createElement('div'),
    root = createRoot(box);
  const draw = (first: Partial<First>) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <FirstHome first={partial<First>({ waits: false, ...first })}>
            <Home />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
  draw({ active: false, copied: false, now: { at: 'none' } });
  expect(box.textContent).toBe('Ordinary Home');
  expect(loaded).toEqual({ book: 0, risk: 0, phone: 0, glass: 0 });

  const made = partial<Copied>({ address: null, at: 1, copied: 1, past: null });
  draw({ active: true, copied: true, now: { at: 'copied', made, found: null, asks: null, refused: null } });
  // Never their Home without the account it is about.
  expect(box.textContent).toBe('Opening…');
  await act(() => Reading.prefetch());
  expect(box.querySelector('.hero-sum')?.textContent).toContain('$5,200.00');
  expect(loaded.book).toBe(1);
  act(() => root.unmount());
});

// Catches: somebody kept out of their own Home because the files for their copy didn't come.
it('says that the files didn’t come, and leads back to Home', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.doMock('./book.tsx', () => Promise.reject(new Error('TEST: no file')));
  const { FirstHome: Fresh } = await import('./reading.tsx'),
    { HouseIs: Its } = await import('../columns/kit.tsx');
  vi.stubGlobal('reportError', vi.fn());
  const box = document.createElement('div'),
    root = createRoot(box),
    left = vi.fn(),
    made = partial<Copied>({ address: null, at: 1, copied: 1, past: null });
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.doUnmock('./book.tsx');
  });
  const first = partial<First>({
    active: true,
    copied: true,
    waits: false,
    leave: left,
    now: { at: 'copied', made, found: null, asks: null, refused: null },
  });
  await act(async () =>
    root.render(
      <Its.Provider value={partial<House>({ plug })}>
        <Fresh first={first}>
          <p>Home</p>
        </Fresh>
      </Its.Provider>,
    ),
  );
  for (let i = 0; i < 20 && !box.querySelector('[role=alert]'); i++) await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
  expect(box.querySelector('[role=alert]')?.textContent).toContain('This page didn’t come');
  const buttons = [...box.querySelectorAll('button')];
  expect(buttons.map((b) => b.textContent)).toEqual(['Open it again', 'Home']);
  act(() => buttons[1]!.click());
  expect(left).toHaveBeenCalledOnce();
});
