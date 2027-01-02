// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import type { AbroadPrice, AbroadShop } from '@intafaced/personal-pay-contract';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Account, Dec, Plug } from '../../../plug.ts';
import type { Pay, PayNow } from '../../../plug/pay.ts';
import type { BorrowNow, BorrowPart } from '../../../plug/rooms/borrow.ts';
import type { AbroadPaid, AbroadPart, PayPart, ShopCode } from '../../../plug/rooms/pay.ts';
import type { Move, Way } from '../../../plug/money.ts';
import { HouseIs } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';
import { localAmount } from './abroad.tsx';
import { keepsLeft } from './left-open.testkit.ts';
import { ShopPay, scan } from './shop-pay.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const shop: AbroadShop = {
  ...{ name: 'Krua Nueng', city: 'Bangkok', currency: 'THB', amount: '420', charge: { percent: '10' }, asksTip: false },
  ...{ once: true, paid: null, taken: false, closed: false },
};
const price: AbroadPrice = {
  ...{ total: '462.00', bill: '420.00', charge: '42.00', tip: '0.00', amount: '14.95', ours: '0.290322' },
  ...{ perDollar: '31.5125', rateAt: 1, goodUntil: '2027-01-01T00:00:00Z' },
};
const paid: AbroadPaid = {
  ...{ way: 'shop-th', state: 'held', final: false, amount: '14.95', ours: '0.290322', refunded: '0' },
  ...{ shop: 'Krua Nueng', total: 'THB 462.00', at: 1_798_776_000_000 },
};
async function draw(
  abroad: Partial<AbroadPart>,
  {
    id,
    now = {},
    more = {},
    left = keepsLeft(),
  }: { id?: string; now?: Partial<PayNow>; more?: Partial<Plug>; left?: ReturnType<typeof keepsLeft> } = {},
) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn<(where: string) => void>(),
    bring = vi.fn<(page: Page | null) => void>(),
    plug = partial<Plug>({
      account: still({ is: 'loading' }),
      positions: still({ is: 'loading' }),
      person: partial<NonNullable<Plug['person']>>({ standing: still({ is: 'unknown', why: '' }) }),
      pay: partial<Pay>({
        now: still({ is: 'known', value: partial<PayNow>({ most: '100', off: null, links: false, ...now }), at: 0 }),
        reread: () => undefined,
      }),
      ...more,
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug })}>
        <ShopPay
          engine={partial<PayPart>({
            leftOpen: left,
            bank: partial<PayPart['bank']>({ shopCodes: async () => [], shopsOpen: async () => true, shopOffers: async () => [] }),
            abroad: partial<AbroadPart>({ codes: async () => [], ...abroad }),
            scan: () => partial<ShopCode>({ scheme: 'PromptPay', currency: 'THB', name: 'Som Tam', recipient: '0812' }),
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
  await act(async () => undefined);
  return {
    text: () => host.textContent ?? '',
    write: (label: string, text: string) =>
      act(async () => {
        const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    press: (words: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === words)!.click()),
    holds: () => host.querySelector<HTMLButtonElement>('.holds'),
    to,
    bring,
    end: () => act(() => root.unmount()),
  };
}

it('says what the shop gets, what it costs and our part before the hold, and pays exactly that', async () => {
  scan('the code');
  const pay = vi.fn<AbroadPart['pay']>().mockResolvedValue(),
    page = await draw({ shop: async () => shop, price: async () => price, pay });
  for (const words of [
    ...['Simulated money. Not a real payment.', 'Krua Nueng', 'Bangkok', 'THB 462.00', 'THB 420.00, the shop adds THB 42.00.'],
    ...['You pay$14.95', '$1 = THB 31.5125', '$0.29 of it, at most 2%', '$100.00 now, $85.05 after', 'Hold to pay $14.95'],
  ])
    expect(page.text()).toContain(words);
  await act(async () => page.holds()!.click());
  expect(pay).toHaveBeenCalledWith(expect.any(String), { code: 'the code', shop: 'Krua Nueng' }, price);
  expect(page.to).toHaveBeenCalledWith(`shop/from-wallet-${pay.mock.calls[0]![0]}`);
  await page.end();
});

it('takes a typed amount and a tip only where the code leaves them open', async () => {
  scan('the code');
  const asks = vi.fn<AbroadPart['price']>(async () => price),
    page = await draw({ shop: async () => ({ ...shop, amount: null, charge: null, asksTip: true }), price: asks });
  expect(asks).not.toHaveBeenCalled();
  expect(page.holds()!.disabled).toBe(true);
  await page.write('Amount in THB', '1,234.5');
  await page.write('Tip in THB', '20');
  expect(asks).toHaveBeenLastCalledWith({ code: 'the code', amount: '1234.5', tip: '20' });
  await page.write('Amount in THB', '12.345');
  await page.write('Tip in THB', '1.5.2');
  expect(page.text()).toContain('Enter an amount with at most two decimals.');
  expect(page.holds()!.disabled).toBe(true);
  await page.end();
});

it.each<[string, Partial<PayNow>, string]>([
  [
    'too little in the wallet, with savings beside it',
    { most: '100', saved: '95' },
    'Your wallet is $9.95 short. $95.00 more is in Savings.',
  ],
  [
    'too little in the wallet and savings together',
    // $2.009999 is free and $10.005 in savings. In whole cents that is $12.00, so $2.95 is missing and nothing is counted twice.
    { most: '12.014999', saved: '10.005', beside: true },
    'Your wallet and savings are $2.95 short.',
  ],
  [
    'a daily limit, though too little is there as well',
    { most: '5', today: { left: '10', more: null }, keeps: { left: '10', words: 'Your limit lets $10 go now, and $20 more from 14:05.' } },
    'Your limit lets $10 go now, and $20 more from 14:05.',
  ],
  ['payments stopped', { stopped: true }, 'You stopped payments, so nothing goes out.'],
  ['payments paused for everybody', { halted: true }, 'Payments are paused for everybody right now.'],
])('can’t be held with %s, and says why', async (_, now, words) => {
  scan('the code');
  const page = await draw({ shop: async () => shop, price: async () => price }, { now });
  expect(page.text()).toContain(words);
  expect(page.holds()?.disabled ?? true).toBe(true);
  await page.end();
});

// Catches: a loan for what lies in savings, one while Trading has enough, and a shop somebody can really open that offers none.
it('offers a loan for what wallet, savings and Trading together lack, and only for that', async () => {
  const at = async (most: Dec, now: Partial<PayNow> = {}, off: Way['off'] = null) => {
    scan('the code');
    const borrow = partial<BorrowPart>({
        owner: { read: () => 'one', watch: () => () => undefined },
        now: still({
          is: 'known',
          at: 1,
          value: partial<BorrowNow>({
            ...{
              asset: 'USDC',
              owed: '0',
              cost: '0',
              changes: 1,
              since: 1,
              yearly: '0.05',
              most: '0.2',
              least: '5',
              sells: null,
              mayLeave: '0',
            },
            coins: [{ coin: 'BTC', free: '0.1', behind: '0', price: '60000', room: '1200', soldBelow: '0.165', sellsAt: '0.75' }],
          }),
        }),
        open: { read: () => null, watch: () => () => undefined },
        toPay: { most: still({ is: 'known', at: 0, value: '500' }), set: () => true },
      }),
      page = await draw(
        { shop: async () => shop, price: async () => ({ ...price, amount: '64.95' }) },
        {
          now: { most: '50', saved: '40', beside: true, ...now },
          more: {
            account: still({ is: 'known', at: 2, value: partial<Account>({}) }),
            positions: still({ is: 'known', at: 2, value: [] }),
            person: partial<NonNullable<Plug['person']>>({ standing: still({ is: 'known', at: 1, value: { is: 'open' } as never }) }),
            money: partial<NonNullable<Plug['money']>>({
              ways: still({ is: 'known', at: 1, value: [] }),
              moves: still({ is: 'known', at: 1, value: [] }),
              preview: (() => ({ way: { fee: '1', most, off }, problems: [] })) as never,
            }),
            more: partial<NonNullable<Plug['more']>>({
              rooms: still({ is: 'known', at: 1, value: [{ name: 'borrow' }] as never }),
              part: async () => borrow as never,
            }),
          },
        },
      );
    const text = page.text();
    await page.end();
    return text;
  };
  const short = await at('3.5');
  // $10.00 and $40.00 of $64.95: $14.95 is missing, its transfer costs $1.00 and Trading has $3.50 of it.
  for (const words of [
    'Your wallet and savings are $14.95 short.',
    'You borrow$12.45',
    'Free in Trading$3.50',
    'You pay back$12.45 plus interest',
  ])
    expect(short).toContain(words);
  expect(await at('15.95')).not.toContain('You borrow');
  // Savings that are on take in what comes, and give back up to a millionth less: a cent more comes along.
  const on = await at('3.5', { savings: 'on' });
  expect(on).toContain('Your wallet and savings are $14.95 short.');
  expect(on).toContain('You borrow$12.46');
  // Catches: a loan although their own money lies in savings, or for dollars that can't leave Trading.
  expect(await at('3.5', { beside: undefined })).not.toContain('You borrow');
  expect(await at('3.5', { savings: 'reading' })).not.toContain('You borrow');
  expect(await at('0', {}, { words: 'Not real money. It can’t leave INTAFACED.', until: null, closed: true })).not.toContain('You borrow');
});

// Catches: on the phone the transfer's page stays over the payment after the money came, and one that came back is closed before anybody read why.
it.each(['arrived', 'failed'] as const)(
  'goes back to the payment by itself once its transfer has arrived, and only then: %s',
  async (end) => {
    scan('the code');
    const told = new Set<() => void>(),
      move = (state: string) =>
        ({ id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'wallet' }, state, arrives: '4.95' }) as Move;
    let now = { is: 'known' as const, at: 1, value: [move('moving')] };
    const page = await draw(
      { shop: async () => shop, price: async () => price },
      {
        now: { most: '10' },
        more: {
          money: partial<NonNullable<Plug['money']>>({
            ways: still({ is: 'known', at: 1, value: [] }),
            moves: { read: () => now, watch: (f) => (told.add(f), () => told.delete(f)) },
            preview: (() => ({ way: { fee: '1', most: '100', off: null }, problems: [] })) as never,
          }),
        },
      },
    );
    await page.press('View transfer');
    expect(page.bring.mock.calls).toEqual([[{ k: 'move', id: 'm' }]]);
    await act(async () => {
      now = { is: 'known', at: 2, value: [move(end)] };
      for (const tell of told) tell();
    });
    expect(page.bring.mock.calls.slice(1)).toEqual(end === 'arrived' ? [[null]] : []);
    await page.end();
  },
);

// Catches: a second payment after a lost answer, and one number for two different prices.
it('tries again under a new number only after a clear no; else it looks the payment up', async () => {
  scan('the code');
  const no = Object.assign(new Error('The price has changed.'), { name: 'AbroadNo' }),
    pay = vi.fn<AbroadPart['pay']>().mockRejectedValueOnce(no).mockRejectedValueOnce(new Error('gone')),
    page = await draw({ shop: async () => shop, price: async () => price, pay });
  await act(async () => page.holds()!.click());
  expect(page.text()).toContain('The price has changed.');
  expect(page.to).not.toHaveBeenCalled();
  await act(async () => page.holds()!.click());
  const [first, second] = pay.mock.calls.map(([id]) => id);
  expect(second).not.toBe(first);
  expect(page.to).toHaveBeenCalledWith(`shop/from-wallet-${second}`);
  await page.end();
});

it.each<[AbroadPaid['state'], string, boolean]>([
  ['held', 'Set aside for Krua Nueng. We’re waiting to hear that it arrived.', false],
  ['paid', '$14.95 left your wallet, $0.29 of it for us.', true],
  ['returned', 'Not paid. The money is back in your wallet. It is $14.95.', false],
  ['missed', 'Not paid. Nothing left your wallet.', false],
  ['unclear', 'We can’t see right now whether it is paid. Don’t pay again yet.', false],
])('a payment that is %s says so, and "Paid" only when it is', async (state, words, isPaid) => {
  const page = await draw({ look: async () => ({ ...paid, state }) }, { id: 'from-wallet-1' });
  expect(page.text()).toContain('Simulated money. Not a real payment.');
  expect(page.text()).toContain(words);
  expect(/Paid\w{3} \d|Paid\d/.test(page.text()) || !!document.querySelector('.py-state svg')).toBe(isPaid);
  await page.end();
});

// Catches: a receipt that says dollars left the wallet of somebody who paid with another person's card, or that shows what it was for as the amount.
it.each<[string | undefined, string]>([
  [undefined, '$14.95 left your wallet'],
  ['ada', 'Paid with @ada’s card. Nothing left your wallet.'],
])('the receipt of a card at our own till says the dollars, what it was for and whose they were: %s', async (sharedBy, words) => {
  const page = await draw(
    { look: async () => ({ ...paid, way: 'card', ours: null, total: 'Coffee', state: 'paid', ...(sharedBy && { sharedBy }) }) },
    { id: 'from-wallet-1' },
  );
  expect(page.text()).toContain('$14.95Coffee');
  expect(page.text()).toContain(words);
  await page.end();
});

// Catches: a receipt that still says all of it left the wallet, and an open one that never hears of a later refund.
it('the receipt of a card at our own till says each part that came back, and goes on asking until all of it has', async () => {
  vi.useFakeTimers({ now: 1_798_900_000_000 });
  const back = (amount: string, at: number) => ({ amount, at });
  let backs: AbroadPaid['backs'] = [];
  const look = vi.fn(async () => ({
    ...paid,
    way: 'card' as const,
    ours: null,
    total: 'Coffee',
    state: 'paid' as const,
    final: true,
    backs,
  }));
  const later = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
  try {
    const page = await draw({ look }, { id: 'from-wallet-1' });
    expect(page.text()).toContain('$14.95 left your wallet.');
    expect(page.text()).not.toContain('came back');
    backs = null;
    await later(10_000);
    expect(page.text()).toContain('Refunds couldn’t be read. Activity may have them.');
    backs = [back('3.33', 1_798_800_000_000)];
    await later(10_000);
    expect(page.text()).toMatch(/Paid\d.*\$14\.95 left your wallet\.\$3\.33 came back \d+ \w+, \d\d:\d\d/);
    backs = [...backs, back('11.62', 1_798_890_000_000)];
    await later(10_000);
    expect(page.text()).toMatch(/Refunded\$14\.95 left your wallet\.\$3\.33 came back .*\$11\.62 came back/);
    expect(document.querySelector('.py-state svg')).toBeNull();
    look.mockClear();
    await later(30_000);
    expect(look).not.toHaveBeenCalled();
    await page.end();
  } finally {
    vi.useRealTimers();
  }
});

it('says of a shop nobody here can pay what its code claims, and offers no hold', async () => {
  scan('the code');
  const page = await draw({ shop: async () => null });
  for (const words of ['From the code · Not verified', 'Som Tam', 'Only simulated shops can be paid so far.'])
    expect(page.text()).toContain(words);
  expect(page.holds()).toBeNull();
  await page.end();
});

// Catches: a bill of six dollars that is read as six thousand.
it('reads an amount the way people there write it, and never guesses', () => {
  for (const [typed, currency, is] of [
    ['6.40', 'SGD', '6.40'],
    ['6,4', 'SGD', '6.4'],
    ['1,234.50', 'SGD', '1234.50'],
    ['1,234', 'THB', '1234'],
    ['1 234', 'THB', '1234'],
    ['1.234,50', 'BRL', '1234.50'],
    ['1.234', 'BRL', '1234'],
    ['32,5', 'BRL', '32.5'],
    ['6.405', 'SGD', null],
    ['6,405', 'BRL', null],
    ['1,23,4', 'INR', null],
    ['1,234,5', 'SGD', null],
    ['1.234.5', 'SGD', null],
    ['0', 'SGD', null],
    ['0.00', 'SGD', null],
    ['-5', 'SGD', null],
    ['5 THB', 'THB', null],
    ['007', 'SGD', null],
    ['', 'SGD', null],
  ] as const)
    expect([typed, currency, localAmount(typed, currency)]).toEqual([typed, currency, is]);
});

// Catches: a payment whose receipt can't be opened again once its page is closed, so that a shop that heard nothing is paid a second time.
it('leads back to the receipt of what was paid lately', async () => {
  scan(null);
  const page = await draw({
    codes: async () => [
      partial<Awaited<ReturnType<AbroadPart['codes']>>[number]>({ code: 'a', name: 'Som Tam', country: 'Thailand', about: '' }),
    ],
    lately: async () => ({
      lost: false,
      paid: [
        { ...paid, id: 'one' },
        { ...paid, id: 'two', shop: 'Ran Song', state: 'paid' },
        { ...paid, id: 'three', way: 'shop', shop: 'Kopi Satu', total: 'Rp 45,000', state: 'paid' },
        { ...paid, id: 'four', way: 'card', shop: 'Our own till', total: 'Coffee', state: 'paid' },
      ],
    }),
  });
  expect(page.text()).toContain('Krua Nueng · THB 462.00Paying');
  // That list stands beside the codes of shops. What a card paid at our own till is under Recent payments.
  expect(page.text()).not.toContain('Our own till');
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Ran Song'))!.click());
  expect(page.to).toHaveBeenCalledWith('shop/from-wallet-two');
  await act(async () =>
    [...document.querySelectorAll('button')]
      .filter((b) => b.textContent?.includes('Kopi Satu · Rp 45,000'))
      .at(-1)!
      .click(),
  );
  expect(page.to).toHaveBeenLastCalledWith('shop/three');
  await page.end();
});

// Catches #23796 for a payment out of the wallet, and "nothing was paid" while it may still be on its way.
it('comes back to a payment that the page left on its way, and never calls it unpaid too early', async () => {
  scan('the code');
  const left = keepsLeft(),
    pay = vi.fn<AbroadPart['pay']>(() => new Promise(() => undefined)),
    first = await draw({ shop: async () => shop, price: async () => price, pay }, { left });
  await act(async () => first.holds()!.click());
  await first.end();
  scan(null);
  const look = vi.fn<AbroadPart['look']>(async () => null),
    lately = async () => ({ paid: [], lost: false }),
    back = () => draw({ look, pay, lately }, { left }),
    early = await back();
  expect(look).toHaveBeenCalledWith(pay.mock.calls[0]![0]);
  expect(early.text()).toContain('Checking this payment. Don’t pay again.');
  expect(early.text()).not.toContain('Nothing was paid');
  await early.end();
  look.mockResolvedValue(paid);
  const held = await back();
  for (const words of ['Krua Nueng', 'THB 462.00', 'Paying']) expect(held.text()).toContain(words);
  await held.end();
  look.mockResolvedValue({ ...paid, state: 'paid', final: true });
  const over = await back();
  for (const words of ['Krua Nueng', 'THB 462.00', 'Paid', '$14.95 left your wallet']) expect(over.text()).toContain(words);
  await over.end();
  const next = await back();
  expect(next.text()).not.toContain('Krua Nueng');
  expect(next.text()).toContain('Pay a shop');
  await next.end();
  expect(pay).toHaveBeenCalledTimes(1);
});
