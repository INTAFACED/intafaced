// @vitest-environment happy-dom
/** The Mac's review of a withdrawal and the card that follows it. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import type { Money, MoneyDraft, MoneyPreview, MoneyReviewed, Move } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { MoveCard, Review } from './money-form.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 0 } as const;
    return { read: () => now, watch: () => () => undefined };
  };

// Catches: a big "$25.00" over the review while it is sent, of which "$24.00" then arrives (seen on the Mac, 25 Dec 2026).
test('the figure over the review of a withdrawal is the one its card goes on with', async () => {
  vi.useFakeTimers();
  const sums = { amount: '25', fee: '1', arrives: '24' },
    preview = partial<MoneyPreview>({ ...sums, problems: [], takes: 10, from: null, to: null, risk: null }),
    move = partial<Move>({
      ...sums,
      id: 'm',
      kind: 'withdraw',
      asset: 'USDC',
      from: { where: 'trading' },
      to: { where: 'wallet' },
      startedAt: 0,
      endedAt: null,
      state: 'moving',
      now: { where: 'trading', words: 'The exchange is being asked to send it.' },
      steps: [],
      needs: null,
    }),
    money = partial<Money>({
      moves: live([move]),
      people: live([]),
      review: async () => partial<MoneyReviewed>({ id: 'm', until: Date.now() + 60_000, preview, words: 'TEST', steps: [], must: [] }),
    }),
    plug = partial<Plug>({ money, markets: live([]), holdings: live([]) }),
    box = document.createElement('div'),
    root = createRoot(box),
    draft: MoneyDraft = { do: 'move', asset: 'USDC', amount: '25', from: 'trading', to: 'wallet' };
  const figure = async (page: JSX.Element): Promise<string | null | undefined> => {
    act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{page}</HouseIs.Provider>));
    // the engine is asked a moment after the page opened
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    return box.querySelector('.m-sum')?.textContent;
  };
  expect(await figure(<Review draft={draft} />)).toBe('$24.00');
  expect(box.textContent).toContain('Leaves$25.00');
  expect(await figure(<MoveCard id="m" />)).toBe('$24.00');
  act(() => root.unmount());
  vi.useRealTimers();
});
