// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi, type Mock } from 'vitest';
import type { Plug, Trade } from '../../../plug.ts';
import type { Drawn } from '../../../plug/money.ts';
import type { DueBill } from '../../../plug/payday.ts';
import { still } from '../../../base/still.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { dayDate, clockTime } from '../../../../shared/time.ts';
import History from './history.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still({ is: 'known', value, at: Date.now() });
async function visit(
  check: (el: HTMLElement, save: Mock<NonNullable<Plug['editPayday']>>) => Promise<void>,
  opts: {
    previewBill?: Plug['previewBill'];
    mode?: 'practice' | 'test';
    weekly?: boolean;
    empty?: boolean;
    bill?: DueBill;
    free?: string | null;
    /** Their dollars lie in their own wallet, and there is no Spending. */
    atHome?: boolean;
    /** And no bank is connected, so nobody but their own money says so. */
    noBank?: boolean;
  } = {},
) {
  vi.setSystemTime(new Date('2027-01-31T12:00:00Z'));
  const el = document.body.appendChild(document.createElement('div')),
    root = createRoot(el);
  const closedAt = Date.parse('2027-01-13T12:00:00Z');
  const trades = opts.empty ? [] : [partial<Trade>({ market: 'BTC', openedAt: closedAt - 1000, closedAt, result: '8500' })];
  const editPayday = vi.fn<NonNullable<Plug['editPayday']>>(async () => false);
  const plug = partial<Plug>({
    mode: opts.mode ?? 'practice',
    money: partial<NonNullable<Plug['money']>>({}),
    positions: live([]),
    fills: live([]),
    readPayHistory: vi.fn(async () => ({
      from: null,
      open: [],
      fills: [],
      trades: [partial<Trade>({ market: 'ETH', openedAt: closedAt - 1, closedAt, result: '1000' })],
      withdrawals: [],
    })),
    seen: partial<NonNullable<Plug['seen']>>({ activity: live(partial<Drawn>({ trades, gaps: [], untold: [] })) }),
    payPlan: live({
      weekly: opts.weekly ?? true,
      moves: [],
      rule: null,
      bills: opts.bill ? [opts.bill] : [],
      ...(opts.atHome ? { dollarsIn: 'wallet' } : {}),
    }),
    spend: partial<NonNullable<Plug['spend']>>({
      now: live({
        now: '9500',
        bills: null,
        atShop: '25',
        stillComing: '5000',
        parts: [
          opts.atHome
            ? { pocket: 'wallet', amount: '9500' }
            : { pocket: 'spending', amount: opts.free === undefined ? '700.01' : opts.free },
        ],
      }),
    }),
    ...(opts.atHome
      ? {
          more: partial<NonNullable<Plug['more']>>({
            part: (async () => ({
              bank: {
                home: async () =>
                  opts.noBank
                    ? { directory: [], payees: [], orders: [], receiving: null }
                    : { directory: [{ name: 'Test Apartment' }], payees: [], invoices: [], orders: [], onlyWallet: true },
              },
            })) as never,
          }),
        }
      : {}),
    ...(opts.previewBill ? { previewBill: opts.previewBill } : {}),
    editPayday,
  });
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <History inline close={() => {}} />
        </HouseIs.Provider>,
      ),
    );
    await check(el, editPayday);
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
  }
}
const btn = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const press = async (el: HTMLElement, text: string) => act(async () => btn(el, text)!.click());
const enter = async (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
it('carries the real estimate into two editable reviews, clamps February and keeps an unresolved request intact', async () =>
  visit(async (el, save) => {
    const cost = el.querySelector<HTMLInputElement>('.pd-cost input')!;
    await enter(cost, '1500.01');
    const options = el.querySelectorAll<HTMLInputElement>('.pd-options input');
    await enter(options[0]!, 'House');
    await enter(options[1]!, '31');
    await enter(options[2]!, '9999');
    await press(el, 'Fixed cap');
    await enter(options[4]!, '425.12');
    expect(el.textContent).toContain('$800');
    expect(el.textContent).toContain('24 hours');
    await press(el, 'Set up this bill and Friday');
    const plan = el.querySelector<HTMLElement>('.pd-plan')!;
    expect([...plan.querySelectorAll('details')].every((d) => d.open)).toBe(true);
    expect([...plan.querySelectorAll('input')].map((i) => i.value)).toEqual(['425.12', 'House', '1500.01', '2027-02-28']);
    expect(btn(plan, 'Fixed amount')!.getAttribute('aria-pressed')).toBe('true');
    expect(save).not.toHaveBeenCalled();
    await press(plan, 'Review bill');
    expect(save).not.toHaveBeenCalled();
    await press(plan, 'Confirm');
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'bill', name: 'House', amount: '1500.01', dueAt: '2027-02-28T00:00:00.000Z' }),
    );
    await enter(cost, '10');
    await press(el, 'Set up this bill and Friday');
    await press(plan, 'Confirm');
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  }));
it('copies a percentage and flags a possible delay without promising payment at midnight', async () =>
  visit(async (el, save) => {
    await enter(el.querySelector<HTMLInputElement>('.pd-cost input')!, '1200');
    const when = '2027-02-01T00:00:00Z';
    expect(el.querySelector('.pd-step time')?.getAttribute('datetime')).toBe(when);
    expect(el.textContent).toContain(dayDate(when) + ', ' + clockTime(when));
    expect(el.textContent).toContain('after midnight');
    await press(el, 'Set up this bill and Friday');
    await press(el, 'Set my Friday');
    expect(save).not.toHaveBeenCalled();
    await press(el, 'Confirm');
    expect(save).toHaveBeenCalledWith({ kind: 'rule', weekday: 'friday', earnings: 'share', cap: '25' });
  }));
