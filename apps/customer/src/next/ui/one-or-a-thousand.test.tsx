// @vitest-environment happy-dom
/** "1.000" is one dollar to half the world and a thousand to the other half. Every field that leads to a review asks, and until it is answered no amount goes anywhere. TEST figures. */
import './desk/no-owner-stacks.testkit.ts';
import { act, useState, type ContextType, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fieldReads, type Counts } from '../base/command/field-number.ts';
import { NOT_YET, still } from '../base/known.ts';
import type { Account, Draft, Holding, Market, Plug, Preview, Quote } from '../plug.ts';
import type { Asset } from '../plug/markets.ts';
import type { Money, MoneyDraft, MoneyPreview, Sale, SaleAsk, Way } from '../plug/money.ts';
import type { PayDraft, Payee, PayNow } from '../plug/pay.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { TicketLink } from './desk/Link.tsx';
import { Ticket } from './desk/parts/Ticket.tsx';
import { Form as MacMoney, type Till } from './glass/money-form.tsx';
import { SwapForm } from './glass/stage-forms.tsx';
import type { PayAsked } from './pay/form.ts';
import { GlassPay } from './pay/glass.tsx';
import { PhonePay } from './pay/phone.tsx';
import { ShiftForm } from './phone/forms.tsx';
import { Opens } from './phone/opens.ts';

const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T) => still({ is: 'known' as const, value, at: Date.now() });

// Catches: 58.068 typed as the price of a coin worth 47,000 and read as 58 dollars; 1.000 read as one dollar; and a number that was clear before, asked now.
it.each<[string, Counts | undefined, string]>([
  ['1.000', 'dollars', '1.000?'],
  ['58.068', 'dollars', '58.068?'],
  ['1000', 'dollars', '1000'],
  ['1,000', 'dollars', '1000'],
  ['1,000.00', 'dollars', '1000.00'],
  ['1.000,50', 'dollars', '1000.50'],
  ['0,5', 'dollars', '0.5'],
  ['0.5', 'dollars', '0.5'],
  ['0.125', 'dollars', '0.125'],
  ['58.068', { near: '47000' }, '58068'],
  ['58,068', { near: '47000' }, '58068'],
  ['1.234', { near: '1.2' }, '1.234'],
  ['1,234', { near: '1.2' }, '1.234'],
  ['1.500', { most: '10' }, '1.500'],
  ['1.500', { most: '2000' }, '1.500?'],
  ['1,234', { most: '10' }, '1234'],
  ['1,200', { most: '500' }, '1200'],
  ['1,200', 'dollars', '1200'],
  ['$1.000', { most: '10' }, '$1.000?'],
  ['1.500 btc', 'dollars', '1.500 btc?'],
])('reads %s, where it counts %o, as %s', (typed, counts, is) => expect(fieldReads(typed, counts)).toBe(is));
// Catches: a keyboard with a comma and no point that can't write 1.234 coins.
it('reads a comma on the phone by what there is', () =>
  expect(['1,234', '1,000'].map((typed) => fieldReads(typed, { most: '10' }, true))).toEqual(['1.234', '1000']));

let box: HTMLElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const draw = (page: JSX.Element) => act(async () => root.render(page));
const rest = () => act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
const type = async (input: HTMLInputElement, raw: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, raw);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await rest();
};
const two = () => [...box.querySelectorAll<HTMLButtonElement>('.which-number button')];

const way = partial<Way>({
  asset: 'USDC',
  from: 'trading',
  to: 'wallet',
  most: '90000',
  off: null,
  needs: [],
  dangers: [],
  fee: '0',
  feeWords: 'TEST',
});
const seen: string[] = [];
const plug = partial<Plug>({
  mode: 'test',
  who: live({ as: 'person', name: 'TEST', blocked: null }) as never,
  account: live(partial<Account>({ equity: '90000', free: '90000', marginUsed: '0' })),
  positions: live([]),
  orders: live([]),
  fills: live([]),
  holds: live([]),
  holdings: live([]),
  markets: live([]),
  money: partial<Money>({
    ways: live([way]) as never,
    places: live([]),
    gaps: live([]),
    moves: live([]),
    people: live([]),
    preview: (d: MoneyDraft) => {
      if ('amount' in d && d.amount) seen.push(d.amount);
      return partial<MoneyPreview>({ amount: '1', fee: '0', arrives: '1', problems: [], from: null, to: null, risk: null });
    },
  }),
  pay: partial<NonNullable<Plug['pay']>>({
    now: live(partial<PayNow>({ most: '90000', off: null })) as never,
    people: live([]),
    items: live([]),
    look: (d: PayDraft) => {
      if ('amount' in d) seen.push(d.amount);
      return [];
    },
  }),
});
function Mac(): JSX.Element {
  const [t, put] = useState<Till>({
    mode: 'move',
    from: 'trading',
    to: 'wallet',
    text: '',
    asset: 'USDC',
    who: null,
    note: '',
    pay: 'wallet',
  });
  return <MacMoney t={t} set={(x) => put((was) => ({ ...was, ...x }))} />;
}
const ann = [partial<Payee>({ handle: 'ann' })];
const house = (page: JSX.Element): JSX.Element => (
  <HouseIs.Provider value={partial<House>({ plug, leave: vi.fn() })}>
    <Opens.Provider value={vi.fn()}>{page}</Opens.Provider>
  </HouseIs.Provider>
);

