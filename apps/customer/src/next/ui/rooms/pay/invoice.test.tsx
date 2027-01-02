// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { BankHome, BankOrder, BankPart, BankPlan } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { Invoice } from './invoice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../glass/hold.tsx', () => ({
  Hold: ({ go, off, children }: { go(): void; off: boolean; children: ReactNode }) => (
    <button type="button" disabled={off} onClick={go}>
      {children}
    </button>
  ),
}));

const partial = <T,>(some: Partial<T>): T => some as T;
/** A house where nothing is known of the account yet. */
const bare = partial<House['plug']>({ account: still({ is: 'loading' }), positions: still({ is: 'loading' }) });
const directory: BankHome['directory'] = [
  { name: 'Test Apartment', account: '0000000001', country: 'US', bank: '000000000', currency: 'USD' },
];

it.each(['directory', 'history', 'unavailable'])(
  'a direct invoice link waits for the bank %s and keeps receipts readable',
  async (missing) => {
    const home: BankHome = {
      directory: missing === 'directory' ? [] : directory,
      unavailable: missing === 'unavailable',
      invoices: missing === 'history' ? undefined : [],
      payees: [],
      receiving: null,
      orders: [
        {
          id: 'transfer',
          plan: 'old',
          payee: 'apartment',
          number: '1',
          reference: 'WATER-9',
          minor: '16000',
          fee: '0',
          debit: '16000',
          currency: 'USD',
          cadence: 'once',
          times: '1',
          dueMs: '1893456000000',
          stage: 'arrived',
        },
      ],
    };
    const bank: Partial<BankPart> = { home: async () => home, save: vi.fn(), schedule: vi.fn() };
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const show = async (id: string) =>
      act(async () =>
        root.render(
          <HouseIs.Provider value={{ plug: bare } as House}>
            <Invoice id={id} engine={{ bank } as PayPart} back={() => undefined} />
          </HouseIs.Provider>,
        ),
      );
    try {
      await show('new');
      expect(host.textContent).toContain('Invoice payments are unavailable right now.');
      expect(host.querySelector('textarea, input[type="file"]')).toBeNull();
      expect(host.textContent).not.toContain('Check account with bank');
      await show('old');
      expect(host.textContent).toContain('Invoice WATER-9');
      if (home.unavailable) expect(host.textContent).toContain('The bank is unavailable');
      expect(host.textContent).not.toContain('Invoice payments are unavailable');
      await show('new');
      home.unavailable = false;
      home.directory = directory;
      home.invoices = [];
      const retry = [...host.querySelectorAll('button')].find((node) => node.textContent === 'Check again');
      await act(async () => retry!.click());
      expect(host.querySelector('textarea')).not.toBeNull();
      expect(bank.save).not.toHaveBeenCalled();
      expect(bank.schedule).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  },
);

// Catches: a bill that can still be held, from Spending or for its due day, while payments are paused for everybody.
it.each(['now', 'later'])('holds no bill while payments are paused for everybody: %s', async (when) => {
  const bank: Partial<BankPart> = {
    home: async () => ({ directory, payees: [], invoices: [], orders: [], receiving: null }),
    save: async () => ({ match: 'exact', id: 'apartment' }),
    quote: async (payee, minor) => ({
      ...{ payee, minor, fee: '0', debit: minor, currency: 'USD' },
      preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '200', dayLeft: '1000' },
    }),
    schedule: vi.fn(),
  };
  const now = still({ is: 'known' as const, at: 1, value: { most: '500', off: 'Paused.', links: false, halted: true as const } }),
    plug = { ...bare, pay: partial<NonNullable<House['plug']['pay']>>({ now }) },
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    button = (label: string) => [...host.querySelectorAll('button')].find((node) => node.textContent === label)!;
  await act(async () =>
    root.render(
      <HouseIs.Provider value={{ plug } as House}>
        <Invoice id="new" engine={{ bank } as PayPart} back={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  const box = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      box,
      'From: Test Apartment\nAccount: 0000000001\nTotal: USD 160.00\nDue: 2099-01-15\nReference: WATER-9',
    );
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Check account with bank').click());
  if (when === 'later') await act(async () => button('Set aside until due day').click());
  expect(host.textContent).toContain('Payments are paused for everybody right now.');
  expect(button(when === 'now' ? 'Hold to pay' : 'Hold to set aside').disabled).toBe(true);
  act(() => root.unmount());
  host.remove();
});

// Catches: "$1200.00" on the page where a bill is checked, beside a balance that reads "$2,714.95".
it.each([
  ['free', undefined, 'Leaves now'],
  ['short', '10000', 'You have $1,100.00 free.'],
])('writes the thousands of a bill apart: %s', async (_, missing, says) => {
  const bank: Partial<BankPart> = {
      home: async () => ({ directory, payees: [], invoices: [], orders: [], receiving: null }),
      save: async () => ({ match: 'exact', id: 'apartment' }),
      quote: async (payee, minor) => ({
        ...{ payee, minor, fee: '0', debit: minor, currency: 'USD' },
        preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '5000', dayLeft: '5000', ...(missing ? { missing } : {}) },
      }),
    },
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug: bare } as House}>
          <Invoice id="new" engine={{ bank } as PayPart} back={() => undefined} />
        </HouseIs.Provider>,
      ),
    );
    const box = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        box,
        'From: Test Apartment\nAccount: 0000000001\nTotal: USD 1200.00\nDue: 2099-01-15\nReference: WATER-9',
      );
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => [...host.querySelectorAll('button')].find((node) => node.textContent === 'Check account with bank')!.click());
    expect(host.querySelector('.rk-sum')?.textContent).toBe('$1,200.00');
    expect(host.textContent).toContain('$1,200.00 for invoice WATER-9');
    expect(host.textContent).toContain(says);
    expect(host.querySelector('.inv-payee')?.parentElement?.textContent).not.toMatch(/\$\d{4}/);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

