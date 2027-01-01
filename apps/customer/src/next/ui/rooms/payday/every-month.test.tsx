// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shownZone } from '../../../../shared/time.ts';
import type { BankHome, BankOrder, BankPart, BankPlan } from '../../../plug/rooms/bank.ts';
import { BankLine, BillAccount } from './bill-account.tsx';
import { againOf } from './named-bill.ts';
import { billZone, monthLater } from './monthly.ts';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (iso: string) => String(Date.parse(iso));
const now = Date.parse('2027-01-20T12:00:00Z');
const home: BankHome = {
  monthlyBills: true,
  payees: [{ id: 'us', name: 'Test Apartment', country: 'US', currency: 'USD', tail: '0001' }],
  orders: [],
  invoices: [],
  receiving: null,
  directory: [{ name: 'Test Apartment', country: 'US', bank: '000000000', account: '0000000001', currency: 'USD' }],
};
const january: BankOrder = {
  id: 'jan',
  plan: 'rent',
  payee: 'us',
  minor: '1500',
  debit: '1500',
  currency: 'USD',
  fee: '0',
  cadence: 'monthly',
  times: 'ongoing',
  number: '1',
  billLabel: 'Rent',
  dueMs: at('2027-01-31T09:00:00Z'),
  monthly: { day: '31', timeZone: 'UTC', stopped: false, nextMs: at('2027-02-28T09:00:00Z') },
  stage: 'reserved',
};
let root: Root;
beforeEach(() => void vi.setSystemTime(now));
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  document.body.replaceChildren();
});
const tools = (el: HTMLElement) => {
  const button = (words: string) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(words));
  const field = (words: string) =>
    [...el.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(words))!.querySelector('input')!;
  return {
    el,
    button,
    press: (words: string) => act(async () => button(words)!.click()),
    type: (words: string, value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(words), value);
        field(words).dispatchEvent(new Event('input', { bubbles: true }));
      }),
    field,
  };
};
async function form(bank: Partial<BankPart>, of: BankHome = home) {
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () =>
    root.render(
      <BillAccount
        desk={{ bank: bank as BankPart, home: of, open: true }}
        seed={{ label: '', amount: '', day: '' }}
        listed={[]}
        blocked={false}
        refresh={async () => {}}
      />,
    ),
  );
  return tools(el);
}
async function line(
  order: BankOrder,
  bank: Partial<BankPart>,
  { frozen = false, orders = [order] }: { frozen?: boolean; orders?: BankOrder[] } = {},
) {
  const el = document.body.appendChild(document.createElement('div')),
    refresh = vi.fn(async () => {});
  root = createRoot(el);
  await act(async () =>
    root.render(
      <BankLine
        order={order}
        desk={{ bank: bank as BankPart, home: { ...home, orders }, open: false }}
        refresh={refresh}
        frozen={frozen}
      />,
    ),
  );
  return { ...tools(el), refresh };
}
const fill = async (f: Awaited<ReturnType<typeof form>>, amount = '15.00') => {
  for (const [name, value] of [
    ['Bill name', 'Rent'],
    ['Recipient name', 'Test Apartment'],
    ['Account or IBAN', '0000000001'],
    ['Bank code', '000000000'],
    ['Amount with currency', 'USD ' + amount],
    ['Due date', '2027-01-31'],
  ] as const)
    await f.type(name, value);
};
// Catches: a yes to one month that turns out to be a yes to all of them, or the other way round.
it('offers every month only where the bank takes it, and once is what stands there', async () => {
  const f = await form({}, { ...home, monthlyBills: false });
  expect(f.button('Every month')).toBeUndefined();
  await act(async () => root.unmount());
  const g = await form({});
  expect(g.button('Once')!.getAttribute('aria-pressed')).toBe('true');
  await g.press('Every month');
  expect(g.button('Every month')!.getAttribute('aria-pressed')).toBe('true');
  expect(g.field('Due time').value).toBe('09:00');
});
it('shows the first and the next date with the exact amount before the yes, and sends just that', async () => {
  const quote: Awaited<ReturnType<BankPart['quote']>> = {
      payee: 'us',
      currency: 'USD',
      minor: '1500',
      debit: '1500',
      fee: '0',
      preview: { atMs: String(now), perDollar: '1', dayLeft: '500000', nowLeft: '100000' },
    },
    sent: BankPlan[] = [];
  const f = await form({
    save: vi.fn(async () => ({ match: 'exact' as const, id: 'us' })),
    quote: vi.fn(async () => quote),
    schedule: vi.fn(async (plan: BankPlan) => {
      sent.push(plan);
      return { ...january, id: plan.id, plan: plan.id, monthly: { ...january.monthly!, nextMs: plan.nextMs! } };
    }),
  });
  await fill(f);
  await f.press('Every month');
  expect(f.el.textContent).toContain('On the 31st, or the last day of shorter months');
  await f.press('Review bill');
  const rows = [...f.el.querySelectorAll('.pd-months > div')].map((d) => d.textContent);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatch(/^First.*31.*\$15\.00$/);
  expect(rows[1]).toMatch(/^Then.*28.*\$15\.00$/);
  expect(f.button('Hold to pay it every month')).toBeDefined();
  expect(sent).toEqual([]);
  await act(async () => {
    f.button('Hold to pay it every month')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 4000 });
  });
  const first = Number(sent[0]!.firstMs);
  expect(sent[0]).toMatchObject({
    cadence: 'monthly',
    times: 'ongoing',
    source: 'bill',
    debit: '1500',
    billLabel: 'Rent',
    timeZone: billZone(shownZone()),
  });
  expect(sent[0]!.nextMs).toBe(String(monthLater(first, billZone(shownZone()))));
});
it('refuses another currency for every month, in words', async () => {
  const f = await form(
    {},
    {
      ...home,
      directory: [{ name: 'Test Cottage', country: 'GB', bank: '000000', account: '00000001', currency: 'GBP' }],
    },
  );
  for (const [name, value] of [
    ['Bill name', 'Rent'],
    ['Recipient name', 'Test Cottage'],
    ['Account or IBAN', '00000001'],
    ['Bank code', '000000'],
    ['Amount with currency', 'GBP 15.00'],
    ['Due date', '2027-01-31'],
  ] as const)
    await f.type(name, value);
  await f.press('Every month');
  expect(f.el.textContent).toContain('Every month works for bills in US dollars.');
});
it('leaves out one month after a second press, by its own number, and says when the next one comes', async () => {
  const skipMonth = vi.fn(async () => [{ ...january, stage: 'cancelling' as const }]);
  const f = await line(january, { skipMonth });
  expect(f.el.textContent).toMatch(/Every month\. This one is for .*31.*, the one after for .*28/);
  await f.press('Skip this month');
  expect(skipMonth).not.toHaveBeenCalled();
  expect(f.el.textContent).toContain('We’ll put the money back in Spending once the cancellation is confirmed.');
  expect(f.el.textContent).toMatch(/The one for .*28.* still comes\./);
  await f.press('Skip ');
  expect(skipMonth).toHaveBeenCalledExactlyOnceWith('rent', 'jan');
  expect(f.refresh).toHaveBeenCalled();
});
// Catches: somebody abroad who leaves out January and reads "31 Dec" on the button.
it('names the month as the bill counts it, also for whoever reads it from another day', async () => {
  const early = {
    ...january,
    dueMs: at('2027-01-31T16:10:00Z'),
    monthly: { day: '1', timeZone: 'Asia/Makassar', stopped: false, nextMs: at('2027-02-28T16:10:00Z') },
  };
  const f = await line(early, { skipMonth: vi.fn() });
  expect(f.el.textContent).toMatch(/This one is for .*Feb.*, the one after for .*Mar/);
  if (shownZone() === 'UTC') expect(f.el.textContent).toContain('The days are those in Makassar.');
  await f.press('Skip this month');
  expect(f.button('Skip ')!.textContent).toMatch(/Feb/);
});
it('stops all of them, also while the account is frozen and the bank takes no new bills', async () => {
  const cancel = vi.fn(async () => [
    { ...january, stage: 'cancelled' as const, monthly: { ...january.monthly!, stopped: true, nextMs: null } },
  ]);
  const f = await line(january, { cancel, skipMonth: vi.fn() }, { frozen: true });
  await f.press('Stop monthly bill');
  expect(f.el.textContent).toContain('once your account is open and the cancellation is confirmed');
  expect(f.el.textContent).toContain('What has left already isn’t taken back.');
  await f.press('Keep it');
  expect(cancel).not.toHaveBeenCalled();
  await f.press('Stop monthly bill');
  await f.press('Stop it');
  expect(cancel).toHaveBeenCalledExactlyOnceWith('rent');
});
// Catches: "stopped" on a page whose next payment still leaves.
it('never calls it stopped while the bank still has it', async () => {
  const f = await line(january, { cancel: vi.fn(async () => [january]) });
  await f.press('Stop monthly bill');
  await f.press('Stop it');
  expect(f.el.querySelector('[role=alert]')!.textContent).toContain('It isn’t stopped yet.');
  expect(f.el.textContent).not.toContain('Nothing more leaves');
});
const stoppedMonth = { ...january.monthly!, stopped: true, nextMs: null };
it.each(['submitting', 'review', 'accepted', 'on_way', 'cancelling'] as const)(
  'only promises to stop future months when the payment is %s at the bank',
  async (stage) => {
    const order: BankOrder = { ...january, monthly: stoppedMonth, stage, wait: stage === 'cancelling' ? { reason: 'bank' } : undefined };
    const f = await line(order, {});
    expect(f.el.textContent).toContain('Every month, stopped. No future months will leave.');
    expect(f.el.textContent).not.toContain('Nothing more leaves.');
  },
);
it('keeps the warning when the newest month was cancelled while the previous one is still on its way', async () => {
  const current = { ...january, monthly: stoppedMonth, stage: 'on_way' as const };
  const next = { ...current, id: 'feb', number: '2', dueMs: january.monthly!.nextMs!, stage: 'cancelled' as const };
  const f = await line(next, {}, { orders: [next, current] });
  expect(f.el.textContent).toContain('Every month, stopped. No future months will leave.');
});
it('keeps the ordinary stop wording for an unsent cancellation even when another plan is in flight', async () => {
  const order = { ...january, monthly: stoppedMonth, stage: 'cancelling' as const };
  const f = await line(order, {}, { orders: [order, { ...order, id: 'other', plan: 'other', stage: 'accepted' }] });
  expect(f.el.textContent).toContain('Every month, stopped. Nothing more leaves.');
});
// Catches: "skipped" on a month that nobody skipped.
it('says that a month didn’t go out where its time ran out, and keeps the next one', async () => {
  const f = await line({ ...january, stage: 'cancelled', expired: true }, {});
  expect(f.el.textContent).toMatch(/This month didn’t go out\. The next one is for .*28.*Feb/);
  expect(f.el.textContent).toContain('What was set aside is back in Spending.');
  expect(f.el.textContent).not.toContain('skipped');
});
it('keeps the ways to change it on the newest month alone, and none once it is stopped', async () => {
  const february = { ...january, id: 'feb', number: '2', dueMs: at('2027-02-28T09:00:00Z') };
  const f = await line(january, {}, { orders: [january, february] });
  expect(f.button('Skip this month')).toBeUndefined();
  expect(f.button('Stop monthly bill')).toBeUndefined();
  act(() => root.unmount());
  const g = await line({ ...january, stage: 'arrived', monthly: { ...january.monthly!, stopped: true, nextMs: null } }, {});
  expect(g.el.textContent).toContain('Every month, stopped. Nothing more leaves.');
  expect(g.button('Stop monthly bill')).toBeUndefined();
  act(() => root.unmount());
  const stopped = { ...january.monthly!, stopped: true, nextMs: null },
    old = { ...january, stage: 'cancelled' as const, monthly: stopped },
    h = await line(old, {}, { orders: [old, { ...february, stage: 'cancelled', monthly: stopped }] });
  expect(h.el.textContent).not.toContain('Every month, stopped.');
});
it('doesn’t ask to set aside by hand what comes by itself', () => {
  const paid = { ...january, stage: 'arrived' as const };
  expect(againOf(paid, 'Rent', now)).toBeNull();
  expect(againOf({ ...paid, monthly: { ...january.monthly!, stopped: true, nextMs: null } }, 'Rent', now)).not.toBeNull();
});

