// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, it, expect, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Money, MoneyPreview, MoneyReviewed, Move } from '../../../plug/money.ts';
import type { Plug } from '../../../plug.ts';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
import type { BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { BankLine } from './bill-account.tsx';
import { PracticePlan, billWords } from './plan.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const rent = { name: 'Rent', amount: '50', id: 'r', dueAt: '2027-01-12T00:00:00Z', stage: 'reserved' as const, receipt: null };
// The rent below falls due on 12 January 2027, and these are the days before it. On the day itself, and ever after, the app rightly says other words.
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 2, 12) }));
afterAll(() => void vi.useRealTimers());
it('never says a bill was paid without the bank receipt', () => {
  expect(billWords({ ...rent, stage: 'paid' })).not.toMatch(/Paid/);
  expect(billWords({ ...rent, stage: 'paid', receipt: 'r17' })).toContain('r17');
  expect(billWords({ ...rent, stage: 'checking' })).not.toMatch(/^Set aside/);
});
it('distinguishes a bill still waiting for money from an unconfirmed payment at midnight UTC', () => {
  const at = Date.parse(rent.dueAt);
  const waiting = { ...rent, stage: 'waiting' as const };
  expect(billWords(waiting, at - 1)).toContain('Keep it free');
  const held = { ...rent, leavesAt: '2027-01-12T10:00:00.000Z' };
  for (const now of [at - 1, at + 1])
    expect(billWords(held, now)).toMatch(
      /New recipient or larger amount, so it can leave from about .*12 Jan.*, \d\d:00\. Not you\? Cancel it\./,
    );
  expect(billWords(held, at + 36_000_000)).toContain('Set aside and due now');
  const limited = billWords({ ...waiting, why: 'day' }, at - 1);
  expect(limited).toContain('It goes as soon as there is.');
  expect(limited).not.toMatch(/tomorrow|midnight/i);
  expect(billWords(waiting, at)).toContain('Past due');
  expect(billWords(waiting, at)).toContain('retry automatically');
  expect(billWords(waiting, at + 86_400_000)).not.toContain('retry automatically');
  expect(billWords(waiting, at + 86_400_000)).toContain('before paying another way');
  expect(billWords(rent, at + 86_400_000)).toContain('confirm payment or release');
  expect(billWords(rent, at - 1)).toContain('Set aside, so it’s already out of');
  expect(billWords(rent, at)).toContain('Set aside and due now');
  expect(billWords({ ...rent, stage: 'checking' }, at)).toContain('may already be paid');
  // Set aside before their dollars moved into their own wallet, it comes back there: no sentence here may name another place.
  expect(billWords({ ...rent, stage: 'cancelling' }, at)).toBe('Cancelled. The bank is checking that the money is back.');
});
// Catches: "it leaves tomorrow" of a bill to somebody new while the account is frozen, on the line whose other words say that it is paused.
it('names no day for a bill to somebody new that a freeze holds back', async () => {
  const el = document.body.appendChild(document.createElement('div')),
    root = createRoot(el),
    held: DueBill = {
      ...rent,
      dueAt: new Date(Date.now() + 7_200_000).toISOString(),
      leavesAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
    order: BankOrder = {
      id: 'o',
      plan: 'o',
      payee: 'p',
      minor: '300000',
      debit: '300000',
      currency: 'USD',
      fee: '0',
      cadence: 'once',
      times: '1',
      number: '1',
      stage: 'reserved',
      dueMs: String(Date.parse(held.dueAt)),
      leavesMs: String(Date.now() + 86_400_000),
    },
    desk = { bank: {} as BankPart, home: { directory: [], payees: [], orders: [], receiving: null }, open: false };
  const says = async (more: object) => {
    const plan: PaydayPlan = { weekly: true, rule: null, moves: [], bills: [{ ...held, ...more }] },
      plug: Partial<Plug> = {
        mode: 'practice',
        payPlan: still({ is: 'known', value: plan, at: Date.now() }),
        editPayday: async () => true,
      };
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug } as House}>
          <PracticePlan />
          <BankLine order={{ ...order, ...more }} desk={desk} refresh={async () => {}} />
        </HouseIs.Provider>,
      ),
    );
    return el.textContent.split('New recipient or larger amount, so it can leave').length - 1;
  };
  try {
    expect(await says({})).toBe(2);
    for (const pause of ['paused', 'unknown', String(Date.now())]) expect(await says({ pause })).toBe(0);
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});
// Catches: "Checking your bank…" for good, for somebody whose account opens only with their first dollars.
it.each([
  ['0', 'Move dollars in, then set one aside.'],
  ['12', 'Checking your bank…'],
])('says what a first bill needs while the bank knows no account, with $%s in Spending', async (amount, words) => {
  const el = document.body.appendChild(document.createElement('div')),
    root = createRoot(el),
    plan: PaydayPlan = { weekly: true, rule: null, moves: [], bills: [] },
    plug = partial<Plug>({
      mode: 'practice',
      payPlan: still({ is: 'known', value: plan, at: Date.now() }),
      editPayday: async () => true,
      spend: partial<NonNullable<Plug['spend']>>({
        now: still({
          is: 'known',
          at: Date.now(),
          value: partial({ now: amount, atShop: null, parts: [{ pocket: 'spending' as const, amount }], stillComing: '0', bills: null }),
        }),
      }),
      more: partial<NonNullable<Plug['more']>>({ part: async () => ({ bank: { home: async () => null } }) as never }),
    });
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug } as House}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
    expect(el.textContent).toContain(words);
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});
it('requires a separate yes and keeps the same request after an unknown reply', async () => {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const editPayday = vi.fn<NonNullable<Plug['editPayday']>>(async () => false);
  const draw = async (weekly: boolean, mode: 'practice' | 'test') => {
    const plan: PaydayPlan = { weekly, rule: null, bills: [rent], moves: [] };
    const plug: Partial<Plug> = { mode, payPlan: still({ is: 'known', value: plan, at: Date.now() }), editPayday };
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug } as House}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
  };
  const click = async (words: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  try {
    await draw(false, 'practice');
    expect(el.textContent).toBe('');
    await draw(true, 'test');
    expect(el.textContent).toBe('');
    await draw(true, 'practice');
    expect(el.textContent).toContain('Set aside, so it’s already out of');
    expect(el.textContent).not.toContain('Set my Friday');
    await click('Cancel bill');
    expect(editPayday).not.toHaveBeenCalled();
    await click('Confirm');
    await click('Confirm');
    expect(editPayday).toHaveBeenCalledTimes(2);
    expect(editPayday.mock.calls[0]).toEqual(editPayday.mock.calls[1]);
    expect(editPayday).toHaveBeenCalledWith({ kind: 'bill', action: 'cancel', id: 'r', name: 'Rent', amount: '50', dueAt: rent.dueAt });
    for (const [result, words] of [
      ['locked', 'security lock is on'],
      ['unread', 'couldn’t read the security lock'],
      ['frozen', 'until you unfreeze'],
    ] as const) {
      editPayday.mockResolvedValueOnce(result);
      await click('Confirm');
      expect(el.textContent).toContain(words);
      if (result !== 'frozen') expect(el.textContent).toContain('hasn’t been cancelled');
      await click('Cancel bill');
    }
    editPayday.mockResolvedValueOnce({ paid: 'payment-17' });
    await click('Confirm');
    expect(el.textContent).toContain('Already paid');
    expect(el.textContent).toContain('payment-17');
    expect(el.textContent).not.toContain('Saved.');
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});
it('reviews only what can leave now and never grows a signed amount as the limit moves', async () => {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const plan: PaydayPlan = {
    weekly: true,
    rule: { cap: '25', earnings: 'share', weekday: 'friday', nextRunAt: rent.dueAt },
    moves: [{ moveKey: 'week1', owner: 'a', source: 'rule', amount: '51', status: 'prepared', venueNonce: null }],
  };
  const signed = partial<MoneyReviewed>({
    preview: partial<MoneyPreview>({ amount: '23.05', fee: '1', arrives: '22.05' }),
    words: 'Move the reviewed amount',
    must: [],
  });
  const review = vi.fn(async () => signed);
  const send = vi.fn(async () => ({ result: 'accepted' as const, move: 'one' }));
  const move = (state: Move['state'], words: string) =>
    partial<Move>({
      id: 'one',
      state,
      payday: 'week1',
      from: { where: 'trading' },
      to: { where: 'spending' },
      amount: '23.05',
      arrives: '22.05',
      startedAt: Date.now(),
      endedAt: state === 'arrived' ? Date.now() : null,
      now: { where: 'on its way', words },
      problem: null,
    });
  const draw = async (most: string, moves: readonly Move[] = [], week = plan) => {
    const plug = Object.assign(
      partial<Plug>({
        mode: 'practice',
        money: partial<Money>({ review, send, moves: still({ is: 'known', value: moves, at: Date.now() }) }),
        payPlan: still({ is: 'known', value: week, at: Date.now() }),
        editPayday: vi.fn(),
      }),
      {
        spend: {
          trading: still({ is: 'known', value: { most, to: 'spending', words: null }, at: Date.now() }),
          mayLeave: (amount: string) => amount === '23.05',
        },
      },
    );
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
  };
  const press = async (words: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  try {
    // Catches: another move into Spending that takes the payday's place, its amount and its button.
    const other = move('moving', 'About a minute');
    delete other.payday;
    await draw('23.05', [other]);
    expect(el.textContent).not.toContain('On its way to Spending');
    expect(el.textContent).not.toContain('About a minute');
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toContain('Review payday');
    await draw('23.05');
    expect(el.textContent).toContain('Pay from a');
    await press('Review payday');
    expect(review).toHaveBeenCalledWith({ do: 'move', from: 'trading', to: 'spending', amount: '23.05', asset: 'USDC', payday: 'week1' });
    expect(send).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Fee included');
    expect(el.textContent).toContain('To Spending');
    expect(el.textContent).toContain('22.05');
    await draw('18');
    expect(el.textContent).not.toContain('Move to Spending');
    await draw('51');
    await press('Move to Spending');
    expect(send).toHaveBeenCalledWith(signed);
    expect(send).toHaveBeenCalledTimes(1);
    // Catches: "check Money" as the last word after a yes, a second line about the same move, and its end lost with the week it came from.
    await draw('51', [move('moving', 'About a minute')]);
    expect(el.textContent).toContain('On its way to Spending');
    expect(el.textContent).not.toContain('once you confirm');
    expect(el.textContent).not.toContain('Confirm to move funds from trading to Spending.');
    expect(el.textContent).toContain('About a minute');
    expect(el.textContent).not.toContain('This week’s payday');
    expect(el.textContent).not.toContain('Whether it is in Spending yet');
    await draw('51', [move('arrived', 'It is in Spending.')], { ...plan, moves: [] });
    expect(el.textContent).toContain('In Spending now');
    expect(el.textContent).toContain('22.05');
    await draw('51', [{ ...move('arrived', 'It is in Spending.'), startedAt: 1, endedAt: 2 }], { ...plan, moves: [] });
    expect(el.textContent).not.toContain('In Spending now');
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});
it('only calls the reserve released when the cancellation finished', () => {
  const queued = { ...rent, stage: 'cancelling' as const, releaseFrozen: true };
  expect(billWords(queued)).toContain('won’t be paid');
  expect(billWords(queued)).toContain('until your account is open again');
  expect(billWords({ ...rent, stage: 'cancelled' })).toBe('Cancelled. What was set aside is free again.');
});

it('shows a missing source and asks for confirmation before changing the signing wallet', async () => {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const editPayday = vi.fn(async () => true);
  const plan: PaydayPlan = {
    weekly: true,
    paydayUnread: true,
    paydayWallets: ['second'],
    rule: { weekday: 'friday', cap: '25', earnings: 'share', earningOwner: 'first', nextRunAt: rent.dueAt },
    moves: [],
  };
  const plug = partial<Plug>({ mode: 'practice', editPayday, payPlan: still({ is: 'known', value: plan, at: Date.now() }) });
  const press = async (words: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
    expect(el.textContent).toContain('Pay from first');
    expect(el.textContent).toContain('no longer available');
    await press('Pay from second');
    expect(editPayday).not.toHaveBeenCalled();
    await press('Confirm');
    expect(editPayday).toHaveBeenCalledWith({ kind: 'wallet', owner: 'second', cap: '25', weekday: 'friday', earnings: 'share' });
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});

it('reviews only the missed occurrence and confirms the choice once', async () => {
  const el = document.body.appendChild(document.createElement('div')),
    root = createRoot(el);
  const editPayday = vi.fn<NonNullable<Plug['editPayday']>>(async () => true);
  const plan: PaydayPlan = { weekly: true, rule: null, moves: [], bills: [{ ...rent, pause: '123' }] };
  const plug: Partial<Plug> = { mode: 'practice', payPlan: still({ is: 'known', value: plan, at: Date.now() }), editPayday };
  const click = async (words: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug } as House}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
    expect(el.textContent).toContain('Not paid: your account was frozen');
    await click('Pay now');
    await click('Back');
    await click('Take it back');
    expect(editPayday).not.toHaveBeenCalled();
    await click('Confirm');
    expect(editPayday).toHaveBeenCalledWith({
      kind: 'bill',
      action: 'release',
      id: rent.id,
      name: rent.name,
      amount: rent.amount,
      dueAt: rent.dueAt,
      pause: '123',
    });
    expect(editPayday).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    el.remove();
  }
});

it('keeps a question that is about to be answered while the bank is asked again, and sends nothing until it answers', async () => {
  const el = document.body.appendChild(document.createElement('div')),
    root = createRoot(el);
  const editPayday = vi.fn<NonNullable<Plug['editPayday']>>(async () => true);
  const value: PaydayPlan = { weekly: true, rule: null, moves: [], bills: [rent] };
  const draw = async (is: 'known' | 'old') =>
    act(async () =>
      root.render(
        <HouseIs.Provider
          value={partial<House>({
            plug: partial<Plug>({ mode: 'practice', editPayday, payPlan: still({ is, value, at: Date.now() }) }),
          })}
        >
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
  const button = (words: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === words);
  try {
    await draw('known');
    await act(async () => button('Cancel bill')!.click());
    await draw('old');
    expect(el.textContent).toContain('Cancel Rent, $50');
    expect(button('Confirm')).toBeUndefined();
    await act(async () => button('Checking…')!.click());
    expect(editPayday).not.toHaveBeenCalled();
    await draw('known');
    await act(async () => button('Confirm')!.click());
    expect(editPayday).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});

// Catches: a page full of bills somebody called off, over the one that is still to be paid.
it('keeps what was called off out of the way, and still there', async () => {
  const el = document.body.appendChild(document.createElement('div')),
    root = createRoot(el),
    bills = [rent, { ...rent, id: 'old', name: 'Old gym', stage: 'cancelled' as const }],
    plan: PaydayPlan = { weekly: true, rule: null, moves: [], bills },
    plug: Partial<Plug> = { mode: 'practice', payPlan: still({ is: 'known', value: plan, at: Date.now() }), editPayday: vi.fn() };
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug } as House}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
    const off = el.querySelector('details.pd-off')!;
    expect(off.querySelector('summary')!.textContent).toBe('1 cancelled');
    expect(off.textContent).toContain('Old gym');
    expect(off.textContent).not.toContain(rent.name);
    expect(off.hasAttribute('open')).toBe(false);
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});
