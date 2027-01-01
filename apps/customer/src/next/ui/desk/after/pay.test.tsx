// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act, type ContextType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/still';
import type { Known, Plug, Trade } from '../../../plug';
import type { DueBill, PaydayPlan } from '../../../plug/payday';
import type { FromTrading, SpendNow } from '../../../plug/spend';
import { Engine, Shell } from '../core';
import { PayMyself } from './PayMyself';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  now = Date.now(),
  trade = (result: string, more: Partial<Trade> = {}): Trade =>
    partial<Trade>({ id: result, market: 'BTC-PERP', side: 'long', result, closedAt: now - 1000, ...more }),
  rent = partial<DueBill>({ id: 'r', name: 'Rent', amount: '800', dueAt: '2027-01-12T00:00:00.000Z', stage: 'waiting' }),
  plan: PaydayPlan = { weekly: true, rule: null, moves: [], bills: [rent] };
const plug = (more: Partial<Plug> = {}, of: PaydayPlan = plan): Plug =>
  partial<Plug>({
    mode: 'practice',
    payPlan: still(known(of)),
    spend: partial<NonNullable<Plug['spend']>>({
      trading: still(known<FromTrading | null>(partial<FromTrading>({ most: '9000', fee: '1', to: 'spending' }))),
      now: still(known<SpendNow | null>(partial<SpendNow>({ parts: [{ pocket: 'spending', amount: '0' }] }))),
    }),
    money: partial<NonNullable<Plug['money']>>({
      moves: still(known([])),
      ways: still(known([partial({ from: 'trading', to: 'spending', asset: 'USDC', least: '2' })])) as never,
    }),
    ...more,
  });
let root: Root;
const go = vi.fn();
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  go.mockReset();
});
afterEach(() => act(async () => root.unmount()));
const draws = async (p: Plug, of: readonly Trade[], as: 'receipt' | 'word' = 'receipt', or?: string): Promise<string> => {
  await act(async () => {
    root.render(
      <Engine.Provider value={p}>
        <Shell.Provider value={partial<NonNullable<ContextType<typeof Shell>>>({ go })}>
          <PayMyself of={of} as={as} or={or} />
        </Shell.Provider>
      </Engine.Provider>,
    );
    await import('./PayLine');
  });
  return document.getElementById('root')!.textContent!;
};

// Catches: another sum on the desk than on the phone, and a press that leads to another review or another amount.
test('a win says what it pays and covers, and the press opens the review of that amount', async () => {
  expect(await draws(plug(), [trade('1085.189')])).toBe('Pay myself $1,084.18Covers Rent, $800.00, and leaves you $284.18.');
  act(() => document.querySelector('button')!.click());
  expect(go).toHaveBeenCalledExactlyOnceWith('money', undefined, 'safe:spending:1085.18');
  expect(await draws(plug(), [trade('1085.189')], 'word')).toBe('Pay myself $1,084.18');
  // No bill: the amount, and where it goes.
  expect(await draws(plug({}, { ...plan, bills: [] }), [trade('1085.189')])).toBe(
    'Pay myself $1,084.18Into Spending, after the $1.00 fee.',
  );
});
// Catches: a close of everything that offers its wins and is silent about the loss beside them.
test('trades closed with one press are one sum, the losses taken off', async () => {
  expect(await draws(plug(), [trade('500'), trade('-99')], 'word')).toBe('Pay myself $400.00');
  expect(await draws(plug(), [trade('50'), trade('-99')])).toBe('');
});
// Catches: a dead button or an excuse where there is nothing to pay or nobody to ask.
test('says nothing for a loss, an old win, somebody else’s account, a frozen one, while it is off, and where figures are missing', async () => {
  const win = [trade('1085.189')],
    frozen = partial<NonNullable<Plug['person']>>({ standing: still(known({ is: 'frozen' })) as never });
  expect(await draws(plug(), [trade('-5')])).toBe('');
  expect(await draws(plug(), [])).toBe('');
  expect(await draws(plug(), [trade('1085.189', { closedAt: now - 8 * 86_400_000 })])).toBe('');
  expect(await draws(plug({ mode: 'watching' }), win)).toBe('');
  expect(await draws(plug({ borrowed: partial({}) }), win)).toBe('');
  expect(await draws(plug({ person: frozen }), win)).toBe('');
  expect(await draws(plug({}, { ...plan, weekly: false }), win)).toBe('');
  expect(await draws(plug({ payPlan: still({ is: 'unknown', why: 'x' }) }), win)).toBe('');
  expect(await draws(plug(), win)).not.toBe('');
});
// Catches: two offers for the same win side by side, and none where this one has nothing to pay.
test('takes the place of another offer only while it has something to pay', async () => {
  expect(await draws(plug(), [trade('1085.189')], 'word', 'Move $361.72')).toBe('Pay myself $1,084.18');
  expect(await draws(plug({}, { ...plan, weekly: false }), [trade('1085.189')], 'word', 'Move $361.72')).toBe('Move $361.72');
  expect(await draws(plug({ payPlan: undefined } as never), [trade('1085.189')], 'word', 'Move $361.72')).toBe('Move $361.72');
});