// Catches: an account number in a box of one line, where a phone cuts its end off, and a line break that gets into it.
it('gives the account as many lines as it needs', async () => {
  const bank: Partial<BankPart> = { home: async () => ({ directory, payees: [], invoices: [], orders: [], receiving: null }) },
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    type = async (box: HTMLTextAreaElement, text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    account = () =>
      [...host.querySelectorAll('label')]
        .find((l) => l.textContent?.startsWith('Account or IBAN'))!
        .querySelector<HTMLTextAreaElement>('textarea');
  await act(async () =>
    root.render(
      <HouseIs.Provider value={{ plug: bare } as House}>
        <Invoice id="new" engine={{ bank } as PayPart} back={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  await type(host.querySelector('textarea')!, 'IBAN: DE89370400440532013000');
  expect(account()?.value).toBe('DE89370400440532013000');
  await type(account()!, 'MT84MALT011000012345\nMTLCAST001S');
  expect(account()?.value).toBe('MT84MALT011000012345MTLCAST001S');
  expect(account()?.parentElement?.dataset.text).toBe('MT84MALT011000012345MTLCAST001S');
  act(() => root.unmount());
  host.remove();
});

it.each(['now', 'later'])('keeps the review after a refused invoice for %s without promising a transfer', async (when) => {
  const original = 'From: Test Apartment\nAccount: 0000000001\nTotal: USD 160.00\nDue: 2099-01-15\nReference: WATER-9';
  const words = when === 'now' ? 'You have $151.00 free. Nothing was sent.' : 'This is over the limit. Nothing was sent.';
  const schedule = vi.fn(async (_plan: BankPlan) => {
    throw Object.assign(new Error(words), { name: 'BankRefusal' });
  });
  const bank: Partial<BankPart> = {
    home: async () => ({
      directory,
      payees: [],
      invoices: [],
      orders: [],
      receiving: null,
    }),
    save: async () => ({ match: 'exact', id: 'apartment' }),
    quote: async (payee, minor) => ({
      payee,
      minor,
      fee: '0',
      debit: minor,
      currency: 'USD',
      preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '200', dayLeft: '1000' },
    }),
    schedule,
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const press = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((node) => node.textContent === label);
    if (!button || button.disabled) throw new Error(label);
    await act(async () => button.click());
  };
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug: bare } as House}>
          <Invoice id="new" engine={{ bank } as PayPart} back={() => undefined} />
        </HouseIs.Provider>,
      ),
    );
    const box = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, original);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Check account with bank');
    if (when === 'later') await press('Set aside until due day');
    const button = when === 'now' ? 'Hold to pay' : 'Hold to set aside';
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000);
    try {
      await press(button);
    } finally {
      clock.mockRestore();
    }
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(words);
    expect(host.textContent).toContain('Check the transfer');
    expect(host.querySelector('textarea')?.value).toBe(original);
    expect(host.textContent).not.toContain('Leaves ');
    expect(host.textContent).not.toContain('$1 =');
    await press('Check account with bank');
    expect(host.textContent).toContain(button);
    expect(schedule).toHaveBeenCalledTimes(1);
    const [plan] = schedule.mock.calls[0]!;
    expect(plan.invoiceDueDay).toBe('2099-01-15');
    if (when === 'later') expect(plan.firstMs).toBe(String(new Date('2099-01-15T00:00:00').getTime()));
    else expect(plan.firstMs).toBe('now');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
