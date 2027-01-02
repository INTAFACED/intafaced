// @vitest-environment happy-dom
/** A watched scan where its message leads, and in the list of alerts. TEST figures. */
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import type { WatchedScan } from '../../plug/scans.ts';
import { HouseIs, type House } from './kit.tsx';
import { ScanHere } from './scan-here.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const scan = (more: Partial<WatchedScan> = {}): WatchedScan => ({
  id: 'w',
  scanId: 'a1',
  name: 'Oversold',
  ask: { span: 1, which: 'all', floor: 0, when: [{ of: 'rsi', way: 'below', than: 30 }] },
  says: 'RSI 14 (1h) below 30',
  paused: false,
  why: null,
  rang: { at: Date.now() - 60_000, markets: ['SOL-PERP', 'AVAX-PERP'] },
  ...more,
});
function shown(all: readonly WatchedScan[], page: ReactNode, pause = vi.fn(async (id: string) => ({ id }))) {
  const plug = partial<Plug>({
    scanAlerts: { ...still({ is: 'known', value: all, at: 0 }), start: vi.fn(), pause, remove: vi.fn() } as NonNullable<Plug['scanAlerts']>,
  });
  const box = document.createElement('div');
  act(() => createRoot(box).render(<HouseIs.Provider value={partial<House>({ plug })}>{page}</HouseIs.Provider>));
  return { box, pause };
}

// Catches: a message that leads to a coin which says nothing of why, and one nobody can silence from a phone.
it('says on the coin why it was told, and pauses the scan there', async () => {
  const { box, pause } = shown([scan()], <ScanHere markets={['AVAX-PERP']} />);
  expect(box.textContent).toMatch(/Your scan “Oversold” found it at .*RSI 14 \(1h\) below 30\./);
  await act(async () => box.querySelector('button')!.click());
  expect(pause).toHaveBeenCalledWith('w', true);
});
// Catches: a coin that carries last week's scan, a paused one, or another coin's.
it('says nothing on another coin, of an old message or of a paused scan', () => {
  const old = { at: Date.now() - 2 * 86_400_000, markets: ['SOL-PERP'] };
  expect(shown([scan()], <ScanHere markets={['ETH-PERP']} />).box.textContent).toBe('');
  expect(shown([scan({ rang: old }), scan({ paused: true })], <ScanHere markets={['SOL-PERP']} />).box.textContent).toBe('');
});
