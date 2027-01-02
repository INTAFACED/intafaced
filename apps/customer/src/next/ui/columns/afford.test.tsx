// @vitest-environment happy-dom
/** "Can I afford this?" where it stands in a review. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Account, Bill, Danger, Draft, DraftImpact, Known, Market, Plug, Position, Preview } from '../../plug.ts';
import type { SpendNow } from '../../plug/spend.ts';
import { Affords } from './afford.tsx';
import { DangerWords, useDanger } from './danger.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', at: 1, value }),
  draft: Draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '5000' },
    kind: 'market',
    stop: '98',
    target: 'none',
  },
  v = partial<Preview>({ effect: 'opens', ifStop: '-100', ownAt: { stop: '98', target: null } }),
  spend = cell<SpendNow | null>(),
  dangers = cell<readonly Danger[]>(known([])),
  plug = partial<Plug>({
    mode: 'test',
    markets: cell(known([])),
    positions: cell<readonly Position[]>(known([])),
    dangers,
    account: cell<Account>(known(partial<Account>({ equity: '10000' }))),
    bills: { ...cell(known([])), set: () => {} },
    spend: { now: spend, trading: cell(known(null)), mayLeave: () => true },
    preview: () => v,
  });
const box = document.body.appendChild(document.createElement('div')),
  root = createRoot(box),
  show = (p: Plug, d: Draft, still = false) =>
    act(async () => root.render(<Affords plug={p} draft={d} v={v} still={still} className="x" />));
afterEach(() => act(async () => root.render(null)));

// Catches: a sentence that comes and goes while money is read, that changes while the order is sent, or that speaks of somebody else's money.
it('says it once everything is read, and holds it while the order goes', async () => {
  await show(plug, draft);
  expect(box.textContent).toBe('');
  await act(async () => spend.set(known({ now: '500', atShop: null, stillComing: '0', bills: null, parts: [] })));
  expect(box.textContent).toBe('Est. loss if stopped out · $100. Est. left in all accounts $10,400.');
  await show(plug, draft, true);
  await act(async () => spend.set(known({ now: '0', atShop: null, stillComing: '0', bills: null, parts: [] })));
  expect(box.textContent).toBe('Est. loss if stopped out · $100. Est. left in all accounts $10,400.');
  await show({ ...plug, mode: 'watching' }, draft);
  expect(box.textContent).toBe('');
  // Catches: "without a stop loss nobody can say" of a coin that is bought to own, which takes none and costs what is paid.
  await show({ ...plug, markets: cell(known([partial<Market>({ id: 'BTC-PERP', kind: 'spot' })])) }, { ...draft, stop: 'none' });
  expect(box.textContent).toBe('');
  await show(plug, { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  expect(box.textContent).toBe('');
});

// Catches: two different answers, or two sums, about one bill on the same screen.
it('gives one answer about a bill, beside the warning and by itself', async () => {
  const rent: Bill = { id: 'rent', name: 'Rent', amount: '9600', dueDays: 4 },
    row = {
      ...rent,
      cumulativeNeeded: '9600',
      availableAfter: '8979.87',
      shortfallBefore: '0',
      shortfallAfter: '620.13',
      beforeLiquidation: true,
    },
    impact = partial<DraftImpact>({
      status: 'danger',
      unknownReasons: [],
      withdrawableAfter: '8979.87',
      outsideCash: '0',
      tradesInDanger: [],
      billsInDanger: [row],
      bills: [{ ...row, after: 'breached' }],
      smallestCut: { is: 'skip_order', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false },
    }),
    btc = partial<Market>({ id: 'BTC-PERP', base: 'BTC', kind: 'perp', sizeStep: '0.001' }),
    p: Plug = {
      ...plug,
      markets: cell(known([btc])),
      bills: { ...cell(known([rent])), set: () => {} },
      // The review's own figures come without what the order does to the rest.
      preview: () => ({ ...v, size: '1', problems: [], impact }) as Preview,
    };
  await act(async () => spend.set(known({ now: '0', atShop: null, stillComing: '0', bills: null, parts: [] })));
  const Both = () => {
    const danger = useDanger(p, draft, btc, false);
    return (
      <>
        {danger ? <DangerWords of={danger} names={{ line: 'w', mark: 'm', cut: 'c' }} /> : null}
        <Affords plug={p} draft={draft} v={v} beside={danger} className="x" />
      </>
    );
  };
  await act(async () => root.render(<Both />));
  expect([...box.querySelectorAll('p')].map((one) => one.textContent)).toEqual([
    'Leaves $620.13 too little for Rent. Skip this order.',
    'Est. loss if stopped out · $100.',
  ]);
  await show(p, draft);
  expect(box.textContent).toBe(
    'Est. loss if stopped out · $100. With this trade open, $620.13 is missing for Rent, due in 4 days, even with all that can leave trading.',
  );
});
