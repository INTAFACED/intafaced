// @vitest-environment happy-dom
/** The word about a bill to somebody new opens that bill, and one press stops it, whoever of the two keeps it. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { DueBill, PaydayPlan, PaydayReply } from '../../../plug/payday.ts';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { StopBill } from './stop-bill.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const soon = Date.now() + 86_400_000,
  order = (more: Partial<BankOrder> = {}): BankOrder => ({
    ...{
      id: 'one',
      plan: 'its-plan',
      payee: 'flat',
      number: '1',
      billLabel: 'Rent',
      minor: '500000',
      fee: '0',
      debit: '500000',
      currency: 'USD',
    },
    ...{ cadence: 'once', times: '1', stage: 'reserved', dueMs: String(Date.now()), leavesMs: String(soon) },
    ...more,
  }),
  due = (more: Partial<DueBill> = {}): DueBill => ({
    ...{ id: 'two', name: 'Rent', amount: '4000', dueAt: new Date(soon + 3_600_000).toISOString(), stage: 'reserved', receipt: null },
    ...more,
  });
async function open(id: string, orders: BankOrder[] | null, bills: DueBill[], said: PaydayReply = true) {
  const cancel = vi.fn(async (plan: string) => (orders = (orders ?? []).map((o) => (o.plan === plan ? { ...o, stage: 'cancelled' } : o)))),
    editPayday = vi.fn(async () => said),
    bank = partial<BankPart>({
      home: async () =>
        orders &&
        partial<BankHome>({ orders, payees: [{ id: 'flat', name: 'Test Apartment', country: 'US', tail: '0001', currency: 'USD' }] }),
      cancel,
    }),
    payPlan = still<PaydayPlan>({ is: 'known', value: { rule: null, moves: [], bills }, at: Date.now() }),
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  await act(async () =>
    root.render(
      <HouseIs.Provider
        value={partial<House>({
          plug: partial<House['plug']>({ account: still({ is: 'loading' }), positions: still({ is: 'loading' }), payPlan, editPayday }),
        })}
      >
        <StopBill id={id} engine={partial<PayPart>({ bank })} back={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  const button = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === words);
  return {
    text: () => host.textContent ?? '',
    button,
    press: (words: string) => act(async () => button(words)?.click()),
    cancel,
    editPayday,
  };
}

it('names a bill at the bank, its sum and who gets it, and one press stops exactly that one', async () => {
  const page = await open('one', [order(), order({ id: 'other', plan: 'other', debit: '100' })], []);
  expect(page.text()).toContain('$5,000.00');
  expect(page.text()).toContain('Test Apartment · •••• 0001');
  expect(page.text()).toContain('New recipient or larger amount, so it can leave from about');
  await page.press('Cancel bill');
  expect(page.cancel.mock.calls).toEqual([['its-plan']]);
  expect(page.text()).toContain('Cancelled. Nothing leaves.');
  expect(page.button('Cancel bill')).toBeUndefined();
});
it('stops one that the bank keeps on the list of bills, and says so when it wasn’t stopped', async () => {
  const page = await open('two', [], [due()]);
  await page.press('Cancel bill');
  expect(page.editPayday.mock.calls).toEqual([
    [expect.objectContaining({ kind: 'bill', action: 'cancel', id: 'two', name: 'Rent', amount: '4000' })],
  ]);
  expect(page.text()).toContain('Cancelled.');
  const locked = await open('two', [], [due()], 'locked');
  await locked.press('Cancel bill');
  expect(locked.text()).toContain('This bill hasn’t been cancelled.');
  expect(locked.button('Cancel bill')).toBeDefined();
});
// Catches: "didn't confirm" for a bill the bank has stopped, after which somebody presses and pays again.
it('says of one stopped on a frozen account that it is stopped, and where its money is', async () => {
  const page = await open('two', [], [due()], 'frozen');
  await page.press('Cancel bill');
  expect(page.text()).toContain('It won’t be paid. The money stays set aside until your account is open again.');
  expect(page.text()).not.toContain('didn’t confirm');
  expect(page.button('Cancel bill')).toBeUndefined();
});
it('says that a bill can’t be read, and never that it is gone, while the bank can’t be read', async () => {
  expect((await open('one', null, [])).text()).toContain('This bill can’t be read right now.');
});
it('offers no stop for one that has left, and says of one that isn’t theirs only that it isn’t there', async () => {
  const left = await open('one', [order({ stage: 'on_way' })], []);
  expect(left.text()).toContain('It has left already');
  expect(left.button('Cancel bill')).toBeUndefined();
  expect((await open('somebody-elses', [order()], [due()])).text()).toContain('This bill isn’t on your list any more.');
});
// Catches: "Cancelled" over a payment that may have left, after which somebody pays it a second time.
it('says what the bank says of one that is being cancelled: it may be paid already, or its money waits for a frozen account', async () => {
  const crossed = await open('one', [order({ stage: 'cancelling', wait: { reason: 'bank' } })], []);
  expect(crossed.text()).toContain('It may already be paid. The bank is checking. Don’t pay it a second time.');
  expect(crossed.text()).not.toContain('Cancelled');
  expect(crossed.button('Cancel bill')).toBeUndefined();
  const held = await open('two', [], [due({ stage: 'cancelling', releaseFrozen: true })]);
  expect(held.text()).toContain('The money stays set aside until your account is open again.');
});
it('says of a monthly one that the press ends all of them', async () => {
  const page = await open(
    'one',
    [order({ cadence: 'monthly', monthly: { day: '1', timeZone: 'UTC', stopped: false, nextMs: String(soon) } })],
    [],
  );
  expect(page.text()).toContain('This ends all of them.');
  await page.press('Stop monthly bill');
  expect(page.cancel).toHaveBeenCalledWith('its-plan');
});

// Catches: "Cancelled" under a bill of which only one payment was called off, so that it can still be paid.
it('stops the bill itself where a payment of it is under way', async () => {
  const page = await open('bill', [order({ id: 'payment', plan: 'payment', waited: 'bill', stage: 'waiting', fromWallet: true })], []);
  await page.press('Cancel bill');
  expect(page.cancel.mock.calls).toEqual([['bill']]);
});