// Catches: "Leaves tomorrow. This is a new recipient." under a payment that a freeze held back and that only they can send now.
it('names no day for a payment that was missed in a freeze', async () => {
  const at = Date.now(),
    order: BankHome['orders'][number] = {
      id: 'o',
      plan: 'one',
      payee: 'p',
      minor: '300000',
      debit: '300000',
      currency: 'USD',
      fee: '0',
      cadence: 'once',
      times: '1',
      number: '1',
      reference: 'INV-1',
      stage: 'reserved',
      dueMs: String(at - 60_000),
      leavesMs: String(at + 86_400_000),
    };
  for (const [pause, says] of [
    [undefined, true],
    [String(at), false],
  ] as const) {
    const host = document.body.appendChild(document.createElement('div')),
      root = createRoot(host),
      home: BankHome = {
        directory,
        invoices: [],
        payees: [{ id: 'p', name: 'Test Apartment', country: 'US', tail: '0001', currency: 'USD' }],
        receiving: null,
        orders: [{ ...order, pause }],
      },
      bank: Partial<BankPart> = { home: async () => home };
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug: bare } as House}>
          <Invoice engine={{ bank } as PayPart} id="one" back={() => {}} />
        </HouseIs.Provider>,
      ),
    );
    expect(host.textContent.includes('New recipient or larger amount, so it can leave')).toBe(says);
    expect(host.textContent.includes('Not paid: your account was frozen.')).toBe(!says);
    act(() => root.unmount());
    host.remove();
  }
});

// Catches: a message about a missed rent that opens another month or nothing, and a receipt that offers to pay while it may have left.
it('opens the one month that didn’t go out, and says where its money is and whether the next one comes', async () => {
  const monthly = { day: '31', timeZone: 'UTC', stopped: false, nextMs: '1803805200000' };
  const january: BankOrder = {
    id: 'jan',
    plan: 'jan',
    payee: 'apartment',
    number: '1',
    billLabel: 'Rent',
    minor: '120000',
    debit: '120000',
    fee: '0',
    currency: 'USD',
    cadence: 'monthly',
    times: 'ongoing',
    dueMs: '1801386000000',
    monthly,
    stage: 'cancelled',
    expired: true,
  };
  const february: BankOrder = {
    ...january,
    id: 'feb',
    number: '2',
    dueMs: '1803805200000',
    stage: 'reserved',
    expired: undefined,
    monthly: { ...monthly, nextMs: '1806483600000' },
  };
  const home: BankHome = {
    directory,
    invoices: [],
    receiving: null,
    payees: [{ id: 'apartment', name: 'Test Apartment', country: 'US', currency: 'USD', tail: '0001' }],
    orders: [february, january],
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const show = async (id: string) =>
    act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug: bare } as House}>
          <Invoice key={id} id={id} engine={{ bank: { home: async () => home } as Partial<BankPart> } as PayPart} back={() => undefined} />
        </HouseIs.Provider>,
      ),
    );
  try {
    await show('jan');
    expect(host.textContent).toContain('Rent');
    expect(host.textContent).toContain('$1,200.00');
    expect(host.textContent).toMatch(/Scheduled for .*31.*Jan/);
    expect(host.textContent).toContain('It didn’t go out in time. What was set aside is free again.');
    expect(host.textContent).toMatch(/The next month stays scheduled, for .*28.*Feb/);
    expect(host.textContent).toContain('Before you pay it now, check that it wasn’t paid another way.');
    // While it may have left, the same address only says that it is being checked.
    home.orders = [february, { ...january, stage: 'review', expired: undefined }];
    await show('feb');
    await show('jan');
    expect(host.textContent).toContain('Don’t pay again.');
    expect(host.textContent).not.toContain('Before you pay it now');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
