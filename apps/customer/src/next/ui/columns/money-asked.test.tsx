// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Dec, Live, Plug } from '../../plug.ts';
import type { Money, MoneyDraft, MoneyPreview, Way } from '../../plug/money.ts';
import type { SavingsPart } from '../../plug/rooms/savings.ts';
import { HouseIs, type House } from './kit.tsx';
import { useFirst } from './money-asked.ts';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => document.body.replaceChildren());

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now = { is: 'known', value, at: 0 } as const;
  return { read: () => now, watch: () => () => undefined };
};
const way = (from: 'wallet' | 'trading', to: 'somebody' | 'wallet', most: Dec) =>
  partial<Way>({ from, to, asset: 'USDC', network: 'Base', most, fee: to === 'wallet' ? '1' : '0', dry: null, off: null });

/** $100 in the wallet, `saved` in savings, and $500 that could come out of trading for a dollar. */
async function draw(saved: Dec, bring: SavingsPart['bring'], amount = '300') {
  let there = false;
  const draft: MoneyDraft = { do: 'send', asset: 'USDC', amount, from: 'wallet', to: '0x1111111111111111111111111111111111111111' };
  const plug = partial<Plug>({
    money: partial<Money>({
      ways: live([way('wallet', 'somebody', '100'), way('trading', 'wallet', '500')]),
      moves: live([]),
      gaps: live([]),
      preview: (d) =>
        partial<MoneyPreview>({ problems: d.do === 'move' || there ? [] : [{ field: 'amount', words: 'Only $100.', weight: 'stops' }] }),
    }),
    spend: partial<NonNullable<Plug['spend']>>({
      now: live({ now: '500', bills: null, atShop: null, stillComing: '0', parts: [{ pocket: 'savings', amount: saved }] }),
    }),
    more: partial<NonNullable<Plug['more']>>({
      part: async () =>
        partial<SavingsPart>({
          bring: async (need) => {
            const no = await bring(need);
            there = no === null;
            return no;
          },
        }),
    }),
  });
  const after = vi.fn();
  function Form() {
    const first = useFirst(draft, !there, after);
    return (
      <>
        <p>{first?.move ? `Move ${first.amount}` : first?.words}</p>
        <button onClick={() => void first?.step?.start()}>{first?.step?.words}</button>
      </>
    );
  }
  const el = document.body.appendChild(document.createElement('div'));
  await act(async () =>
    createRoot(el).render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Form />
      </HouseIs.Provider>,
    ),
  );
  return { el, after, press: () => act(async () => el.querySelector('button')!.click()) };
}

// Catches: "You can spend $500.09", and paying $300 of it to an address offers only money out of trading, for a fee (seen 1 Jan 2027).
it('offers what is missing out of savings before trading, asks for it once, and goes on when it is there', async () => {
  let done: (no: null) => void = () => undefined;
  const bring = vi.fn(() => new Promise<null>((end) => (done = end)));
  const { el, after, press } = await draw('400.09', bring);
  expect(el.textContent).toContain('Take it out of savings first');
  await press();
  await press();
  // All that the payment needs: the service itself takes off what the wallet has.
  expect(bring.mock.calls).toEqual([['300']]);
  expect(after).not.toHaveBeenCalled();
  await act(async () => done(null));
  expect(after).toHaveBeenCalledOnce();
  expect(el.textContent).not.toContain('savings');
});
it('says why savings gave nothing, and can be asked again', async () => {
  const bring = vi.fn(async () => ({ refused: 'savings.dry', words: 'All of it is lent out right now.' }));
  const { el, after, press } = await draw('400.09', bring);
  await press();
  expect(el.textContent).toContain('All of it is lent out right now.');
  await press();
  expect(bring).toHaveBeenCalledTimes(2);
  expect(after).not.toHaveBeenCalled();
});
it('leads to trading where savings have too little', async () => {
  const { el } = await draw('199.99', async () => null);
  expect(el.textContent).toContain('Move 201');
});
