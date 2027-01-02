// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { billTime } from '../../../base/bill-goes.ts';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { MoneyProblem, Move } from '../../../plug/money.ts';
import type { BankOrder, BankPart, TillShop } from '../../../plug/rooms/bank.ts';
import type { PayNow } from '../../../plug/pay.ts';
import type { PayPart, ShopCode } from '../../../plug/rooms/pay.ts';
import type { SafeMoneyStatus } from '../../../plug/safe-money.ts';
import { saidBy } from '../../../speech/app/says.ts';
import { ALL as SPANISH } from '../../../speech/app/spanish/all.ts';
import { HouseIs } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';
import { keepsLeft } from './left-open.testkit.ts';
import { ShopPay, scan } from './shop-pay.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const MARK = 'Simulated money. Not a real payment.';
const shop: TillShop = {
  payee: 'p',
  name: 'Kopi Satu',
  city: 'Jakarta',
  tail: '0001',
  minor: '45000',
  charge: null,
  asksTip: false,
  once: true,
  usual: null,
  taken: false,
  closed: false,
  paid: null,
};
const order = (stage: BankOrder['stage']): BankOrder => ({
  ...{ id: 'o', plan: 'sent', payee: 'p', shop: shop.name, minor: '45000', currency: 'IDR', debit: '243', fee: '0', theirs: '0' },
  ...{ cadence: 'once', times: '1', number: '1', dueMs: '1798776000000', stage },
});
const plug = partial<Plug>({
  account: still({ is: 'loading' }),
  positions: still({ is: 'loading' }),
  person: partial<NonNullable<Plug['person']>>({ standing: still({ is: 'unknown', why: '' }) }),
});
async function draw(bank: Partial<BankPart>, id?: string, more: Partial<Plug> = {}, leftOpen = keepsLeft()) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn<(where: string) => void>(),
    bring = vi.fn<(page: Page | null) => void>();
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug: { ...plug, ...more } })}>
        <ShopPay
          engine={partial<PayPart>({
            leftOpen,
            bank: partial<BankPart>(bank),
            abroad: partial<PayPart['abroad']>({ codes: async () => [] }),
            scan: (code) => (code.startsWith('QRIS') ? partial<ShopCode>({ scheme: 'QRIS', currency: 'IDR' }) : null),
          })}
          id={id}
          to={to}
          bring={bring}
          hold={({ off, go, words }) => (
            <button type="button" className="holds" disabled={off} onClick={go}>
              {words}
            </button>
          )}
        />
      </HouseIs.Provider>,
    ),
  );
  await act(async () => undefined);
  return {
    text: () => host.textContent ?? '',
    press: (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words)?.click(),
    write: (label: string, text: string) => {
      const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
    holds: () => host.querySelector<HTMLButtonElement>('.holds'),
    to,
    bring,
    end: () => act(() => root.unmount()),
  };
}
const quote: BankPart['quote'] = async (payee, minor) => ({
  ...{ payee, minor, currency: 'IDR', debit: '243', fee: '0' },
  preview: { atMs: '1', perDollar: '18522', dayLeft: '5000', nowLeft: '1000' },
});

it('says the price, the rate and the rounding before the hold, and looks a lost answer up instead of paying again', async () => {
  scan('the code');
  const schedule = vi.fn<BankPart['schedule']>().mockRejectedValue(new Error('No answer.')),
    page = await draw({ shop: async () => shop, quote, schedule });
  for (const words of [MARK, 'Rp 45,000', 'You pay$2.43', '$1 = Rp 18,522', 'Up to the next cent', 'Our partNone', 'Hold to pay $2.43'])
    expect(page.text()).toContain(words);
  await act(async () => page.holds()!.click());
  expect(schedule).toHaveBeenCalledTimes(1);
  const sent = schedule.mock.calls[0]![0];
  expect(sent).toMatchObject({ minor: '45000', debit: '243', currency: 'IDR', firstMs: 'now', shopCode: 'the code' });
  expect(page.to).toHaveBeenCalledWith(`shop/${sent.id}`);
  page.end();
});
const safe = (target: string | null, shortfall: string | null) =>
  partial<SafeMoneyStatus>({ configured: target !== null, target, shortfall, unknownReason: null });
