// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { PayNow } from '../../../plug/pay.ts';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { Invoice } from './invoice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../glass/hold.tsx', () => ({
  Hold: ({ go, off, children }: { go(): void; off: boolean; children: ReactNode }) => (
    <button type="button" className="holds" disabled={off} onClick={go}>
      {children}
    </button>
  ),
}));
const partial = <T,>(some: Partial<T>): T => some as T;
const PARTNER = `0x${'33'.repeat(20)}`;
const BILL = 'From: Test Apartment\nAccount: 0000000001\nTotal: USD 160.00\nDue: 2099-01-15\nReference: WATER-9';
const order = (plan: string, stage: BankOrder['stage']): BankOrder => ({
  ...{ id: plan, plan, payee: 'flat', number: '1', reference: 'WATER-9', minor: '16000', fee: '0', debit: '16000', currency: 'USD' },
  ...{ cadence: 'once', times: '1', dueMs: String(Date.now()), stage, fromWallet: true },
});
const leaveAsked = vi.fn();
/** The page with this bill on it, checked by the bank. `orders`: what the bank lists, and a test may add to it. */
async function open(
  has: string,
  bank: Partial<BankPart> = {},
  home: Partial<BankHome> = {},
  now: Partial<PayNow> = {},
  bill = BILL,
  id = 'new',
) {
  const orders: BankOrder[] = [],
    book = partial<BankPart>({
      home: async () => ({
        ...{ directory: [{ name: 'Test Apartment', account: '0000000001', country: 'US', bank: '000000000', currency: 'USD' }] },
        ...{
          payees: [{ id: 'flat', name: 'Test Apartment', country: 'US', tail: '0001', currency: 'USD' }],
          invoices: [],
          receiving: null,
        },
        ...{ orders, ...home },
      }),
      savedPart: async () => null,
      save: async () => ({ match: 'exact', id: 'flat' }),
      quote: async (payee, minor) => ({
        ...{ payee, minor, fee: '0', debit: minor, currency: 'USD' },
        preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '1000', dayLeft: '5000', missing: '16000', wallet: PARTNER },
      }),
      ...bank,
    }),
    plug = partial<House['plug']>({
      ...{ account: still({ is: 'loading' }), positions: still({ is: 'loading' }) },
      // Every other place has enough, so whether it is offered is only the bill's own question.
      money: partial<NonNullable<House['plug']['money']>>({
        moves: still({ is: 'known', at: 0, value: [] }),
        preview: () => ({ ...partial<ReturnType<NonNullable<House['plug']['money']>['preview']>>({ fee: '0' }), problems: [] }),
      }),
      pay: partial<NonNullable<House['plug']['pay']>>({
        leaveAsked,
        now: still({ is: 'known', at: 0, value: partial<PayNow>({ most: has, off: null, ...now }) }),
      }),
    }),
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent.startsWith(label));
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Invoice id={id} engine={partial<PayPart>({ bank: book })} back={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  const box = host.querySelector('textarea');
  if (box)
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, bill);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
  if (bill) await act(async () => button('Check account with bank')!.click());
  return {
    ...{ host, button, orders },
    hold: () => host.querySelector<HTMLButtonElement>('.holds')!,
    end: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

// Catches: a bill that somebody without Spending can't pay, one signed for another account, and "paid" before the bank says so.
it('pays a bill from the wallet of somebody who has no Spending, for exactly what the page says', async () => {
  const schedule = vi.fn<BankPart['schedule']>(),
    fromWallet = vi.fn<BankPart['fromWallet']>(async ({ id }) => void page.orders.push(order(id, 'submitting'))),
    page = await open('200', { fromWallet, schedule }, { onlyWallet: true });
  expect(page.host.textContent).toContain('Your wallet has $200.00 now, $40.00 after');
  expect(page.button('Set aside until due day')).toBeUndefined();
  expect(page.host.textContent).not.toMatch(/Spending|missing/);
  await act(async () => page.hold().click());
  const [plan, read] = fromWallet.mock.calls[0]!;
  expect(plan).toMatchObject({ payee: 'flat', minor: '16000', debit: '16000', reference: 'WATER-9', firstMs: 'now', source: 'new' });
  expect(read).toEqual({ shop: 'Test Apartment', ours: '0', partner: PARTNER, bill: { country: 'US', tail: '0001' } });
  expect(schedule).not.toHaveBeenCalled();
  expect(page.host.textContent).toContain('Set aside for them. Waiting for confirmation that it arrived.');
  expect(page.host.textContent).toContain('From your wallet · $160.00');
  expect(page.host.textContent).not.toMatch(/Arrived|Cancel payment/);
  page.end();
});

// Catches: a bill that stays taken because the wallet said no, and a second payment of it while the first one can still go.
it.each(['called off', 'not reached'])('pays after the wallet declined once, with the first one %s', async (first) => {
  const no = Object.assign(new Error('Rejected in your wallet. Nothing was sent.'), { name: 'BankRefusal' }),
    fromWallet = vi.fn<BankPart['fromWallet']>(async ({ id }) => {
      page.orders.splice(0, 1, order(id, first === 'called off' ? 'cancelled' : 'waiting'));
      throw no;
    }),
    page = await open('200', { fromWallet });
  await act(async () => page.hold().click());
  expect(page.host.querySelector('[role=alert]')?.textContent).toBe(no.message);
  await act(async () => page.hold().click());
  const [one, two] = fromWallet.mock.calls.map(([plan]) => plan);
  if (first === 'called off') expect(two!.id).not.toBe(one!.id);
  else expect(two).toEqual(one);
  page.end();
});

it('says what keeps a bill from leaving the wallet', async () => {
  for (const [has, now, why] of [
    ['100', {}, 'Your wallet is $60.00 short.'],
    ['200', { stopped: true }, 'You stopped payments from your wallet'],
    ['200', { brought: 'MetaMask', cant: 'MetaMask is a smart account.' }, 'MetaMask is a smart account.'],
    ['200', { today: { left: '90', more: null } }, 'Your limit lets $90.00 go now.'],
  ] as const) {
    const page = await open(has, {}, {}, now);
    expect(page.host.textContent).toContain(why);
    expect(page.hold().disabled).toBe(true);
    page.end();
  }
});

// Catches: "Only $0.34 more can leave Spending right now" to somebody with all their dollars in the wallet, when it is the wallet's limit that stops the bill.
it('names the wallet and its limit to somebody with nothing in Spending', async () => {
  const quote: BankPart['quote'] = async (payee, minor) => ({
      ...{ payee, minor, fee: '0', debit: minor, currency: 'USD' },
      preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '90', dayLeft: '90', wallet: PARTNER },
    }),
    page = await open('200', { quote }, {}, { today: { left: '90', more: null } });
  expect(page.host.querySelector('[role=radio][aria-checked=true]')?.textContent).toMatch(/^Your wallet/);
  expect(page.host.textContent).toContain('Your limit lets $90.00 go now.');
  expect(page.host.textContent).not.toContain('can leave Spending');
  expect(page.hold().disabled).toBe(true);
  page.end();
});