it('shows the shortfall before confirming a monthly bill', async () => {
  const f = await form({
    save: async () => ({ match: 'exact', id: 'us' }),
    quote: async () => ({
      payee: 'us',
      currency: 'USD',
      minor: '1500',
      debit: '1500',
      fee: '0',
      preview: { atMs: String(now), perDollar: '1', dayLeft: '500000', nowLeft: '100000', missing: '201' },
    }),
  });
  await fill(f);
  await f.press('Every month');
  await f.press('Review bill');
  expect(f.el.textContent).toContain('Spending is $2.01 short. The first bill waits for the full amount.');
  expect(f.el.textContent).not.toContain('is set aside now');
});

it.each(['arrived', 'cancelled'] as const)('keeps one stop button on skipped February after January was %s', async (stage) => {
  const first = { ...january, stage };
  const skipped = {
    ...january,
    id: 'feb',
    number: '2',
    dueMs: january.monthly!.nextMs!,
    monthly: { ...january.monthly!, nextMs: at('2027-03-31T09:00:00Z') },
    stage: 'cancelled' as const,
  };
  const orders = [skipped, first];
  const jan = await line(first, {}, { orders });
  expect(jan.el.textContent).not.toContain('the one after');
  expect(jan.button('Stop monthly bill')).toBeUndefined();
  act(() => root.unmount());
  const cancel = vi.fn(async () => []);
  const feb = await line(skipped, { cancel, skipMonth: vi.fn() }, { orders });
  expect(feb.el.textContent).not.toContain('the one after');
  expect(feb.el.textContent).toMatch(/This month was skipped\. The next one is for .*31.*Mar/);
  expect(feb.button('Skip this month')).toBeUndefined();
  await feb.press('Stop monthly bill');
  await feb.press('Stop it');
  expect(cancel).toHaveBeenCalledExactlyOnceWith('rent');
});