/** Trading has dollars, and a move from there costs a dollar. */
function trading(most: string | null = '10000', problems: readonly Partial<MoneyProblem>[] = []) {
  const first: Known<Move[]> = { is: 'known', at: 1, value: [] },
    told = new Set<() => void>();
  let now = first;
  const moves = { read: () => now, watch: (f: () => void) => (told.add(f), () => told.delete(f)) },
    preview = vi.fn(() => ({ way: { fee: '1', most }, problems }));
  return {
    money: partial<NonNullable<Plug['money']>>({
      ways: still({ is: 'known', at: 1, value: [] }),
      moves: moves as never,
      preview: preview as never,
    }),
    preview,
    turn: (value: Partial<Move>[]) =>
      act(async () => {
        now = { is: 'known', at: 2, value: value as Move[] };
        for (const f of told) f();
      }),
  };
}
it('shows somebody without money in Spending the whole bill, and brings just what is missing from Trading', async () => {
  scan('a code for somebody new');
  let missing: string | undefined = '243';
  const { money, preview, turn } = trading(),
    page = await draw(
      {
        shop: async () => shop,
        quote: async (payee, minor) => {
          const price = await quote(payee, minor);
          return { ...price, preview: { ...price.preview!, ...(missing ? { missing } : {}) } };
        },
      },
      undefined,
      { money },
    );
  for (const words of [
    'Rp 45,000',
    'You pay$2.43',
    'From Spending$0.00',
    'Spending is $2.43 short.',
    'Includes a $1.00 fee, the same for any amount.',
  ])
    expect(page.text()).toContain(words);
  expect(page.text()).not.toContain('can’t be checked');
  expect(page.holds()).toBeNull();
  await act(async () => page.press('Move $3.43 from Trading'));
  expect(page.bring).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'spending', amount: '3.43' });
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ amount: '3.43', to: 'spending' }));
  // On its way: nobody is asked to bring it again.
  await turn([
    { id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'spending' }, state: 'moving', arrives: '2.43' } as Partial<Move>,
  ]);
  expect(page.text()).toContain('$2.43 is on its way from Trading');
  expect(page.text()).not.toContain('Move $3.43');
  // It came: back to the same bill, ready to be paid.
  missing = undefined;
  await turn([]);
  await act(async () => undefined);
  expect(page.bring).toHaveBeenLastCalledWith(null);
  expect(page.holds()!.disabled).toBe(false);
  expect(page.holds()!.textContent).toBe('Hold to pay $2.43');
  page.end();
});
// Catches: two moves for one bill, a second fee with them, and money offered that open trades or safe money need.
it('offers $50 in the same move, and nothing more once either of the two was sent', async () => {
  scan('a small bill');
  // Every move out of Trading comes with a notice like this one. It is no reason against either amount.
  const { money, turn } = trading('10000', [{ words: 'It leaves the exchange.', weight: 'warns' }]),
    short = async (payee: string, minor: string) => {
      const price = await quote(payee, minor);
      return { ...price, preview: { ...price.preview!, missing: '243' } };
    };
  let answer: () => ReturnType<BankPart['quote']> = () => short('p', '45000');
  const mayLeave = vi.fn(() => true),
    watch = vi.fn(() => () => undefined),
    page = await draw({ shop: async () => shop, quote: () => answer() }, undefined, {
      money,
      spend: partial<NonNullable<Plug['spend']>>({ mayLeave, trading: { read: () => ({ is: 'loading' }), watch } }),
      safeMoney: partial<NonNullable<Plug['safeMoney']>>({ status: still({ is: 'known', at: 1, value: safe('200', '30') }) }),
    });
  expect(page.text()).toContain(
    'Each includes the same $1.00 fee. With $50, $51.00 leaves Trading and $47.57 stays in Spending after this bill.',
  );
  // What safe money still lacks has to be free beside it.
  expect(mayLeave).toHaveBeenLastCalledWith('81');
  // Nothing of it is read as long as nobody listens, and then the offer would never come.
  expect(watch).toHaveBeenCalled();
  // Each opens a review of its own in the same place. Neither sends anything here.
  await act(async () => page.press('Bring $50 to Spending'));
  expect(page.bring).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'spending', amount: '51' });
  await act(async () => page.press('Move $3.43 from Trading'));
  expect(page.bring).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'spending', amount: '3.43' });
  const gone = (): void => {
    expect(page.text()).not.toContain('Bring $50');
    expect(page.text()).not.toContain('Move $3.43');
  };
  for (const state of ['needs you', 'moving', 'asking'] as const) {
    await turn([{ id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'spending' }, state, arrives: '50' } as Partial<Move>]);
    gone();
    expect(page.text()).toContain('View transfer');
  }
  // It landed, and the bill still stands there as it was read before: what it lacked then is offered to nobody again.
  let tell: (price: Awaited<ReturnType<BankPart['quote']>>) => void = () => undefined;
  answer = () => new Promise((done) => (tell = done));
  await turn([
    { id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'spending' }, state: 'arrived', arrives: '50' } as Partial<Move>,
  ]);
  gone();
  expect(page.text()).toContain('Checking the bill…');
  expect(page.text()).not.toContain('short');
  const price = await quote('p', '45000');
  await act(async () => tell(price));
  expect(page.holds()!.textContent).toBe('Hold to pay $2.43');
  page.end();
});
it('offers only the exact amount where more isn’t free, or nobody can say so', async () => {
  const may = partial<NonNullable<Plug['spend']>>({ mayLeave: () => true, trading: still({ is: 'loading' }) }),
    safeIs = (status: NonNullable<Plug['safeMoney']>['status']) => partial<NonNullable<Plug['safeMoney']>>({ status });
  for (const [name, more, missing] of [
    [
      'open trades need it',
      { spend: partial<NonNullable<Plug['spend']>>({ mayLeave: () => false, trading: still({ is: 'loading' }) }) },
      '243',
    ],
    ['nobody knows what open trades need', {}, '243'],
    ['safe money isn’t read', { spend: may, safeMoney: safeIs(still({ is: 'loading' })) }, '243'],
    [
      'what safe money lacks isn’t known',
      { spend: may, safeMoney: safeIs(still({ is: 'known', at: 1, value: safe('200', null) })) },
      '243',
    ],
    ['the bill is no small one', { spend: may }, '2501'],
  ] as const) {
    scan(name);
    const page = await draw(
      {
        shop: async () => shop,
        quote: async (payee, minor) => {
          const price = await quote(payee, minor);
          return { ...price, preview: { ...price.preview!, missing } };
        },
      },
      undefined,
      { money: trading().money, ...more },
    );
    expect(page.text(), name).toMatch(/Move \$[\d.]+ from Trading/);
    expect(page.text(), name).not.toContain('$50');
    page.end();
  }
});
it('offers no other way while it is still reading what Trading has', async () => {
  scan('a code while Trading is read');
  const page = await draw(
    {
      shop: async () => shop,
      quote: async (payee, minor) => {
        const price = await quote(payee, minor);
        return { ...price, preview: { ...price.preview!, missing: '243' } };
      },
    },
    undefined,
    { money: { ...trading().money, ways: still({ is: 'loading' }) } },
  );
  expect(page.text()).toContain('Checking Trading…');
  expect(page.text()).not.toContain('Add money');
  page.end();
});
it('sends to Add money only who has too little in Trading, and says what else is in the way', async () => {
  for (const [money, says, button] of [
    [trading('3.42', [{ words: '3.42 USDC may leave trading now.', weight: 'stops' }]).money, 'Add money', 'Add money'],
    [trading(null, [{ words: 'Still being read.', weight: 'stops', reading: true }]).money, 'Checking Trading…', 'Checking Trading…'],
    [trading(null, [{ words: 'Trading can’t be read right now.', weight: 'stops' }]).money, 'Trading can’t be read right now.', null],
  ] as const) {
    scan('a code with Trading in question');
    const page = await draw(
      {
        shop: async () => shop,
        quote: async (payee, minor) => {
          const price = await quote(payee, minor);
          return { ...price, preview: { ...price.preview!, missing: '243' } };
        },
      },
      undefined,
      { money },
    );
    expect(page.text()).toContain('Spending is $2.43 short.');
    expect(page.text()).toContain(says);
    expect(page.text().includes('Add money')).toBe(button === 'Add money');
    expect(page.text()).not.toContain('from Trading');
    page.end();
  }
});
it('asks nobody to move money for a bill that couldn’t be paid with it either', async () => {
  for (const [more, words] of [
    [{ nowLeft: '1' }, 'Only $1.00 more can leave Spending right now.'],
    [{ notNow: true as const }, 'Shops can’t be paid right now.'],
  ] as const) {
    scan('a code above the limit');
    const page = await draw(
      {
        shop: async () => shop,
        quote: async (payee, minor) => {
          const price = await quote(payee, minor);
          return { ...price, preview: { ...price.preview!, missing: '243', ...more } };
        },
      },
      undefined,
      { money: trading().money },
    );
    expect(page.text()).toContain(words);
    expect(page.text()).not.toContain('from Trading');
    expect(page.holds()!.disabled).toBe(true);
    page.end();
  }
});
it.each([
  [{}, 'Shops can’t be paid right now. Nothing was sent. Pay another way.'],
  [{ why: 'rate' as const }, 'There’s no fair rate for rupiah right now. Nothing was sent. Pay another way.'],
])('says with the price why the shop can’t be paid right now', async (why, words) => {
  scan('a third code');
  const page = await draw({
    shop: async () => shop,
    quote: async (payee, minor) => {
      const price = await quote(payee, minor);
      return { ...price, preview: { ...price.preview!, notNow: true, ...why } };
    },
  });
  expect(page.text().split(words)).toHaveLength(2);
  expect(page.holds()!.disabled).toBe(true);
  page.end();
});
// Catches: Spending offered as the way out while the bank pays nobody, and the same sentence twice.
it.each([
  ['Spending', {}],
  ['the wallet', { wallet: { chainId: 1 } }],
])('says once that payments are paused for everybody, whatever pays: %s', async (_, more) => {
  scan('a paused code');
  const now = still({ is: 'known' as const, at: 1, value: { most: '100', off: 'Paused.', links: false, halted: true as const } }),
    page = await draw(
      {
        shop: async () => shop,
        quote: async (payee, minor) => {
          const price = await quote(payee, minor);
          return { ...price, preview: { ...price.preview!, ...(more as object) } };
        },
      },
      undefined,
      { pay: partial<NonNullable<Plug['pay']>>({ now }) },
    );
  expect(page.text().match(/Payments are paused for everybody right now\./g)).toHaveLength(1);
  expect(page.holds()!.disabled).toBe(true);
  page.end();
});
// Catches: somebody who typed an amount above the most is told that shops can't be paid at all.
it('names only the most for an amount no payment can be', async () => {
  scan('a code with too much on it');
  const page = await draw(
    {
      shop: async () => shop,
      quote: async (payee, minor) => {
        const price = await ownPrice(payee, minor);
        return { ...price, debit: '360000', preview: { ...price.preview!, notNow: true, missing: undefined } };
      },
    },
    undefined,
    wallet('9000'),
  );
  expect(page.text()).toContain('One payment from your wallet to a shop can be $1,000.00 at most.');
  expect(page.text()).not.toContain('Shops can’t be paid right now');
  page.end();
});
it('warns of a known name with another number, and pays only after the shop has confirmed it', async () => {
  scan('a sticker');
  const schedule = vi.fn<BankPart['schedule']>().mockResolvedValue(order('arrived')),
    page = await draw({ shop: async () => ({ ...shop, tail: '0005', usual: '0001' }), quote, schedule });
  for (const words of ['This code may not be the shop’s.', 'ending in 0001', 'ending in 0005', 'Scan another code'])
    expect(page.text()).toContain(words);
  expect(page.holds()).toBeNull();
  await act(async () => page.press('The shop says 0005 is right'));
  await act(async () => page.holds()!.click());
  expect(schedule.mock.calls[0]![0]).toMatchObject({ shopCode: 'a sticker', warned: '0001' });
  page.end();
});
it('asks nobody to pay a shop it can’t pay, or a bill that is paid', async () => {
  for (const [is, words] of [
    [null, 'Only simulated shops can be paid so far. Nothing left your account.'],
    [{ ...shop, taken: true }, 'This bill has already been paid. Nothing left your account.'],
    [{ ...shop, closed: true }, 'The shop cancelled this code. Nothing left your account. Ask for a new one.'],
  ] as const) {
    scan('another code');
    const page = await draw({ shop: async () => is, quote });
    expect(page.text()).toContain(MARK);
    expect(page.text()).toContain(words);
    expect(page.holds()).toBeNull();
    page.end();
  }
});
it('says when it was paid, each fact once, and offers no second payment while nobody knows', async () => {
  // In another year than the payment's the app names the year too.
  vi.setSystemTime(Date.UTC(2027, 0, 2, 12));
  for (const [stage, words, paid] of [
    ['arrived', 'Paid', true],
    ['submitting', 'Don’t pay this again', false],
    ['review', 'Don’t pay this again', false],
    ['stopped', '$2.43 is back in your Spending', false],
  ] as const) {
    const page = await draw({ orders: async () => [order(stage)] }, 'sent');
    expect(page.text()).toContain(MARK);
    expect(page.text()).toContain(words);
    expect(/Paid\s*\d{1,2} \w{3}, \d{2}:\d{2}/.test(page.text())).toBe(paid);
    for (const once of ['Rp 45,000', 'Kopi Satu', MARK]) expect(page.text().split(once)).toHaveLength(2);
    expect(page.holds()).toBeNull();
    page.end();
  }
  vi.useRealTimers();
});
it('says before anybody scans that shops can’t be paid right now', async () => {
  scan(null);
  const page = await draw({ shopCodes: async () => [], shopsOpen: async () => false });
  expect(page.text()).toContain('Shops can’t be paid right now. Nothing was sent. Pay another way.');
  page.end();
});
it('reads a code that was pasted where there is no camera, and only a whole one', async () => {
  scan(null);
  const asked = vi.fn<BankPart['shop']>(async () => shop),
    page = await draw({ shopCodes: async () => [], shopsOpen: async () => true, shop: asked, quote }),
    paste = (text: string) =>
      act(async () => {
        const field = document.querySelector<HTMLInputElement>('.py-paste input')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
  await paste('half a code');
  expect(page.text()).toContain('This isn’t a whole QRIS code yet.');
  expect(asked).not.toHaveBeenCalled();
  await paste(' QRIS whole ');
  expect(asked).toHaveBeenCalledWith('QRIS whole');
  expect(page.text()).toContain('Rp 45,000');
  page.end();
});
it('lets somebody without an answer pay another way, and never shows that payment as the shop’s receipt', async () => {
  let now: BankOrder = { ...order('submitting'), inDoubt: true };
  const shopElsewhere = vi.fn<BankPart['shopElsewhere']>(async () => (now = { ...order('arrived'), elsewhere: true, backCents: '243' })),
    page = await draw({ orders: async () => [now], shopElsewhere }, 'sent');
  expect(page.text()).toContain('Pay another way. If this went through, you get it back.');
  await act(async () => page.press('I paid another way'));
  expect(shopElsewhere).toHaveBeenCalledWith('sent');
  expect(page.text()).toContain('Money back');
  expect(page.text()).toContain('$2.43 is back in your Spending');
  expect(page.text()).not.toContain('received');
  page.end();
});
it('says what the shop adds before the hold, and pays a tip only as the person typed it', async () => {
  scan('a bill with service');
  const withService = await draw({ shop: async () => ({ ...shop, minor: '49500', charge: '4500' }), quote });
  for (const words of ['Rp 49,500', 'Rp 45,000, and the shop adds Rp 4,500.']) expect(withService.text()).toContain(words);
  expect(withService.text()).not.toContain('Tip');
  withService.end();

  scan('a bill that asks for a tip');
  const schedule = vi.fn<BankPart['schedule']>().mockResolvedValue(order('arrived')),
    page = await draw({ shop: async () => ({ ...shop, asksTip: true }), quote, schedule });
  expect(page.holds()!.disabled).toBe(false);
  await act(async () => page.write('Tip in rupiah', '5x'));
  expect(page.text()).toContain('Enter whole rupiah.');
  expect(page.holds()!.disabled).toBe(true);
  await act(async () => page.write('Tip in rupiah', '5.000'));
  await act(async () => undefined);
  expect(page.text()).toContain('The shop getsRp 50,000');
  await act(async () => page.holds()!.click());
  expect(schedule.mock.calls[0]![0]).toMatchObject({ minor: '50000', shopCode: 'a bill that asks for a tip' });
  page.end();
});
it('says what the shop gave back', async () => {
  const page = await draw({ orders: async () => [{ ...order('arrived'), backCents: '81' }] }, 'sent');
  expect(page.text()).toContain('The shop gave back $0.81');
  page.end();
});

it('says our part of the price before the hold, and why it is so', async () => {
  const at =
    (ours: string, free?: string): BankPart['quote'] =>
    async (payee, minor) => ({
      ...{ payee, minor, currency: 'IDR', debit: String(243 + Number(ours)), fee: '0' },
      preview: { atMs: '1', perDollar: '18522', dayLeft: '5000', nowLeft: '1000', ours, ...(free ? { free } : {}) },
    });
  for (const [ours, free, words] of [
    ['4', undefined, ['You pay$2.47', 'Our part$0.04 of it, at most 2%', 'If you trade here, your first $300 a month in shops has none']],
    ['0', '29757', ['You pay$2.43', 'Our partNone', 'You trade here', '$297.57 of it is left']],
    ['4', '0', ['You pay$2.47', 'You have paid shops $300 this month without our part']],
  ] as const) {
    scan('the code');
    const page = await draw({ shop: async () => shop, quote: at(ours, free) });
    for (const one of words) expect(page.text()).toContain(one);
    await page.end();
  }
});

it('says what comes back for a first bill before the hold and after it, and pays only for what was read', async () => {
  scan('the code');
  const at = String(Date.parse('2027-01-08T04:00:00Z')),
    schedule = vi.fn<BankPart['schedule']>(async () => order('arrived')),
    asked = vi.fn<BankPart['quote']>(async (payee, minor) => {
      const price = await quote(payee, minor);
      return { ...price, preview: { ...price.preview!, back: { cents: '12', atMs: at } } };
    }),
    page = await draw({ shop: async () => shop, quote: asked, schedule });
  expect(asked).toHaveBeenCalledWith('p', '45000', 'the code');
  expect(page.text()).toMatch(/Back to you\$0\.12 on 8 Jan/);
  await act(async () => page.holds()!.click());
  expect(schedule.mock.calls[0]![0]).toMatchObject({ back: '12' });
  page.end();
  for (const [state, words] of [
    ['waiting', '$0.12 comes back to your Spending on 8 Jan'],
    ['came', '$0.12 came back to your Spending on 8 Jan'],
    ['none', 'Nothing comes back for your first bill'],
    ['owed', 'the shop still owes you $0.12'],
  ] as const) {
    const paid = await draw({ orders: async () => [{ ...order('arrived'), newGuest: { cents: '12', state, atMs: at } }] }, 'sent');
    expect(paid.text()).toContain(words);
    paid.end();
  }
});
it('lists the shops that give something for a first bill, with their hours', async () => {
  scan(null);
  const page = await draw({
    shopOffers: async () => [{ name: 'Kopi Satu', city: 'Ubud', from: '14:00', to: '17:00', zone: '480', now: true, upTo: '5000000' }],
  });
  expect(page.text()).toContain('Kopi Satu, UbudNow · 14:00 to 17:00, Bali time · bills up to Rp 5,000,000');
  page.end();
});

it('shows both refunds on the open receipt and stops asking after the last cent returns', async () => {
  vi.useFakeTimers();
  let now = order('arrived');
  const orders = vi.fn(async () => [now]);
  try {
    const page = await draw({ orders }, 'sent');
    try {
      expect(page.text()).toContain('$2.43 left Spending. No fee.');
      now = { ...now, backCents: '81' };
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(page.text()).toContain('The shop gave back $0.81');
      now = { ...now, backCents: '243' };
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(page.text()).toContain('The shop gave back $2.43');
      orders.mockClear();
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(orders).not.toHaveBeenCalled();
    } finally {
      await page.end();
    }
  } finally {
    vi.useRealTimers();
  }
});

const PARTNER = `0x${'33'.repeat(20)}`;
const wallet = (most: string, more: Partial<PayNow> = {}): Partial<Plug> => ({
  pay: partial<NonNullable<Plug['pay']>>({ now: still({ is: 'known', at: 1, value: partial<PayNow>({ most, saved: '0', ...more }) }) }),
});
const ownPrice: BankPart['quote'] = async (payee, minor) => {
  const price = await quote(payee, minor);
  return { ...price, preview: { ...price.preview!, wallet: PARTNER, ours: '4', missing: '243' } };
};
const chosen = () => document.querySelector('[role=radio][aria-checked=true]')?.textContent;
it('pays a shop from somebody’s own wallet without any Spending, for exactly the price on the page', async () => {
  scan('a code for a wallet');
  const fromWallet = vi.fn<BankPart['fromWallet']>().mockResolvedValue(undefined),
    schedule = vi.fn<BankPart['schedule']>(),
    page = await draw({ shop: async () => shop, quote: ownPrice, fromWallet, schedule }, undefined, wallet('100'));
  expect(chosen()).toContain('Your wallet');
  expect(page.text()).toContain('From your wallet$100.00 now, $97.57 after');
  expect(page.text()).not.toContain('short');
  await act(async () => page.holds()!.click());
  const [plan, read] = fromWallet.mock.calls[0]!;
  expect(plan).toMatchObject({ debit: '243', minor: '45000', shopCode: 'a code for a wallet' });
  expect(read).toEqual({ shop: 'Kopi Satu', ours: '4', partner: PARTNER });
  expect(schedule).not.toHaveBeenCalled();
  expect(page.to).toHaveBeenCalledWith(`shop/${plan.id}`);
  page.end();
});
it('says why a wallet can’t pay, and leaves the bill open when it wasn’t signed', async () => {
  for (const [now, why] of [
    [wallet('2', { saved: '1' }), 'Your wallet is $1.43 short.'],
    [wallet('100', { stopped: true }), 'You stopped payments from your wallet'],
    [wallet('100', { today: { left: '1', more: null } }), 'Your limit lets $1.00 go now.'],
    // Too little is there as well, but more of it wouldn't help: the limit is what stands in the way.
    [
      wallet('2', { today: { left: '1', more: null }, keeps: { left: '1', words: 'Your limit lets $1 go now, and $20 more from 14:05.' } }),
      'Your limit lets $1 go now, and $20 more from 14:05.',
    ],
  ] as const) {
    scan('a code it can’t pay');
    const page = await draw({ shop: async () => shop, quote: ownPrice }, undefined, now);
    expect(chosen()).toContain('Your wallet');
    expect(page.text()).toContain(why);
    expect(page.holds()?.disabled ?? true).toBe(true);
    page.end();
  }
  scan('a code not signed');
  const no = Object.assign(new Error('Rejected in your wallet. Nothing was sent.'), { name: 'BankRefusal' }),
    fromWallet = vi.fn<BankPart['fromWallet']>().mockRejectedValue(no),
    schedule = vi.fn<BankPart['schedule']>(),
    price: BankPart['quote'] = async (payee, minor) => {
      const { preview, ...read } = await ownPrice(payee, minor);
      return { ...read, preview: { ...preview!, missing: undefined } };
    },
    page = await draw({ shop: async () => shop, quote: price, fromWallet, schedule }, undefined, wallet('100'));
  await act(async () => page.holds()!.click());
  expect(page.text()).toContain('Rejected in your wallet. Nothing was sent.');
  expect(page.to).not.toHaveBeenCalled();
  // Then from Spending: another payment, and not the one their wallet refused.
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[role=radio]')[1]!.click());
  await act(async () => page.holds()!.click());
  expect(schedule).toHaveBeenCalledTimes(1);
  expect(schedule.mock.calls[0]![0].id).not.toBe(fromWallet.mock.calls[0]![0].id);
  expect(page.to).toHaveBeenCalledWith(`shop/${schedule.mock.calls[0]![0].id}`);
  page.end();
});
// Catches: "Don't pay again" for a minute after a cut connection, and a second payment where the first may have been written down.
it('stays open for the same payment when nobody was reached before the wallet signed', async () => {
  scan('a code without a connection');
  const unheard = Object.assign(new Error('The bank couldn’t be reached. Nothing was sent. Try again.'), {
      name: 'BankRefusal',
      unheard: true,
    }),
    fromWallet = vi.fn<BankPart['fromWallet']>().mockRejectedValueOnce(unheard).mockResolvedValue(undefined),
    page = await draw({ shop: async () => shop, quote: ownPrice, fromWallet }, undefined, wallet('100'));
  await act(async () => page.holds()!.click());
  expect(page.text()).toContain(unheard.message);
  expect(page.to).not.toHaveBeenCalled();
  await act(async () => page.holds()!.click());
  const [one, two] = fromWallet.mock.calls.map(([plan]) => plan.id);
  expect(two).toBe(one);
  expect(page.to).toHaveBeenCalledWith(`shop/${one}`);
  page.end();
});
it('sends nothing without a connection, from Spending either, and pays once it is back', async () => {
  scan('a code while offline');
  const schedule = vi.fn<BankPart['schedule']>(),
    line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false),
    page = await draw({ shop: async () => shop, quote, schedule });
  await act(async () => page.holds()!.click());
  expect(page.text()).toContain('No connection. Nothing was sent.');
  expect(schedule).not.toHaveBeenCalled();
  expect(page.to).not.toHaveBeenCalled();
  line.mockRestore();
  await act(async () => page.holds()!.click());
  expect(schedule).toHaveBeenCalledTimes(1);
  page.end();
});
// Catches: somebody whose dollars are all in Trading stands at the till with a refusal and no way on, and is asked to bring the same money twice.
it('brings what the wallet lacks from Trading, to the wallet, once', async () => {
  scan('a code for an empty wallet');
  let now: Known<PayNow> = { is: 'known', at: 1, value: partial<PayNow>({ most: '1', saved: '0' }) };
  const told = new Set<() => void>(),
    read = (most: string, at: number) =>
      act(async () => {
        now = { is: 'known', at, value: partial<PayNow>({ most, saved: '0' }) };
        for (const f of told) f();
      }),
    live = { read: () => now, watch: (f: () => void) => (told.add(f), () => told.delete(f)) },
    { money, turn } = trading(),
    page = await draw({ shop: async () => shop, quote: ownPrice }, undefined, {
      money,
      pay: partial<NonNullable<Plug['pay']>>({ now: live as never }),
      spend: partial<NonNullable<Plug['spend']>>({
        mayLeave: () => true,
        trading: still({ is: 'loading' }),
        now: still({ is: 'known', at: 1, value: { parts: [{ pocket: 'wallet', amount: '1' }] } }) as never,
      }),
    });
  // Their dollars are in the wallet alone, so there is no Spending to choose, and none to fill.
  expect(chosen()).toBeUndefined();
  expect(page.text()).not.toContain('Spending');
  expect(page.text()).toContain('Your wallet is $1.43 short.');
  expect(page.text()).toContain('stays in your wallet after this bill.');
  await act(async () => page.press('Bring $50 to your wallet'));
  expect(page.bring).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'wallet', amount: '51' });
  await act(async () => page.press('Move $2.43 from Trading'));
  expect(page.bring).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'wallet', amount: '2.43' });
  // A coin on its way there is no money for the bill.
  await turn([
    { id: 'c', asset: 'BTC', from: { where: 'trading' }, to: { where: 'wallet' }, state: 'moving', arrives: '0.5' } as Partial<Move>,
  ]);
  expect(page.text()).toContain('Move $2.43 from Trading');
  expect(page.text()).not.toContain('on its way');
  await turn([
    { id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'wallet' }, state: 'moving', arrives: '1.43' } as Partial<Move>,
  ]);
  expect(page.text()).toContain('$1.43 is on its way from Trading');
  expect(page.text()).not.toContain('Move $2.43');
  // It landed, and the wallet stands there as it was read before.
  await turn([]);
  expect(page.bring).toHaveBeenLastCalledWith(null);
  expect(page.text()).toContain('Checking the bill…');
  expect(page.text()).not.toContain('Move $2.43');
  await read('2.43', Date.now() + 1_000);
  expect(page.holds()!.disabled).toBe(false);
  page.end();
});
it('offers no move to a wallet that couldn’t pay with it either', async () => {
  for (const more of [{ stopped: true }, { today: { left: '2', more: null } }] as const) {
    scan('a code more dollars don’t help with');
    const page = await draw({ shop: async () => shop, quote: ownPrice }, undefined, { ...wallet('1', more), money: trading().money });
    expect(page.text()).not.toContain('from Trading');
    expect(page.holds()!.disabled).toBe(true);
    page.end();
  }
});
// Catches: "Paid" before the shop has it for good, and dollars that are said to be back before they are.
it('takes what the wallet lacks out of savings in the same step, says both before the hold, and pays exactly that', async () => {
  const fromWallet = vi.fn<BankPart['fromWallet']>().mockResolvedValue(undefined),
    bank = { shop: async () => shop, quote: ownPrice, fromWallet };
  scan('QRIS wallet and savings');
  // 0.999999 is free: whole cents of it go, and savings pay the rest.
  const page = await draw(bank, undefined, wallet('100.999999', { saved: '100', beside: true }));
  for (const words of [
    'You pay$2.43',
    'From your wallet$0.99',
    'From savings$1.44',
    'all of it comes back to your wallet',
    'Hold to pay $2.43',
  ])
    expect(page.text()).toContain(words);
  expect(page.text()).not.toContain('short');
  await act(async () => page.holds()!.click());
  expect(fromWallet.mock.calls.map(([, read]) => read.savings)).toEqual(['1.44']);
  page.end();

  // Enough is free: savings stay where they are.
  scan('QRIS wallet alone');
  const free = await draw(bank, undefined, wallet('102.43', { saved: '100', beside: true }));
  expect(free.text()).not.toContain('From savings');
  await act(async () => free.holds()!.click());
  expect(fromWallet.mock.calls[1]![1].savings).toBeUndefined();
  free.end();

  // Both together haven't got it, by a cent.
  scan('QRIS too little in both');
  const less = await draw(bank, undefined, wallet('2.42', { saved: '1.42', beside: true }));
  expect(less.text()).toContain('Your wallet and savings are $0.01 short.');
  expect(less.holds()?.disabled ?? true).toBe(true);
  less.end();
});