// Catches: "Bring $60 from Spending first" under a limit that would stop the bill all the same.
it('offers to bring what is missing only where the bill can be paid after it', async () => {
  for (const [now, offers] of [
    [{}, true],
    [{ today: { left: '90', more: null } }, false],
    [{ today: { left: '160', more: null } }, true],
    [{ stopped: true }, false],
    [{ brought: 'MetaMask' }, true],
    // What leaves trading lands in there, costs $1, and is of no use where that one can’t pay.
    [{ brought: 'MetaMask', cant: 'It can’t.' }, false],
    [{ saved: '70', most: '170', beside: true }, false],
  ] as const) {
    const page = await open('100', {}, { onlyWallet: true }, now);
    expect(!!page.button('Bring $60 from Spending first'), JSON.stringify(now)).toBe(offers);
    page.end();
  }
});

// Catches: an invoice without a due day that can't be paid at all. The square code on a European one never carries a day.
it('pays an invoice without a due day now, and offers no later day for it', async () => {
  const fromWallet = vi.fn<BankPart['fromWallet']>(async ({ id }) => void page.orders.push(order(id, 'submitting'))),
    page = await open('200', { fromWallet }, {}, {}, BILL.replace(/Due: .*\n/, ''));
  expect(page.host.textContent).not.toMatch(/Due |Invalid/);
  expect(page.button('Set aside until due day')).toBeUndefined();
  await act(async () => page.hold().click());
  expect(fromWallet.mock.calls[0]![0]).toMatchObject({ reference: 'WATER-9', firstMs: 'now' });
  expect(fromWallet.mock.calls[0]![0]).not.toHaveProperty('invoiceDueDay');
  page.end();
});

