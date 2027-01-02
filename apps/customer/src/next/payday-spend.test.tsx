// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { Exchange } from './night/storm.testkit';
import { ownOf } from './live/risk/own.testkit';
import { still } from './base/still';
import { later } from './live/later';
import { createSpend } from './live/spend';
import { paydayAllowed, spendPart } from './live/spend/plug';
import { HouseIs, type House } from './ui/columns/kit';
import { PracticePlan } from './ui/rooms/payday/plan';
import type { Plug } from './plug';
import type { Money, MoneyReviewed, MoneyPreview, Way } from './plug/money';
import type { PaydayPlan } from './plug/payday';
import type { Around } from './live/risk/dangers';
const partial = <T,>(value: Partial<T>): T => value as T;
let own: ReturnType<typeof ownOf> | null = null;
vi.mock('./live/risk/own', async (load) => ({ ...(await load<object>()), reading: () => own }));
it('loads Spending through Ready and checks what may still leave at the wallet', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const key = 'pay-yourself:rule:week1',
    owner = 'a';
  const plan: PaydayPlan = {
    weekly: true,
    rule: { cap: '25', earnings: 'share', weekday: 'friday', nextRunAt: '2027-01-12T00:00:00Z' },
    moves: [{ moveKey: key, owner, source: 'rule', amount: '51', status: 'prepared', venueNonce: null }],
  };
  const now = { is: 'known' as const, value: plan, at: Date.now() };
  const request = { key, owner, amount: '23.05', practice: true, signedIn: true };
  const account = new Exchange('person');
  account.cash[''] = 200;
  account.hours = 24;
  own = ownOf(account);
  let free = '23.05';
  const loaded = later(async () =>
    createSpend({
      mine: { read: () => owner, watch: () => () => {} },
      plan: still(now),
      pay: still({ is: 'known', at: Date.now(), value: { most: '0', chainId: 84532, off: null, links: true } }),
      have: still<never>({ is: 'loading' }),
      ways: still({
        is: 'known',
        at: Date.now(),
        value: [partial<Way>({ from: 'trading', to: 'spending', asset: 'USDC', fee: '1', least: '2', most: null, off: null })],
      }),
      withdrawable: () => free,
      around: () => partial<Around>({}),
      worstDay: still<never>({ is: 'loading' }),
      pace: { everyMs: 100, but: still<never>({ is: 'loading' }) },
    }),
  );
  const spend = spendPart(loaded);
  const reviewed = partial<MoneyReviewed>({
    preview: partial<MoneyPreview>({ amount: '23.05', fee: '1', arrives: '22.05' }),
    must: [],
    words: 'Move the reviewed amount',
  });
  const review = vi.fn(async () => reviewed);
  const send = vi.fn(async () => ({ result: 'accepted' as const, move: 'one' }));
  const plug = partial<Plug>({
    mode: 'practice',
    payPlan: still(now),
    editPayday: vi.fn(),
    money: partial<Money>({ review, send }),
    spend,
  });
  const click = async (label: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
  try {
    expect(paydayAllowed(plug, now, request)).toBe(false);
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
    expect(loaded.here()).not.toBeNull();
    // Catches: the network savings pay out on, known inside and lost on the way to the forms (the beta, 2 Jan 2027).
    expect(spend.savesOn()).toBe(84532);
    expect(spend.trading.read()).toMatchObject({ is: 'known', value: { most: '23.05', to: 'spending' } });
    expect(paydayAllowed(plug, now, request)).toBe(true);
    for (const change of [{ practice: false }, { signedIn: false }, { amount: '23.06' }, { owner: 'other' }, { key: 'other' }])
      expect(paydayAllowed(plug, now, { ...request, ...change })).toBe(false);
    await click('Review payday');
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ amount: '23.05', payday: key }));
    free = '23.04';
    expect(paydayAllowed(plug, now, request)).toBe(false);
    await click('Move to Spending');
    expect(send).not.toHaveBeenCalled();
    free = '23.05';
    await click('Review payday');
    await click('Move to Spending');
    expect(send).toHaveBeenCalledExactlyOnceWith(reviewed);
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