it('says how far a payment out of the wallet is', async () => {
  const at = async (stage: BankOrder['stage'], more: Partial<BankOrder> = {}) => {
    const page = await draw({ orders: async () => [{ ...order(stage), fromWallet: true, ours: '4', ...more }] }, 'sent'),
      text = page.text();
    page.end();
    return text;
  };
  for (const stage of ['waiting', 'submitting', 'cancelling'] as const) expect(await at(stage)).toContain('Rp 45,000Paying');
  for (const stage of ['waiting', 'submitting', 'cancelling', 'returned', 'cancelled'] as const)
    expect(await at(stage)).not.toMatch(/Rp 45,000Paid/);
  // The bank says `on_way` once the shop has its rupiah, the same moment in which the till says "received". Only the network's last step is open.
  expect(await at('on_way')).toMatch(/Rp 45,000Paid.*\$2\.43 left your wallet, \$0\.04 of it for us\./);
  expect(await at('on_way', { inDoubt: true })).toContain('Paid another way too? Then you get it back.');
  expect(await at('on_way', { elsewhere: true })).toContain('Checking');
  // From Spending the same word means that it is still under way.
  expect(await at('on_way', { fromWallet: undefined })).toContain('Checking');
  // Paid, and the dollars came back all the same: it never turns into "the shop couldn't be paid".
  expect(await at('returned', { arrivedMs: '1798776001000' })).toContain('The shop was paid. $2.43 is back in your wallet all the same.');
  expect(await at('cancelling')).toContain('$2.43 is on its way back to your wallet.');
  expect(await at('returned')).toContain('The shop couldn’t be paid. $2.43 is back in your wallet.');
  expect(await at('cancelled')).toContain('Nothing left your wallet.');
  expect(await at('arrived')).toContain('$2.43 left your wallet, $0.04 of it for us.');
  expect(await at('arrived', { backCents: '81' })).toContain('The shop gave back $0.81, and it is in your wallet.');
  // Catches: a guest who was told at the till that the rest went back, and reads nothing of it.
  const since = (ms: number) => ({ cents: '162', sinceMs: String(Date.now() - ms) });
  expect(await at('arrived', { backCents: '81', backOnWay: since(5_000) })).toContain(
    'The shop gave back $0.81, and it is in your wallet. $1.62 is on its way to your wallet. Usually there within a minute.',
  );
  const late = await at('arrived', { backOnWay: since(600_000) });
  expect(late).toContain('$1.62 is on its way to your wallet and takes longer than usual. It arrives by itself.');
  expect(late).not.toContain('gave back');
  // Catches: a guest who reads Spanish and finds this one line in English, because each half of it is on the list and the two together aren't.
  for (const ms of [5_000, 600_000])
    for (const back of [{}, { backCents: '81' }])
      for (const fromWallet of [true, undefined] as const) {
        const line = /\$2\.43 left .*\$1\.62 is on its way .*?(?:a minute|by itself)\./.exec(
          await at('arrived', { ...back, fromWallet, backOnWay: since(ms) }),
        );
        expect(saidBy(SPANISH).whole(line![0]), line![0]).toMatch(/^\$2\.43 salieron de .*\$1\.62 en camino a tu /);
      }
  expect(await at('arrived', { elsewhere: true })).toContain(
    'This reached the shop after you paid another way. $2.43 is on its way to your wallet.',
  );
});
// Met at a till: one screen said "Nothing was paid", "Your wallet can't be read" and "It may have gone through".
it('says one thing when the line drops right after the hold', async () => {
  scan('a code as the line drops');
  let cut = false;
  const dropped = 'Connection lost before your wallet signed. Nothing was paid. Try again once you’re back online.',
    fromWallet = vi.fn<BankPart['fromWallet']>().mockImplementation(async () => {
      cut = true;
      throw Object.assign(new Error(dropped), { name: 'BankRefusal' });
    }),
    page = await draw(
      { shop: async () => shop, quote: async (...of) => (cut ? Promise.reject(new Error('offline')) : ownPrice(...of)), fromWallet },
      undefined,
      wallet('100'),
    );
  await act(async () => page.holds()!.click());
  await act(async () => undefined);
  expect(page.text()).toContain(dropped);
  expect(page.text()).not.toContain('can’t be read');
  expect(page.text().split('Nothing was paid')).toHaveLength(2);
  expect(page.holds()?.disabled).toBe(true);
  page.end();
});

