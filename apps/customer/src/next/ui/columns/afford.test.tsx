// @vitest-environment happy-dom
/** "Can I afford this?" where it stands in a review. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Account, Danger, Draft, Known, Market, Plug, Position, Preview } from '../../plug.ts';
import type { SpendNow } from '../../plug/spend.ts';
import { Affords } from './afford.tsx';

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
  expect(box.textContent).toBe('At its auto-sell this trade loses about $100, and leaves you $10,400.');
  await show(plug, draft, true);
  await act(async () => spend.set(known({ now: '0', atShop: null, stillComing: '0', bills: null, parts: [] })));
  expect(box.textContent).toBe('At its auto-sell this trade loses about $100, and leaves you $10,400.');
  await show({ ...plug, mode: 'watching' }, draft);
  expect(box.textContent).toBe('');
  // Catches: "without an auto-sell nobody can say" of a coin that is bought to own, which takes none and costs what is paid.
  await show({ ...plug, markets: cell(known([partial<Market>({ id: 'BTC-PERP', kind: 'spot' })])) }, { ...draft, stop: 'none' });
  expect(box.textContent).toBe('');
  await show(plug, { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  expect(box.textContent).toBe('');
});
