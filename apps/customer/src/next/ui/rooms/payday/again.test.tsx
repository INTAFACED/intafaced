// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import { BankLine, BillAccount, type BillForm } from './bill-account.tsx';
import { againOf } from './named-bill.ts';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (iso: string) => String(Date.parse(iso));
const paid: BankOrder = {
  id: 'one',
  plan: 'one',
  payee: 'us',
  minor: '1500',
  debit: '1500',
  currency: 'USD',
  fee: '0',
  cadence: 'once',
  times: '1',
  number: '1',
  billLabel: 'Lights',
  dueMs: at('2027-01-31T09:05:00Z'),
  stage: 'arrived',
};
const home: BankHome = {
  payees: [{ id: 'us', name: 'Test Apartment', country: 'US', currency: 'USD', tail: '0001' }],
  orders: [paid],
  invoices: [],
  receiving: null,
  directory: [{ name: 'Test Apartment', country: 'US', bank: '000000000', account: '0000000001', currency: 'USD' }],
};
const now = Date.parse('2027-01-31T12:00:00Z');
beforeEach(() => void vi.setSystemTime(now));
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it('asks for the same day of the next month that is still to come, and the last day of a shorter one', () => {
  const day = (dueMs: string, on = now, zone: 'UTC' | 'UTC+8' = 'UTC') => againOf({ ...paid, dueMs }, 'Lights', on, zone)?.day;
  expect(day(at('2027-01-31T09:05:00Z'))).toBe('2027-02-28');
  expect(day(at('2026-12-15T09:00:00Z'))).toBe('2027-02-15');
  expect(day(at('2026-12-31T09:00:00Z'), Date.parse('2027-01-02T00:00:00Z'))).toBe('2027-01-31');
  // 23:30 in UTC is the next day for somebody in UTC+8, and their day counts.
  expect(day(at('2027-01-14T23:30:00Z'), now, 'UTC+8')).toBe('2027-02-15');
  expect(againOf(paid, 'Lights', now)).toEqual({ label: 'Lights', payee: 'us', amount: 'USD 15.00', day: '2027-02-28', time: '09:05' });
  expect(againOf({ ...paid, currency: 'IDR', minor: '250000' }, 'Lights', now)?.amount).toBe('IDR 250000');
});
it('offers it only for a bill that arrived', () => {
  for (const stage of ['waiting', 'reserved', 'on_way', 'cancelled', 'returned', 'review'] as const)
    expect(againOf({ ...paid, stage }, 'Lights', now)).toBeNull();
});

async function draw(bank: Partial<BankPart>, of: BankHome = home) {
  const el = document.body.appendChild(document.createElement('div')),
    form = createRef<BillForm>(),
    desk = { bank: bank as BankPart, home: of, open: true };
  await act(async () =>
    createRoot(el).render(
      <>
        <BankLine desk={desk} order={paid} refresh={async () => {}} again={{ label: 'Lights', fill: (b) => form.current?.fill(b) }} />
        <BillAccount
          form={form}
          desk={desk}
          seed={{ label: '', amount: '', day: '' }}
          listed={[]}
          blocked={false}
          refresh={async () => {}}
        />
      </>,
    ),
  );
  const button = (words: string) => [...el.querySelectorAll('button')].find((b) => b.textContent.includes(words))!;
  const press = (words: string) => act(async () => button(words).click());
  const values = () => [...el.querySelectorAll('input')].map((i) => i.value);
  return { el, form, button, press, values };
}

// Catches: a button on an old bill that fills in a form which isn't there, so nothing happens.
it('offers it not where only the wallet pays, and no bill is set aside', async () => {
  const words = async (of: BankHome) => (await draw({}, of), document.body.textContent);
  expect(await words(home)).toContain('Same again');
  document.body.replaceChildren();
  expect(await words({ ...home, onlyWallet: true })).not.toContain('Same again');
});
it('fills the form with the same bill and tells the bank nothing', async () => {
  const save = vi.fn(),
    schedule = vi.fn();
  const { press, values, button } = await draw({ save, schedule });
  await press('Same again for 28 Feb');
  expect(values()).toEqual([
    'Lights',
    'Test Apartment',
    '0000000001',
    '000000000',
    'USD 15.00',
    '2027-02-28',
    expect.stringMatching(/^\d\d:\d\d$/),
  ]);
  expect(button('Test Apartment').getAttribute('aria-pressed')).toBe('true');
  expect(button('Review bill').disabled).toBe(false);
  expect(save).not.toHaveBeenCalled();
  expect(schedule).not.toHaveBeenCalled();
});
it('leaves the account empty when two accounts end alike', async () => {
  const twin = { ...home, directory: [...home.directory, { ...home.directory[0]!, account: '9999990001' }] };
  const { press, values, button } = await draw({}, twin);
  await press('Same again');
  expect(values().slice(0, 4)).toEqual(['Lights', 'Test Apartment', '', '']);
  expect(button('Review bill').disabled).toBe(true);
});
it('never empties a form whose bill the bank has not answered for', async () => {
  const preview = { atMs: String(now), perDollar: '100', dayLeft: '5000', nowLeft: '1000' };
  const schedule = vi.fn(async () => Promise.reject(new Error('No answer.')));
  const { press, form, el } = await draw({
    save: async () => ({ match: 'exact', id: 'us' }),
    quote: async () => ({ payee: 'us', currency: 'USD', minor: '1500', debit: '1500', fee: '0', preview }),
    schedule,
  });
  await press('Same again');
  await press('Review bill');
  expect(form.current!.held()).toBe(false);
  const hold = [...el.querySelectorAll('button')].find((b) => b.textContent.includes('Hold to set aside'))!;
  await act(async () => {
    hold.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(schedule).toHaveBeenCalledTimes(1), { timeout: 4000 });
  });
  expect(form.current!.held()).toBe(true);
  await press('Same again');
  expect(el.textContent).toContain('Checking the original bill. No second payment will be made.');
  await press('Check the same bill again');
  expect(schedule.mock.calls[1]).toEqual(schedule.mock.calls[0]);
});
// Catches: a shop paid at its till read "Checking recipient · ••••" for good, because the bank keeps shops out of the saved accounts (#22250).
it.each([
  ['a saved account', paid, home, 'Test Apartment · •••• 0001'],
  ['a shop', { ...paid, payee: 'till', shop: 'Test Warung' }, home, 'Test Warung'],
  ['an account the bank doesn’t name', { ...paid, payee: 'gone' }, home, 'Recipient details unavailable'],
  ['a bill the list doesn’t have yet', { ...paid, payee: 'gone' }, { ...home, orders: [] }, 'Checking recipient'],
])('says who got a bill: %s', async (_, order, of, words) => {
  const el = document.body.appendChild(document.createElement('div'));
  await act(async () =>
    createRoot(el).render(<BankLine desk={{ bank: {} as BankPart, home: of, open: true }} order={order} refresh={async () => {}} />),
  );
  expect(el.querySelector('p')?.textContent).toBe(words);
});
