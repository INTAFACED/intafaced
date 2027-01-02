// @vitest-environment happy-dom
/** What stands around a shop that switches its language by itself: the line above it on the phone, and the way to the other rooms on the laptop. */
import { act, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../base/known.ts';
import type { Plug } from '../plug.ts';
import Glass from '../ui/glass/index.tsx';
import Phone from '../ui/phone/index.tsx';
import { followChoice } from './app/follow.ts';
import { choose } from './lang.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// As in the build (`scripts/one-voice.mjs`): every element is made by the one place that can say it in another language.
vi.mock('react/jsx-dev-runtime', async () => {
  const voice = await import('./app/jsx.ts');
  return { Fragment: voice.Fragment, jsxDEV: (type: never, props: never, key: never) => voice.jsx(type, props, key) };
});
const shop = vi.hoisted(() => async () => {
  const { SpeechSwitch } = await import('./switch.tsx'),
    { InRupiah } = await import('./in-rupiah.tsx');
  return {
    YourShop: (): JSX.Element => (
      <InRupiah>
        <SpeechSwitch has="id" />
        <input />
      </InRupiah>
    ),
  };
});
vi.mock('../ui/rooms/shop/phone.tsx', shop);
vi.mock('../ui/rooms/shop/laptop.tsx', shop);
vi.mock('../ui/phone/home.tsx', () => ({ PhoneHome: () => null }));
vi.mock('../ui/glass/home.tsx', () => ({ GlassHome: () => null }));
vi.mock('../ui/glass/palette.tsx', () => ({ Palette: () => null, useCommand: () => ({ c: {} }) }));
vi.mock('../ui/glass/door.tsx', () => ({ Door: () => null }));
vi.mock('../ui/glass/me.tsx', () => ({ Me: () => null }));
const pool = vi.hoisted(() => () => ({
  Pool: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pane: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../ui/phone/pool.tsx', pool);
vi.mock('../ui/glass/pool.tsx', pool);
vi.mock('../ui/columns/times.tsx', () => ({
  Times: class {
    line = { reach() {}, now() {} };
    open() {}
    close() {}
  },
}));
afterEach(() => {
  choose('en');
  localStorage.clear();
  document.body.replaceChildren();
});

const partial = <T,>(some: Partial<T>): T => some as T,
  plug = partial<Plug>({
    mode: 'test',
    who: still({ is: 'known', value: { as: 'person', name: 'Ada', blocked: null }, at: 0 }),
    quotes: NOT_YET,
    holdings: NOT_YET,
    markets: NOT_YET,
    positions: NOT_YET,
    account: NOT_YET,
    orders: NOT_YET,
    holds: NOT_YET,
    more: partial<NonNullable<Plug['more']>>({
      rooms: still({ is: 'known', value: [{ name: 'shop', title: 'Your shop' } as never], at: 1 }),
      part: async () => ({}),
    }),
  });
// Catches: an owner who reads no English, and the line above their shop that stays "Back" and "Your shop" until they load the page anew (#23741).
it.each([
  ['the phone', Phone, '.rm-back', ['Back', 'Your shop'], ['Kembali', 'Toko Anda']],
  ['the laptop', Glass, '.glass', ['Home', 'Markets', 'Money', 'Activity'], ['Beranda', 'Pasar', 'Saldo', 'Aktivitas']],
] as const)('the bar around a shop changes its language with it, and nothing typed is lost, on %s', async (_on, Product, where, en, id) => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    draw = vi.fn(),
    off = followChoice(draw),
    reads = (words: readonly string[]): Promise<void> =>
      vi.waitFor(async () => {
        await act(async () => undefined);
        for (const one of words) expect(box.querySelector(where)?.textContent).toContain(one);
      });
  const press = async (next: 'id' | 'en'): Promise<void> => {
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(box.querySelector<HTMLButtonElement>('.speech-switch')?.lang).toBe(next);
    });
    await act(async () => box.querySelector<HTMLButtonElement>('.speech-switch')!.click());
  };
  try {
    await act(async () => root.render(<Product plug={plug} at={{ room: 'more', part: 'shop' }} />));
    await reads(en);
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(box.querySelector('.speech-switch')).not.toBeNull();
    });
    const field = box.querySelector<HTMLInputElement>('input')!;
    field.value = '45000';
    await press('id');
    await reads(id);
    await press('en');
    await reads(en);
    // The second time its file is here already.
    await press('id');
    await reads(id);
    expect(box.querySelector('input')).toBe(field);
    expect(field.value).toBe('45000');
    expect(draw).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    choose('en');
    off();
  }
});