// Catches: a receipt that says the wallet paid a bill of which a part came out of savings, or says so before anybody could look.
it('names on the receipt what came out of savings, and only the sum while that can’t be read', async () => {
  const before = { orders: [{ ...order('one', 'arrived'), dueMs: String(Date.now() - 60_000) }] };
  for (const [savedPart, says, never] of [
    [async () => '10.55', ['From your wallet · $149.45', 'From savings · $10.55'], /· \$160\.00/],
    [async () => null, ['From your wallet · $160.00'], /From savings/],
    [async () => Promise.reject(new Error('unread')), ['Total · $160.00'], /From (your wallet|savings)/],
  ] as const) {
    const page = await open('200', { savedPart }, before, {}, ''),
      receipt = page.host.querySelector('.inv-block[role=status]')!.textContent;
    for (const words of says) expect(receipt).toContain(words);
    expect(receipt).not.toMatch(never);
    page.end();
  }
});

// Catches: savings that are empty after a bill which took $10.55 out of them, with no word of it before the yes.
it('says before the hold what savings move to the wallet right after it, and nothing where they move nothing', async () => {
  const bill = BILL.replace('160.00', '110.55'),
    quote: BankPart['quote'] = async (payee, minor) => ({
      ...{ payee, minor, fee: '0', debit: minor, currency: 'USD' },
      preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '1000', dayLeft: '5000', missing: '11055', wallet: PARTNER },
    }),
    keeps = { to: '100', least: '10' };
  for (const [most, saved, refills, moves] of [
    // All that is left in savings, because it is less than they keep in the wallet.
    ['152.24', '52.24', keeps, '$41.69'],
    // The whole of what they keep, and the rest goes on earning.
    ['600', '500', keeps, '$100.00'],
    // Less than savings ever move by themselves.
    ['112', '12', keeps, null],
    // They keep nothing there.
    ['152.24', '52.24', { to: '0', least: '10' }, null],
    // Nobody has said that they do.
    ['152.24', '52.24', undefined, null],
  ] as const) {
    const page = await open(
        most,
        { quote },
        { onlyWallet: true },
        { saved, beside: true, savings: 'on', ...(refills ? { refills } : {}) },
        bill,
      ),
      text = page.host.textContent;
    expect(text).toContain('From savings$10.55');
    if (moves === null) expect(text).not.toContain('Savings then move');
    else expect(text).toContain(`Savings then move ${moves} to your wallet, because you keep $100.00 there.`);
    page.end();
  }
});

// Catches: an empty form after a reload, on which somebody pays the invoice a second time that their wallet has just paid.
it('says on a page opened anew that the invoice is being paid, until one is pasted', async () => {
  const minutes = (n: number) => ({ dueMs: String(Date.now() - n * 60_000) });
  for (const [stage, ago, says] of [
    ['submitting', 0, 'This invoice is being paid. Don’t pay it again.'],
    ['on_way', 30, 'This invoice is being paid. Don’t pay it again.'],
    ['arrived', 1, 'Your last invoice'],
    ['arrived', 30, null],
    ['waiting', -3_000, null],
  ] as const) {
    const page = await open('200', {}, { orders: [{ ...order('one', stage), ...minutes(ago) }] }, {}, '');
    if (says === null) expect(page.host.textContent).not.toContain('WATER-9');
    else for (const words of [says, 'Invoice WATER-9', 'From your wallet · $160.00']) expect(page.host.textContent).toContain(words);
    expect(page.host.querySelector('textarea')).not.toBeNull();
    page.end();
  }
});