// Catches: $1 or $58.068 that leaves where somebody wrote a thousand or fifty-eight thousand, and the other way round, because the field chose for them.
describe.each<[name: string, () => JSX.Element, string]>([
  ['a payment on the laptop', () => <GlassPay asked={{ way: 'pay', who: ann }} address={() => {}} flows={() => {}} />, 'input'],
  ['a payment on the phone', () => <PhonePay asked={{ way: 'pay', who: ann }} at={1} />, 'input'],
  ['a withdrawal on the laptop', () => <Mac />, '.m-form input[inputmode="decimal"]'],
  ['a withdrawal on the phone', () => <ShiftForm from="trading" to="wallet" at={1} />, '.f-amount input'],
])('%s', (name, page, at) => {
  it('asks which amount it is, and takes none until one is chosen', async () => {
    await draw(house(page()));
    const field = () => box.querySelector<HTMLInputElement>(at)!;
    for (const [raw, small, large] of [
      ['1.000', '1', '1000'],
      ['58.068', '58.068', '58068'],
    ] as const) {
      seen.length = 0;
      await type(field(), raw);
      expect(seen).toEqual([]);
      expect(field().value).toBe(raw);
      expect(two()).toHaveLength(2);
      for (const [i, is] of [small, large].entries()) {
        await type(field(), '');
        await type(field(), raw);
        seen.length = 0;
        await act(async () => two()[i]!.click());
        await rest();
        // A payment has no part of a cent: that one is refused in words, as it is where it was typed in full.
        expect(new Set(seen)).toEqual(new Set(name.includes('payment') && is === '58.068' ? [] : [is]));
        expect(two()).toEqual([]);
      }
    }
  });
  it('goes on as before where there is one reading', async () => {
    await draw(house(page()));
    for (const [raw, is] of [
      ['1.000,50', '1000.50'],
      ['0,5', '0.5'],
      ['1000', '1000'],
      ['1,000.00', '1000.00'],
    ] as const) {
      seen.length = 0;
      await type(box.querySelector<HTMLInputElement>(at)!, raw);
      expect(new Set(seen)).toEqual(new Set([is]));
      expect(two()).toEqual([]);
    }
  });
});

// Catches: "1,500" of a shared bill of $1,000 read as $1.50, with the rest asked of the others.
it.each([
  ['the laptop', (a: PayAsked) => <GlassPay asked={a} address={() => {}} flows={() => {}} />],
  ['the phone', (a: PayAsked) => <PhonePay asked={a} at={1} />],
])('a share on %s is asked like any amount, and one above the bill is refused', async (_, page) => {
  const bob = partial<Payee>({ handle: 'bob' });
  await draw(house(page({ way: 'split', amount: '1000', who: [...ann, bob] })));
  const share = () => box.querySelector<HTMLInputElement>('input[aria-label$=" pays"]')!;
  await type(share(), '1,500');
  expect(two()).toEqual([]);
  expect(box.textContent).toMatch(/more than the bill/);
  await type(share(), '1.000');
  expect(two().map((b) => b.textContent)).toEqual(['$1', '$1,000']);
  expect([...box.querySelectorAll('button')].some((b) => b.textContent?.startsWith('Which amount do you mean?'))).toBe(true);
});

