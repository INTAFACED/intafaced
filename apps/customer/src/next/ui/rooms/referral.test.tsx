// @vitest-environment happy-dom
/** Whether we may be named as their referral: asked once, set only by a yes, and never again after a no. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Live, Plug, Refused } from '../../plug.ts';
import type { Money, Referral } from '../../plug/money.ts';
import { AskReferral } from './referral.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => still<T>({ is: 'known', value, at: 1 });
const TERMS: Referral = { takesOff: '0.04', bringsUs: '0.1' };
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});
async function show({ asks = TERMS, no = false, answer = null }: { asks?: Referral | null; no?: boolean; answer?: Refused | null } = {}) {
  const kept = { ...live(no), set: vi.fn() },
    refer = vi.fn(async () => answer),
    plug = partial<Plug>({
      kept: <T,>() =>
        partial<Live<T> & { set(next: T): void }>({
          read: () => kept.read() as never,
          watch: kept.watch,
          set: (next: T) => kept.set(next),
        }),
      money: partial<Money>({ referral: live(asks), refer }),
    }),
    box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () =>
    root!.render(<AskReferral plug={plug} on={({ label, children }) => <section aria-label={label}>{children}</section>} />),
  );
  const press = (words: string) => act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  return { box, kept, refer, press };
}

// Catches: a question that hides that we earn from it, or that it can't be taken back, or one that names us before the press.
it('says what both get and that it stands for good, and names us only on a yes', async () => {
  const { box, refer, kept, press } = await show();
  expect(box.textContent).toContain(
    'takes 4% off its fees for you, and pays us 10% of the fees you pay there. This can be set only once and can’t be changed later.',
  );
  expect(box.textContent).toContain(
    'of every $100 in exchange fees you pay $96.00. Your trades, your money and our own fee stay the same.',
  );
  expect(refer).not.toHaveBeenCalled();
  await press('Yes, use it');
  expect(refer).toHaveBeenCalledTimes(1);
  expect(kept.set).not.toHaveBeenCalled();
});

it('keeps a no, and sends nothing', async () => {
  const { refer, kept, press } = await show();
  await press('No, don’t ask again');
  expect(kept.set).toHaveBeenCalledWith(true);
  expect(refer).not.toHaveBeenCalled();
});

it.each([
  ['they said no before', { no: true }],
  ['somebody was named already, they hardly traded yet, or there is nothing to trade with', { asks: null }],
])('asks nothing when %s', async (_, when) => {
  expect((await show(when)).box.textContent).toBe('');
});

it('says why it was not set, and lets them try again', async () => {
  const { box, press } = await show({ answer: { refused: 'next.wallet_rejected', words: 'Rejected in your wallet.' } });
  await press('Yes, use it');
  expect(box.textContent).toContain('Rejected in your wallet.');
  expect(box.textContent).toContain('Yes, use it');
});
