// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Dec, Plug } from '../../../plug.ts';
import type { MoneyDraft, MoneyPreview, Move } from '../../../plug/money.ts';
import type { CardReport } from '../../../plug/rooms/card.ts';
import type { SpendPart } from '../../../plug/spend.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { Refused } from './parts.tsx';
import type { Bought, CardsNow } from './state.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(of: Partial<T>): T => of as T,
  known = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });
const refused = partial<Bought>({
  id: 'p-1',
  shop: 'Corner café',
  at: Date.now(),
  amount: '30',
  state: 'refused',
  says: 'There wasn’t enough in Spending.',
  repair: 'fund',
});
interface Has {
  readonly spending: Dec | null;
  readonly available?: Dec | null;
  readonly status?: 'active' | 'frozen' | 'closed';
  readonly wallet?: boolean;
  readonly trading?: boolean;
  /** Whether the open trades can spare it. */
  readonly spare?: boolean;
  readonly moves?: readonly Move[];
}
function draw({ spending, available = spending, status = 'active', wallet = false, trading = true, spare = true, moves = [] }: Has) {
  const goes = vi.fn(),
    leave = vi.fn(),
    preview = (draft: MoneyDraft): MoneyPreview => {
      const from = 'from' in draft ? draft.from : null,
        can = from === 'wallet' ? wallet : trading;
      return partial<MoneyPreview>({
        fee: from === 'trading' ? '1' : null,
        problems: can ? [] : [{ field: 'amount', words: 'Too much.', weight: 'stops' }],
      });
    },
    plug = partial<Plug>({
      money: partial<NonNullable<Plug['money']>>({ moves: known(moves), ways: known([]), preview }),
      spend: partial<SpendPart>({ trading: known(null), mayLeave: () => spare }),
    }),
    now = partial<CardsNow>({
      card: partial<NonNullable<CardsNow['card']>>({ perAuthorizationLimit: '100', status }),
      bought: [refused],
      report: partial<CardReport>({ spending, available }),
      reportLost: false,
      busy: null,
    }),
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, leave })}>
        <Refused now={now} goes={goes} />
      </HouseIs.Provider>,
    ),
  );
  const words = host.textContent ?? '',
    button = [...host.querySelectorAll('button')].find((one) => one.textContent);
  act(() => button?.click());
  act(() => root.unmount());
  host.remove();
  return { words, button: button?.textContent ?? null, page: goes.mock.calls[0]?.[0] as unknown, left: leave.mock.calls.length };
}

// Catches: "There wasn't enough in Spending" with a way to another room only, where nobody says how much is missing or where it can come from.
it('brings just what was missing, from the wallet first and else from trading with its fee on top', () => {
  const own = draw({ spending: '21', wallet: true });
  expect(own.button).toBe('Bring $9 from your wallet');
  expect(own.page).toEqual({ k: 'shift', from: 'wallet', to: 'spending', amount: '9' });
  const traded = draw({ spending: '21' });
  expect(traded.button).toBe('Bring $10 from trading');
  expect(traded.page).toEqual({ k: 'shift', from: 'trading', to: 'spending', amount: '10' });
});
// Catches: a coffee that takes from an open trade what it needs to reach its stop.
it('takes nothing from trading that an open trade needs, and offers no sum nobody could read', () => {
  for (const has of [{ spending: '21', spare: false }, { spending: '21', trading: false }, { spending: null }] as const) {
    const seen = draw(has);
    expect(seen).toMatchObject({ button: 'Add money', page: undefined, left: 1 });
  }
});
// Catches: the same money brought twice, because the refusal goes on asking for it while it is on its way.
it('says that it is coming, and then that it is there', () => {
  const move = partial<Move>({
    id: 'm-1',
    asset: 'USDC',
    state: 'moving',
    arrives: '9',
    from: partial<Move['from']>({ where: 'trading' }),
    to: partial<Move['to']>({ where: 'spending' }),
  });
  const coming = draw({ spending: '21', moves: [move] });
  expect(coming.words).toContain('$9.00 is on its way from trading. Try again once it is in Spending.');
  expect(coming).toMatchObject({ button: 'See it on its way', page: { k: 'move', id: 'm-1' } });
  const lost = draw({ spending: '21', moves: [{ ...move, state: 'asking' }] });
  expect(lost.words).toContain('Don’t bring it a second time.');
  // It arrived, and what the card can spend is still the figure from before.
  const justNow = draw({ spending: '21', moves: [{ ...move, state: 'arrived', endedAt: Date.now() - 2_000 }] });
  expect(justNow.button).toBe('See it on its way');
  const longAgo = draw({ spending: '21', moves: [{ ...move, state: 'arrived', endedAt: Date.now() - 60_000 }] });
  expect(longAgo.button).toBe('Bring $10 from trading');
  const there = draw({ spending: '30', moves: [move] });
  expect(there.words).toContain('There is enough in Spending now. Try again at the shop.');
  expect(there.button).toBeNull();
});

it('suggests another purchase only when the card can use the amount that arrived', () => {
  const frozen = draw({ spending: '30', status: 'frozen' });
  expect(frozen.words).toContain('This card is still frozen.');
  for (const seen of [
    frozen,
    draw({ spending: '30', status: 'closed' }),
    draw({ spending: '30', available: '29' }),
    draw({ spending: '30', available: null }),
  ]) {
    expect(seen.words).not.toContain('Try again at the shop');
    expect(seen.button).toBeNull();
  }
});
