// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Plug } from '../../plug.ts';
import type { NextDoor } from '../../plug/next-door.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { You } from './parts.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Catches: a page of ours that vanishes from the account while our own list can't be read, and one that can be pressed then.
it('keeps our pages in the account while nobody knows whether they are open, and opens only what is', async () => {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  let now: Known<readonly NextDoor[]> = { is: 'loading' };
  let tell = (): void => undefined;
  const nextDoor: Live<readonly NextDoor[]> = { read: () => now, watch: (f) => ((tell = f), () => undefined) };
  const who = { is: 'known', value: { as: 'person', name: null, blocked: null }, at: 0 } as const;
  const plug = partial<Plug>({
    mode: 'practice',
    who: { read: () => who, watch: () => () => undefined },
    nextDoor,
  });
  const names = ['A trader’s record', 'Payout desk', 'Partner desk'];
  const rows = () => [...document.querySelectorAll('.y-row')].filter((r) => names.some((name) => r.textContent?.includes(name)));
  const set = (to: typeof now) => act(async () => ((now = to), tell()));
  await act(async () => root.render(<HouseIs value={partial<House>({ plug })}>{<You go={() => undefined} />}</HouseIs>));
  expect(rows()).toHaveLength(3);
  for (const row of rows()) expect(row.textContent).toContain('Checking whether this is open…');
  await set({ is: 'unknown', why: 'x' });
  expect(rows()).toHaveLength(3);
  for (const row of rows()) {
    expect(row.textContent).toContain('We can’t check right now whether this is open.');
    expect(row.tagName).toBe('DIV');
  }
  await set({ is: 'known', value: [{ name: 'record', page: 'https://record.test' }], at: 0 });
  expect(rows()).toHaveLength(1);
  await act(async () => (rows()[0] as HTMLButtonElement).click());
  expect(opened.mock.calls).toEqual([['https://record.test', '_blank', 'noopener,noreferrer']]);
});