/** The partner takes the guest's own dollars: they go straight to it, and nobody here holds them in between. */
const straightPrice =
  (more: Partial<NonNullable<Awaited<ReturnType<BankPart['quote']>>['preview']>> = {}): BankPart['quote'] =>
  async (payee, minor) => {
    const price = await quote(payee, minor);
    // As the bank says it: this price names no address. It comes with the payment.
    return { ...price, preview: { ...price.preview!, wallet: undefined, ours: '0', straight: true, ...more } };
  };
// Catches: somebody who isn't told that nobody here can call these dollars back, and Spending or savings offered for what only the wallet can pay.
it('says before the hold that the dollars go straight to the partner, and takes them from the wallet alone', async () => {
  scan('a code paid straight');
  const fromWallet = vi.fn<BankPart['fromWallet']>().mockResolvedValue(undefined),
    bank = { shop: async () => shop, quote: straightPrice(), fromWallet },
    page = await draw(bank, undefined, wallet('100', { saved: '50', beside: true }));
  expect(document.querySelector('[role=radio]')).toBeNull();
  expect(page.text()).toContain('Our partNone');
  expect(page.text()).toContain('go straight to the partner that pays the shop');
  await act(async () => page.holds()!.click());
  expect(fromWallet.mock.calls[0]![1]).toEqual({ shop: 'Kopi Satu', ours: '0', straight: true });
  page.end();

  // Savings would pay the rest anywhere else.
  scan('a code paid straight with too little');
  const less = await draw(bank, undefined, wallet('51', { saved: '50', beside: true }));
  expect(less.text()).toContain('Your wallet is $1.43 short. $50.00 more is in Savings.');
  expect(less.holds()?.disabled ?? true).toBe(true);
  less.end();
});
it('says with the price that the partner has to know somebody first', async () => {
  scan('a code for somebody unknown');
  const page = await draw({ shop: async () => shop, quote: straightPrice({ notNow: true, why: 'guest' }) }, undefined, wallet('100'));
  expect(page.text()).toContain('The partner that pays the shop doesn’t know you yet.');
  expect(page.holds()!.disabled).toBe(true);
  page.end();
});
// Catches: cents that leave the wallet and that no line names, and "No fee" beside a partner that takes one.
it('names what the partner asks beyond its rate, and the lines add up to what leaves', async () => {
  const at = async (minor: string, debit: string, theirs: string | undefined, ours = '0') => {
    scan(`a code for ${minor} at ${debit} with ${theirs} and ${ours}`);
    const page = await draw(
        {
          shop: async () => ({ ...shop, minor }),
          quote: async (payee, of) => ({
            ...(await straightPrice({ perDollar: '18500', ours, theirs })(payee, of)),
            debit,
          }),
        },
        undefined,
        wallet('100'),
      ),
      text = page.text();
    page.end();
    return text;
  };
  const five = await at('92500', '504', '4');
  for (const words of [
    'You pay$5.04',
    '$1 = Rp 18,500At this rate$5.00Partner’s fee$0.04',
    'Our partNone',
    'all of them back, its fee included.',
  ])
    expect(five).toContain(words);
  expect(await at('61000', '333', '3')).toContain('At this rate$3.30Partner’s fee$0.03');
  expect(await at('92500', '506', '4', '2')).toMatch(/You pay\$5\.06.*At this rate\$5\.00Partner’s fee\$0\.04.*Our part\$0\.02 of it/);
  // Only ours on top: the rate has its line, and nobody else has a fee.
  const us = await at('92500', '502', '0', '2');
  expect(us).toContain('At this rate$5.00');
  expect(us).not.toContain('Partner’s fee');
  for (const none of [await at('92500', '500', '0'), await at('92500', '500', undefined)])
    expect(none).not.toMatch(/At this rate|Partner’s fee/);
});
it('names that part on the receipt, and says that it comes back with the rest', async () => {
  const at = async (stage: BankOrder['stage'], more: Partial<BankOrder>) => {
    const page = await draw(
        { orders: async () => [{ ...order(stage), debit: '504', fromWallet: true, straight: true, ours: '0', theirs: '4', ...more }] },
        'sent',
      ),
      text = page.text();
    page.end();
    return text;
  };
  expect(await at('arrived', {})).toContain('$5.04 left your wallet, $0.04 of it the partner’s fee.');
  expect(await at('arrived', { straight: undefined, ours: '2', debit: '506' })).toContain(
    '$5.06 left your wallet, $0.04 of it the partner’s fee and $0.02 for us.',
  );
  expect(await at('arrived', { backCents: '504' })).toContain(
    '$5.04 left your wallet. The shop gave back $5.04, the partner’s fee included, and it is in your wallet.',
  );
  expect(await at('arrived', { backCents: '168' })).toContain(
    '$5.04 left your wallet, $0.04 of it the partner’s fee. The shop gave back $1.68, its share of the fee included, and it is in your wallet.',
  );
  expect(await at('returned', {})).toContain('The shop couldn’t be paid. $5.04 is back in your wallet, the partner’s fee included.');
  // Paid before the bank wrote it down: it isn't known, and that isn't none.
  for (const more of [{}, { backCents: '168' }]) expect(await at('arrived', { theirs: undefined, ...more })).not.toMatch(/fee/i);
});
// Catches: "set aside", "pay another way" or "you get it back" of dollars that only the partner has, and a day that has passed told as one to come.
it('says every end of dollars that went straight to the partner', async () => {
  const day = 86_400_000,
    at = async (stage: BankOrder['stage'], more: Partial<BankOrder> = {}) => {
      const page = await draw({ orders: async () => [{ ...order(stage), fromWallet: true, straight: true, ours: '0', ...more }] }, 'sent'),
        text = page.text(),
        other = [...document.querySelectorAll('button')].some((one) => one.textContent === 'I paid another way');
      page.end();
      expect(other, stage).toBe(false);
      expect(text, stage).not.toMatch(/set aside|Pay another way\. If/);
      if (stage !== 'arrived') expect(text, stage).not.toMatch(/Rp 45,000Paid/);
      return text;
    };
  // Signed, and nobody has seen it on the network yet. Once it gets there nobody here can call it back.
  expect(await at('waiting')).toContain('Your wallet hasn’t sent it yet. Don’t pay this again.');
  expect(await at('waiting', { inDoubt: true })).toMatch(
    /Checking.*It isn’t clear yet whether \$2\.43 left your wallet\. Don’t pay this again\./,
  );
  expect(await at('submitting')).toMatch(/Paying.*\$2\.43 is with the partner that pays the shop\. Don’t pay this again\./);
  for (const open of [await at('submitting', { inDoubt: true }), await at('review', { inDoubt: true }), await at('review')])
    expect(open).toMatch(/Checking.*The partner hasn’t said yet whether the shop was paid\..*Don’t pay this again\./);
  expect(await at('arrived')).toMatch(/Rp 45,000Paid.*\$2\.43 left your wallet\. No fee\./);
  expect(await at('returning', { backByMs: String(Date.now() + day) })).toMatch(
    /Not paid.*The shop couldn’t be paid\. \$2\.43 is on its way back to your wallet, by .* at the latest\./,
  );
  // Catches: "by 16:54 at the latest" for 16:54:43, and "should have been back" while that minute still runs.
  const soon = Math.floor(Date.now() / 60_000) * 60_000 + 10 * 60_000;
  expect(await at('returning', { backByMs: String(soon + 1_000) })).toContain(`by ${billTime(soon + 60_000)} at the latest.`);
  expect(await at('returning', { backByMs: String(soon) })).toContain(`by ${billTime(soon)} at the latest.`);
  expect(await at('returning')).toContain('$2.43 is on its way back to your wallet.');
  expect(await at('returning', { backByMs: String(Date.now() - day) })).toMatch(
    /\$2\.43 should have been back by .*\. We’re asking the partner\./,
  );
  expect(await at('returned')).toContain('The shop couldn’t be paid. $2.43 is back in your wallet.');
  expect(await at('kept')).toMatch(/Not paid.*The shop couldn’t be paid\. Rp 45,000 is with the partner in your name\./);
  // It was paid, and the partner took that back: no receipt goes on saying "Paid".
  const was = { arrivedMs: '1798776001000' };
  expect(await at('returning', was)).toMatch(
    /On its way back.*It was paid, and then reversed\. \$2\.43 is on its way back to your wallet\./,
  );
  // What the shop gave back before is there already, and only the rest is still on its way.
  const part = { ...was, backCents: '81' };
  expect(await at('returning', part)).toContain('$1.62 is on its way back to your wallet.');
  expect(await at('returning', { ...part, backByMs: String(soon) })).toContain('$1.62 is on its way back to your wallet, by');
  expect(await at('returning', { ...part, backByMs: String(Date.now() - day) })).toContain('$1.62 should have been back by');
  expect(await at('returned', was)).toMatch(
    /Money back.*It was paid, and then reversed\. \$2\.43 is back in your wallet\. Check with the shop\./,
  );
  expect(await at('cancelled')).toContain('Nothing left your wallet.');
});
// Catches: a receipt that goes on saying "Paid", or that the shop kept the money, after the partner took the sale back.
it('says of every way to pay that a sale was paid and then reversed', async () => {
  const at = async (stage: BankOrder['stage'], more: Partial<BankOrder>) => {
    const sale = { ...order(stage), arrivedMs: '1798776001000', reversed: true as const, ...more },
      page = await draw({ orders: async () => [sale] }, 'sent'),
      text = page.text();
    page.end();
    expect(text).not.toMatch(/Rp 45,000Paid|all the same|couldn’t be paid|another way/);
    return text;
  };
  expect(await at('arrived', { fromWallet: true })).toMatch(
    /On its way back.*It was paid, and then reversed\. \$2\.43 is on its way back to your wallet\./,
  );
  const part = await at('arrived', { fromWallet: true, backCents: '81' });
  expect(part).toContain('It was paid, and then reversed. $1.62 is on its way back to your wallet.');
  expect(part).not.toMatch(/\$2\.43 is on its way/);
  for (const [more, where] of [
    [{ fromWallet: true }, 'your wallet'],
    [{}, 'your Spending'],
  ] as const)
    expect(await at('returned', more)).toContain(`It was paid, and then reversed. $2.43 is back in ${where}. Check with the shop.`);
});