// Catches: "$1.000" in a form that counts coins, answered with "1,000", and then 1,000 coins on the way to the market instead of 1,000 dollars of them.
it.each([
  ['$1.000', ['$1', '$1,000'], '20'],
  ['1.000 usd', ['1 usd', '1,000 usd'], '20'],
  ['1.000 sol', ['1 sol', '1,000 sol'], '1000'],
  ['1.000', ['1 SOL', '1,000 SOL'], '1000'],
])('selling from the wallet, %s stays what it was typed as', async (raw, offers, sold) => {
  const sol = partial<Asset>({ id: 'SOL', symbol: 'SOL', name: 'Solana', main: 'SOL-PERP', own: null, markets: [] }),
    look = vi.fn(({ amount }: SaleAsk) =>
      partial<Sale>({
        asset: 'SOL',
        amount: amount === 'all' ? '5000' : amount,
        price: '50',
        value: '1',
        fee: '0',
        gets: '1',
        left: '0',
        have: '5000',
        problem: null,
      }),
    );
  const asked = () => [...new Set(look.mock.calls.map(([one]) => one.amount))].filter((n) => n !== 'all');
  await draw(
    <HouseIs.Provider
      value={partial<House>({
        plug: {
          ...plug,
          daily: partial<NonNullable<Plug['daily']>>({ asset: () => live(sol) }),
          holdings: live([partial<Holding>({ asset: 'SOL', where: 'wallet', amount: '5000', free: '5000' })]),
          quote: () => NOT_YET,
          money: { ...plug.money!, sale: partial<NonNullable<Money['sale']>>({ look }) },
        },
        leave: vi.fn(),
      })}
    >
      <SwapForm id="SOL" way="sell" />
    </HouseIs.Provider>,
  );
  await type(box.querySelector<HTMLInputElement>('.big input')!, raw);
  expect(asked()).toEqual([]);
  expect(two().map((b) => b.textContent)).toEqual(offers);
  await act(async () => two()[1]!.click());
  expect(asked()).toEqual([sold]);
});

// Catches: an order for $1 or at 58 dollars out of "1.000" and "58.068" on the desk.
it('the ticket on the desk asks for the size, and reads the price that lies near the market', async () => {
  const market: Market = {
      name: null,
      group: 'crypto',
      closed: null,
      id: 'BTC-PERP',
      kind: 'perp',
      base: 'BTC',
      quote: 'USDC',
      open: true,
      sizeStep: '0.00001',
      priceStep: () => '1',
      minValue: '10',
      maxLeverage: 40,
    },
    drafts: Draft[] = [],
    saved = new Map<string, unknown>([['desk:order-unit', 'quote']]),
    review = vi.fn(),
    desk = partial<Plug>({
      ...plug,
      money: partial<Money>({ hasTraded: live(true) as never }),
      markets: live([market]),
      quote: () => live(partial<Quote>({ mark: '47000', ask: '47001', bid: '46999', low24h: '46000', high24h: '48000' })),
      book: () => NOT_YET,
      candles: () => ({ ...NOT_YET, older: async () => false }),
      past: live([]) as never,
      preview: (d: Draft) => {
        drafts.push(d);
        return partial<Preview>({
          problems: [],
          size: '0.02',
          value: '1000',
          effect: 'opens',
          after: { equity: '90000', marginUsed: '0', free: '90000' } as never,
          before: { equity: '90000', marginUsed: '0', free: '90000' } as never,
          liquidation: { after: null, before: null },
        });
      },
      kept: <T,>(name: string, first: T) => ({
        ...live((saved.get(name) as T | undefined) ?? first),
        set: (value: T) => void saved.set(name, value),
      }),
    });
  await draw(
    <Engine.Provider value={desk}>
      <Shell.Provider value={partial<NonNullable<ContextType<typeof Shell>>>({ market: market.id, review })}>
        <TicketLink>
          <Ticket m={market} />
        </TicketLink>
      </Shell.Provider>
    </Engine.Provider>,
  );
  const size = () => box.querySelector<HTMLInputElement>('.field:has(.unitNow) input')!,
    amounts = () => new Set(drafts.flatMap((d) => (d.do === 'open' && 'amount' in d.size ? [d.size.amount] : []))),
    go = () => act(async () => box.querySelector<HTMLButtonElement>('.orderAction .cta')!.click());
  await type(size(), '20');
  drafts.length = 0;
  await type(size(), '1.000');
  expect(amounts()).toEqual(new Set());
  await go();
  expect(review).not.toHaveBeenCalled();
  expect(two().map((b) => b.textContent)).toEqual(['$1', '$1,000']);
  await act(async () => two()[1]!.click());
  await rest();
  expect(amounts()).toEqual(new Set(['1000']));
  await go();
  expect(review.mock.lastCall![0]).toMatchObject({ do: 'open', size: { amount: '1000' } });
  await type(size(), '0,5');
  expect(drafts.at(-1)).toMatchObject({ size: { amount: '0.5' } });
});
