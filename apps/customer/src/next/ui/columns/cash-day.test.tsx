// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clockTime, dayDate } from '../../../shared/time.ts';
import { still } from '../../base/known.ts';
import type { Known, Plug } from '../../plug.ts';
import type { CashDay as Record, CashMoves } from '../../plug/cash-day.ts';
import type { Activity, Money, Sums } from '../../plug/money.ts';
import type { SpendNow } from '../../plug/spend.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import { HouseIs } from './kit.tsx';
import { CashDay } from './cash-day.tsx';

const part = <T,>(x: Partial<T>): T => x as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const day = (): string => new Date().toISOString().slice(0, 10);
const complete = (): Record => ({
  day: day(),
  through: Date.parse(day() + 'T12:34:56Z'),
  openingCash: '1',
  changes: [{ id: 'in', at: Date.now(), words: 'From trading', amount: '999' }],
  fromAside: [],
  closingCash: '1000',
  walletCash: '999',
  spendingCash: '1',
  savingsCash: '0',
});
let root: Root;
const show = async (record: Known<Record | CashMoves>, borrowed = false) => {
  const read = vi.fn(() => still(record));
  const activity = (fees: string) =>
    Object.assign(still(known(part<Activity>({ sums: part<Sums>({ closed: '79', funding: '-1', fees }) }))), { older: async () => false });
  const all = activity('-3'),
    moves = activity('-1');
  const plug = part<Plug>({
    ...(borrowed ? { borrowed: part<NonNullable<Plug['borrowed']>>({ address: null }) } : {}),
    money: part<Money>({
      cashDay: read,
      places: still(known([])),
      gaps: still(known([])),
      activity: (ask) => (ask?.what === 'money' ? moves : all),
    }),
    pay: part<NonNullable<Plug['pay']>>({
      now: still(known(part<PayNow>({ most: '999', today: { left: '151', more: { from: Date.now() + 3600000, amount: '150' } } }))),
    }),
    spend: part<NonNullable<Plug['spend']>>({
      now: still(
        known(
          part<SpendNow>({
            now: '1000',
            today: '151',
            parts: [
              { pocket: 'wallet', amount: '999' },
              { pocket: 'spending', amount: '1' },
            ],
            stillComing: '0',
            bills: { name: 'Rent', amount: '800', many: 1, due: Date.now() + 86400000 },
          }),
        ),
      ),
    }),
    person: part<NonNullable<Plug['person']>>({ standing: still(known(part<Standing>({ is: 'open' }))) }),
  });
  await act(async () =>
    root.render(
      <HouseIs value={part<ComponentProps<typeof HouseIs>['value']>({ plug })}>
        <CashDay />
      </HouseIs>,
    ),
  );
  return read;
};
async function expand() {
  await act(async () => {
    const details = document.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  return document.body.textContent;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
it('only reads when opened and separates the limit, the bill and trading from cash', async () => {
  const read = await show(known(complete()));
  expect(read).not.toHaveBeenCalled();
  const text = await expand();
  expect(read).toHaveBeenCalledWith(day());
  const start = Date.parse(day() + 'T00:00:00Z');
  expect(text).not.toContain('UTC');
  expect(text).not.toContain('At midnight');
  expect(text).not.toContain('Savings$0.00');
  expect(document.querySelector<HTMLDetailsElement>('.cash-beside')?.open).toBe(false);
  for (const line of [
    'Since ' + clockTime(start, 'device') + ' · ' + dayDate(start, 'device'),
    'Started with$1.00',
    'From trading+$999.00',
    'Free cash now$1,000.00',
    'You can pay now$151.00',
    'Rent',
    'Trading and fees shown separately',
    'Wallet and savings through',
    clockTime(complete().through, 'device', { seconds: true }),
    'Trading fees−$2.00',
    'Transfer fees−$1.00',
  ])
    expect(text).toContain(line);
  await show({ is: 'unknown', why: 'Spending history is unavailable.' });
  expect(document.body.textContent).toContain('Spending history is unavailable.');
  expect(document.body.textContent).not.toContain('$');
  await show({ is: 'old', value: complete(), at: 1 });
  expect(document.body.textContent).not.toContain('$');
});
it('tells today’s moves without a total when the midnight balances are unknown', async () => {
  const { changes, fromAside, through } = complete();
  await show(known<CashMoves>({ day: day(), through, opening: 'unread', interestUnread: true, changes, fromAside }));
  const text = await expand();
  for (const line of ['at the start of the day are unknown', 'What savings earned today is unknown', 'From trading+$999.00'])
    expect(text).toContain(line);
  for (const sum of ['Started with', 'Free cash now']) expect(text).not.toContain(sum);
});
it('does not read someone else’s day', async () => {
  const read = await show(known(complete()), true);
  expect(document.querySelector('details')).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

it('shows a receipt from an earlier reserve without a second debit', async () => {
  await show(
    known({ ...complete(), fromAside: [{ id: 'held', at: Date.now(), words: 'Paid from money set aside · School', amount: '-800' }] }),
  );
  const text = await expand();
  expect(text).toContain('Already counted when set aside');
  expect(text).toContain('School$800.00');
  expect(text).not.toContain('−$800.00');
  expect(text).toContain('Free cash now$1,000.00');
});