const nobodys: Partial<BankPart> = { shopCodes: async () => [], shopsOpen: async () => true, shopOffers: async () => [] };
// Catches #23796: the page went while the payment was on its way, and whoever came back saw only the scanner.
it('shows a payment that the page left on its way, asks for nothing twice, and gives the next visit its scanner', async () => {
  scan('the code');
  const left = keepsLeft(),
    schedule = vi.fn<BankPart['schedule']>(() => new Promise(() => undefined)),
    first = await draw({ shop: async () => shop, quote, schedule }, undefined, {}, left);
  await act(async () => first.holds()!.click());
  const { id } = schedule.mock.calls[0]![0];
  first.end();
  // The page loads again, and what was scanned is gone with it.
  scan(null);
  let listed: BankOrder[] = [];
  const bank = { ...nobodys, schedule, orders: async () => listed };
  const silent = await draw({ ...bank, orders: async () => Promise.reject(new Error('No answer.')) }, undefined, {}, left);
  expect(silent.text()).toContain('Checking this payment. Don’t pay again.');
  silent.end();
  const waits = await draw(bank, undefined, {}, left);
  expect(waits.text()).toContain('Checking this payment. Don’t pay again.');
  expect(waits.holds()).toBeNull();
  waits.end();
  listed = [
    { ...order('submitting'), plan: 'another' },
    { ...order('submitting'), plan: id },
  ];
  const pending = await draw(bank, undefined, {}, left);
  for (const words of ['Kopi Satu', 'Rp 45,000', 'Checking', 'Don’t pay this again.']) expect(pending.text()).toContain(words);
  pending.end();
  listed = [{ ...order('arrived'), plan: id }];
  const over = await draw(bank, undefined, {}, left);
  for (const words of ['Kopi Satu', 'Rp 45,000', 'Paid', '$2.43 left Spending. No fee.', 'Receipt']) expect(over.text()).toContain(words);
  await act(async () => over.press('Done'));
  expect(over.text()).toContain('Scan QRIS code');
  over.end();
  const next = await draw(bank, undefined, {}, left);
  expect(next.text()).toContain('Scan QRIS code');
  expect(next.text()).not.toContain('Kopi Satu');
  next.end();
  expect(schedule).toHaveBeenCalledTimes(1);
});
it('says that one never arrived only after a minute, and keeps nothing of a refused one', async () => {
  scan(null);
  const late = await draw({ ...nobodys, orders: async () => [] }, undefined, {}, keepsLeft({ where: 'gone', at: Date.now() - 61_000 }));
  expect(late.text()).toContain('This payment never reached us, so nothing was paid.');
  late.end();
  scan('the code');
  const left = keepsLeft(),
    no = Object.assign(new Error('Nothing was sent.'), { name: 'BankRefusal' }),
    page = await draw({ shop: async () => shop, quote, schedule: async () => Promise.reject(no) }, undefined, {}, left);
  await act(async () => page.holds()!.click());
  expect(page.text()).toContain('Nothing was sent.');
  expect(left.read()).toBeNull();
  page.end();
});