// Catches: a rent above $1,000 that somebody with all their dollars in the wallet reads "can't be paid" of, today and on every other day, or one signed before its day.
it('sets up a larger first bill now, and the wallet signs it after its day, once', async () => {
  const RENT = { minor: '150000', debit: '150000' },
    tomorrow = Date.now() + 86_400_000,
    waits = (id: string, now: boolean): BankOrder => ({
      ...{ ...order(id, 'waiting'), ...RENT, fromWallet: undefined, dueMs: String(tomorrow), leavesMs: String(tomorrow) },
      ...(now ? {} : { wait: { reason: 'firstDay', fromMs: String(tomorrow) } }),
      toSign: { now, untilMs: String(tomorrow + 7 * 86_400_000) },
    }),
    announce = vi.fn<BankPart['announce']>(async ({ id }) => (page.orders.push(waits(id, false)), waits(id, false))),
    fromWallet = vi.fn<BankPart['fromWallet']>(
      async ({ id, waited }) => void page.orders.splice(0, 1, { ...order(id, 'submitting'), ...RENT, waited }),
    ),
    quote: BankPart['quote'] = async (payee, minor) => ({
      ...{ payee, minor, fee: '0', debit: minor, currency: 'USD' },
      preview: {
        ...{ atMs: String(Date.now()), perDollar: '100', nowLeft: '5000', dayLeft: '5000', wallet: PARTNER },
        leavesMs: String(tomorrow),
      },
    }),
    page = await open('2000', { announce, fromWallet, quote }, { onlyWallet: true }, {}, BILL.replace('160.00', '1500.00'));
  expect(page.host.textContent).toContain('You can pay it from');
  expect(page.host.textContent).not.toMatch(/can’t be paid|Leaves now|Spending/);
  expect(page.hold().textContent).toBe('Hold to set up');
  await act(async () => page.hold().click());
  expect(announce.mock.calls[0]![0]).toMatchObject({ ...RENT, reference: 'WATER-9', firstMs: 'now' });
  expect(page.host.textContent).toContain('so you can pay it from about');
  expect(page.host.querySelector('.holds')).toBeNull();
  expect(page.button('Cancel payment')).toBeTruthy();
  const { id } = page.orders[0]!;
  // The next day, opened from the word about it.
  page.orders[0] = waits(id, true);
  const next = await open('2000', { fromWallet, quote }, { onlyWallet: true, orders: page.orders }, {}, '', id);
  expect(next.host.textContent).toContain('You can pay it until');
  await act(async () => next.hold().click());
  const [plan, read] = fromWallet.mock.calls[0]!;
  expect(plan).toMatchObject({ ...RENT, payee: 'flat', reference: 'WATER-9', previousInvoice: 'first', waited: id });
  expect(plan.id).not.toBe(id);
  expect(read).toMatchObject({ shop: 'Test Apartment', partner: PARTNER, bill: { country: 'US', tail: '0001' } });
  expect(next.host.textContent).toContain('Set aside for them. Waiting for confirmation that it arrived.');
  expect(next.host.querySelector('.holds')).toBeNull();
  page.end();
  next.end();
});

// Catches: a payment taken back by its own page while the wallet still asks, because the list has it in the bill's place by then, and a no that nobody reads.
it('keeps asking the wallet while the list already has the payment, and says its no', async () => {
  const bill: BankOrder = {
      ...{ ...order('bill', 'waiting'), fromWallet: undefined },
      toSign: { now: true, untilMs: String(Date.now() + 86_400_000) },
    },
    orders = [bill],
    answers: ((error: Error) => void)[] = [],
    fromWallet = vi.fn<BankPart['fromWallet']>(({ id, waited }) => {
      orders[0] = { ...order(id, 'waiting'), waited };
      return new Promise((_, no) => answers.push(no));
    }),
    page = await open('200', { fromWallet }, { orders }, {}, '', 'bill');
  await act(async () => page.hold().click());
  leaveAsked.mockClear();
  // They come back from the wallet's app, and the page reads anew.
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(leaveAsked).not.toHaveBeenCalled();
  expect(page.hold().disabled).toBe(true);
  orders[0] = bill;
  await act(async () => answers[0]!(Object.assign(new Error('Rejected in your wallet. Nothing was sent.'), { name: 'BankRefusal' })));
  expect(page.host.querySelector('[role=alert]')?.textContent).toBe('Rejected in your wallet. Nothing was sent.');
  await act(async () => page.hold().click());
  expect(fromWallet.mock.calls[1]![0].id).not.toBe(fromWallet.mock.calls[0]![0].id);
  page.end();
  expect(leaveAsked).toHaveBeenCalled();
});

// Catches: a press that does nothing and says nothing, because it asks again for a payment whose dollars have come back.
it('pays a bill anew after its payment came back, on the page that was open all along', async () => {
  const bill: BankOrder = {
      ...{ ...order('bill', 'waiting'), fromWallet: undefined },
      toSign: { now: true, untilMs: String(Date.now() + 86_400_000) },
    },
    orders = [bill],
    fromWallet = vi.fn<BankPart['fromWallet']>(async ({ id, waited }) => void (orders[0] = { ...order(id, 'submitting'), waited })),
    page = await open('200', { fromWallet }, { orders }, {}, '', 'bill'),
    reads = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => page.hold().click());
  await reads();
  expect(page.host.querySelector('.holds')).toBeNull();
  orders[0] = bill;
  await reads();
  await act(async () => page.hold().click());
  const [one, two] = fromWallet.mock.calls.map(([plan]) => plan.id);
  expect(two).not.toBe(one);
  page.end();
});