it('never counts another pocket or a pending payment as free Spending and leaves setup off', async () =>
  visit(
    async (el, save) => {
      expect(el.textContent).toContain('can’t confirm free Spending');
      expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
    },
    { free: null, weekly: false },
  ));
// Catches: a bill set aside out of a Spending that somebody doesn't have, because all their dollars lie in their own wallet.
it.each([false, true])('sets no bill aside for somebody who pays from their own wallet, without a bank: %s', async (noBank) =>
  visit(
    async (el) => {
      for (let i = 0; i < 10; i++) await act(async () => {});
      expect(el.textContent).toContain('Friday');
      expect(el.textContent).toContain('You spend from your own wallet');
      expect(btn(el, 'Review bill')).toBeUndefined();
      expect(el.textContent).not.toMatch(/Set aside a bill|free Spending|Set up this bill/);
    },
    { atHome: true, noBank },
  ),
);
it('does not count money twice for an existing dated bill', async () =>
  visit(
    async (el) => {
      expect(el.textContent).toContain('already set aside');
      expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
    },
    { bill: { id: 'b1', name: 'rent', stage: 'reserved', dueAt: '2027-02-01T00:00:00Z', amount: '800', receipt: null } },
  ));
it('keeps an example and another person’s public trades out of setup', async () =>
  visit(
    async (el, save) => {
      await press(el, 'Try an example');
      expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
      await press(el, 'Public address');
      await enter(el.querySelector('form input')!, '0x' + 'a'.repeat(40));
      await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      expect(el.querySelector('.pd-verdict')).not.toBeNull();
      expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
    },
    { empty: true },
  ));

it('never rounds away part of a bill to produce a payable draft', async () =>
  visit(async (el, save) => {
    await enter(el.querySelector<HTMLInputElement>('.pd-cost input')!, '1000.001');
    expect(el.textContent).toContain('whole cents');
    expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
  }));
it('offers no setup outside the practice bank even if a weekly plan is present', async () =>
  visit(
    async (el, save) => {
      expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
      expect(el.querySelector('.pd-plan')).toBeNull();
      expect(save).not.toHaveBeenCalled();
    },
    { mode: 'test' },
  ));

it('allows the last cent of the bill allowance but never offers an unsavable bill', async () =>
  visit(async (el, save) => {
    const input = el.querySelector<HTMLInputElement>('.pd-cost input')!;
    await enter(input, '5000');
    expect(btn(el, 'Set up this bill and Friday')).toBeDefined();
    await enter(input, '5000.01');
    expect(el.textContent).toContain('Up to $5,000 a day can be set aside for bills');
    expect(btn(el, 'Set up this bill and Friday')).toBeUndefined();
    const manual = el.querySelectorAll<HTMLInputElement>('.pd-plan input');
    await enter(manual[1]!, 'Office');
    await enter(manual[2]!, '5000.01');
    await enter(manual[3]!, '2027-02-11');
    expect(btn(el, 'Review bill')?.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
  }));

it.each(['day', 'firstDay'] as const)('explains %s before the first yes without saving the bill', async (reason) => {
  const previewBill = vi.fn<NonNullable<Plug['previewBill']>>(async ({ id, dueAt }) => ({
    id,
    dueAt,
    wait: { reason, ...(reason === 'day' ? { limit: '1000' as const } : {}), fromMs: String(Date.parse('2027-02-01T10:00:00Z')) },
  }));
  await visit(
    async (el, save) => {
      const manual = el.querySelectorAll<HTMLInputElement>('.pd-grid.bill input');
      await enter(manual[0]!, 'House');
      await enter(manual[1]!, '800');
      await enter(manual[2]!, '2027-02-01');
      await press(el, 'Review bill');
      expect(previewBill).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
      expect(el.textContent).toContain(reason === 'day' ? '$1,000 a day for cards and transfers' : 'recipient is new');
      expect(el.textContent).toContain('from about');
      await press(el, 'Confirm');
      expect(save).toHaveBeenCalledExactlyOnceWith(previewBill.mock.calls[0]![0]);
    },
    { previewBill },
  );
});

it.each([true, false])('blocks confirmation and explains whether the extra allowance was exceeded (%s)', async (over) => {
  await visit(
    async (el, save) => {
      const manual = el.querySelectorAll<HTMLInputElement>('.pd-grid.bill input');
      await enter(manual[0]!, 'House');
      await enter(manual[1]!, '800');
      await enter(manual[2]!, '2027-02-01');
      await press(el, 'Review bill');
      expect(btn(el, 'Confirm')?.disabled).toBe(true);
      expect(el.textContent).toContain(over ? 'extra-checks allowance' : 'couldn’t check this date');
      await press(el, 'Back');
      expect(save).not.toHaveBeenCalled();
    },
    { previewBill: async ({ id, dueAt }) => (over ? { id, dueAt, refused: 'controls' as const } : null) },
  );
});
