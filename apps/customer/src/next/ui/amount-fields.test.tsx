// @vitest-environment happy-dom
/** Every field for an amount, outside the order and the payment: "1.000" is asked there too, and never taken for one dollar. TEST figures. */
import { overviews } from '@intafaced/savings-contract/examples';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../base/known.ts';
import type { Bill, Dec, Plug } from '../plug.ts';
import type { Account, Allowance, Helped, Offer as Kept } from '../plug/protected.ts';
import type { ReplayScenarioPublic } from '../plug/replay.ts';
import type { BorrowNow, BorrowPart } from '../plug/rooms/borrow.ts';
import type { Came, GetPaidPart, Morning, Offer } from '../plug/rooms/get-paid.ts';
import type { LimitsPart, Ward } from '../plug/rooms/limits.ts';
import type { SavingsPart } from '../plug/rooms/savings.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { useAmount } from './columns/which-number.tsx';
import { BillsPane } from './glass/money-bills.tsx';
import { MobileTicket } from './replay/mobile-ticket.tsx';
import { Back, type Borrow } from './rooms/borrow/parts.tsx';
import { goodMost, Most } from './rooms/card/parts.tsx';
import { HereIs, type Here } from './rooms/get-paid/kit.tsx';
import { OfferPage } from './rooms/get-paid/offer.tsx';
import { Receipt } from './rooms/get-paid/receipt.tsx';
import { Daily } from './rooms/limits/parts.tsx';
import { Level, type Savings } from './rooms/savings/parts.tsx';
import { Draw } from './you/kept/allow.tsx';

const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T) => still({ is: 'known' as const, value, at: Date.now() });

let box: HTMLElement, root: ReturnType<typeof createRoot>;
const sent: unknown[] = [];
/** Whatever is done with the amount ends here. */
const takes = (amount: unknown): void => void sent.push(amount);
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sent.length = 0;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});
const button = (words: string) => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith(words)),
  press = (words: string) => act(async () => button(words)?.click()),
  two = () => [...box.querySelectorAll<HTMLButtonElement>('.which-number button')],
  type = (at: string, raw: string) =>
    act(async () => {
      const field = box.querySelector<HTMLInputElement>(at)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, raw);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });

const offer = partial<Offer>({
    id: 'o1',
    code: 'c1',
    title: 'TEST',
    amount: '50',
    kind: 'once',
    state: 'open',
    every: null,
    got: '0',
  } as Partial<Offer>),
  came = partial<Came>({
    id: 'p1',
    code: 'c1',
    from: 'ann',
    for: 'TEST',
    amount: '5000',
    left: '5000',
    back: '0',
    backComing: '0',
    wallet: '0x1',
    final: true,
    at: '2027-01-01T00:00:00Z',
  } as Partial<Came>),
  morning = partial<Morning>({ buys: [], offers: [offer], came: [], needs: [], short: [], more: 0 }),
  paid = (page: JSX.Element) => (
    <HereIs.Provider
      value={partial<Here>({
        engine: partial<GetPaidPart>({
          urlOf: () => 'https://example.test/pay/c1',
          wallet: { read: () => null, watch: () => () => undefined },
          sale: () => live({ offer, came: [came] }) as never,
          giveBack: async (_, amount) => (takes(amount), { done: came }) as never,
          change: async (_, to) => (takes('amount' in to && to.amount), { done: offer }) as never,
        }),
        to: vi.fn(),
        trade: vi.fn(),
        spends: false,
        Box: ({ children }) => <section>{children}</section>,
        Hold: ({ children, off, go }) => (
          <button type="button" disabled={off} onClick={go}>
            {children}
          </button>
        ),
      })}
    >
      {page}
    </HereIs.Provider>
  ),
  loan: BorrowNow = {
    asset: 'USDC',
    owed: '5000',
    cost: '0',
    changes: 3,
    since: 10,
    yearly: '0.05',
    most: '0.2',
    least: '20',
    coins: [],
    sells: null,
    mayLeave: '9000',
  },
  ward: Ward = { offSince: null, day: '1500', start: '1500', most: '5000', wentOut: '0', left: '1500', frees: [], next: null },
  may = partial<Allowance>({
    who: { address: `0x${'a'.repeat(40)}`, name: null },
    asset: 'USDC',
    left: '5000',
    total: '5000',
    until: Date.now() + 9e8,
    only: [],
  } as Partial<Allowance>),
  hour = partial<ReplayScenarioPublic>({
    id: 'TEST',
    source: 'recorded',
    free: '5000',
    takerFeeBps: '4.5',
    orders: [],
    ordersWhole: true,
    positions: [],
    markets: [
      {
        symbol: 'BTC-PERP',
        coin: 'BTC',
        szDecimals: 4,
        maxLeverage: 50,
        onlyIsolated: false,
        tickSize: '0.1',
        lotSize: '0.0001',
        markPrice: '50000',
        bid: '50000',
        ask: '50000',
      },
    ],
  } as Partial<ReplayScenarioPublic>),
  long = {
    symbol: 'BTC-PERP',
    coin: 'BTC',
    side: 'long',
    size: '1',
    marginMode: 'isolated',
    entryPrice: '50000',
    markPrice: '50000',
    liquidationPrice: '20000',
  },
  replay = (positions: readonly unknown[]) => (
    <MobileTicket
      scenario={{ ...hour, positions: positions as never }}
      selectedSymbol="BTC-PERP"
      running={false}
      onRun={(d) => takes(d?.kind === 'margin' ? d.amount : d?.kind === 'open' ? d.size : d?.kind === 'protect' ? d.stopPrice : d)}
    />
  );
function CardLimit(): JSX.Element {
  const [most, set] = useState('');
  return (
    <>
      <Most value={most} set={set} />
      <button type="button" disabled={!goodMost(most)} onClick={() => takes(most)}>
        Save
      </button>
    </>
  );
}

const at = (label: string): string => `input[aria-label="${label}"]`;
// Catches: a refund, a price, a limit, a bill or an order value of $1 where somebody wrote a thousand.
it.each<[name: string, page: () => JSX.Element, field: string, first: readonly string[], then: readonly string[], is?: string]>([
  ['a refund', () => paid(<Receipt code="c1" id="p1" />), at('Refund amount'), ['Refund'], ['Hold to refund']],
  ['the price of a link', () => paid(<OfferPage offer={offer} morning={morning} />), at('New price'), ['Change price'], ['Save price']],
  [
    'what is taken from an allowance',
    () => (
      <Draw
        of={partial<Helped>({ account: partial<Account>({ address: '0xkept', restsUntil: null, now: 0 }), may: [may] })}
        phone={false}
      />
    ),
    at('Amount in USDC'),
    [],
    ['Review'],
  ],
  [
    'a loan paid back',
    () => (
      <Back
        is={{ busy: null, press: (_: string, go: () => unknown) => Promise.resolve(go()) } as never as Borrow}
        engine={partial<BorrowPart>({ repay: async ({ amount }) => (takes(amount), null) as never })}
        now={loan}
      />
    ),
    'input',
    [],
    ['Repay'],
  ],
  [
    'what stays out of savings',
    () => (
      <Level
        is={{ busy: null, press: (_: string, go: () => unknown) => Promise.resolve(go()) } as never as Savings}
        engine={partial<SavingsPart>({ on: async ({ keep }) => (takes(keep), null) as never })}
        now={{ ...overviews.off, held: null }}
      />
    ),
    'input',
    [],
    ['Turn on savings'],
  ],
  [
    'a daily limit',
    () => (
      <Daily
        engine={partial<LimitsPart>({ ward: live(ward), day: async (x: Dec | null) => (takes(x), true) })}
        head={(x) => <h2>{x}</h2>}
      />
    ),
    at('Another limit in dollars'),
    ['Another'],
    ['$1,000 a day'],
  ],
  ['the limit of a card', () => <CardLimit />, at('Custom amount'), [], ['Save']],
  ['a bill', () => <BillsPane />, 'input[placeholder="2500"]', ['+ Add bill'], ['Save bill']],
  ['the order value in a replay', () => replay([]), 'input', [], ['Review decision', 'Run both futures'], '0.02'],
  ['the margin in a replay', () => replay([long]), at2('Amount'), ['Add margin'], ['Review decision', 'Run both futures']],
])('asks which amount %s is, and sends none before one is chosen', async (_, page, field, first, then, is = '1000') => {
  const plug = partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: 'TEST', blocked: null }) as never,
    bills: { ...live<readonly Bill[]>([]), set: (all: readonly Bill[]) => void (all.length && takes(all.at(-1)!.amount)) } as never,
    person: partial<NonNullable<Plug['person']>>({ standing: live({ is: 'open' }) as never }),
    protected: partial<NonNullable<Plug['protected']>>({
      offer: live(partial<Kept>({ everyday: '0xday' })),
      accounts: live([]),
      looked: live([]),
      helps: live([]),
      key: NOT_YET,
      review: async (order) => (takes('amount' in order && order.amount), { refused: 'next.test', words: 'TEST' }) as never,
    }),
  });
  await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug, leave: vi.fn() })}>{page()}</HouseIs.Provider>));
  for (const one of first) await press(one);
  if (_ === 'a bill') await type('input[placeholder="Rent on the 1st"]', 'Rent');
  await type(field, '1.000');
  for (const one of then) await press(one);
  expect(sent).toEqual([]);
  expect(two()).toHaveLength(2);
  await act(async () => two()[1]!.click());
  for (const one of then) await press(one);
  expect(sent).toEqual([is]);
});

// Catches: a stop at 48 dollars for Bitcoin at 50,000, refused or taken, where somebody wrote 48.000.
it('reads the stop of a replay by the price of then', async () => {
  await act(async () => root.render(replay([long])));
  await type(at2('Stop price'), '48.000');
  await press('Review decision');
  await press('Run both futures');
  expect(sent).toEqual(['48000']);
});

// Catches: "1.000" typed as a percent, and one dollar out of it once the same field counts dollars.
it('asks again when a percent becomes dollars', async () => {
  function Share(): JSX.Element {
    const [value, set] = useState(''),
      [dollars, turn] = useState(false),
      { field, which } = useAmount(value, set, dollars ? {} : { counts: null });
    return (
      <>
        <input {...field} />
        {which}
        <button type="button" onClick={() => turn(true)}>
          Dollars
        </button>
        <output>{value}</output>
      </>
    );
  }
  await act(async () => root.render(<Share />));
  await type('input', '1.000');
  expect(two()).toHaveLength(0);
  await press('Dollars');
  expect(two().map((b) => b.textContent)).toEqual(['$1', '$1,000']);
  await act(async () => two()[1]!.click());
  expect(box.querySelector('output')!.textContent).toBe('1000');
});

// Catches: the next field for an amount that reads what is typed by itself. What counts no money is named here with its reason.
it('no field reads an amount by itself', () => {
  const OTHERS: Readonly<Record<string, string>> = {
      'ui/alerts/Condition.tsx': 'the length of an indicator',
      'ui/desk/chart/Drops.tsx': 'the length of an indicator',
      'ui/desk/look/Field.tsx': 'asks itself, as the field of the desk',
      'ui/desk/parts/ScanMenu.tsx': 'what a list of markets is narrowed to',
      'ui/first/percent.tsx': 'a percent',
      'ui/follow/parts.tsx': 'hands it to the shared one',
      'ui/lab/parts.tsx': 'a percent, and dollars by the shared one',
      'ui/pay/phone.tsx': 'hands it to the shared one',
      'ui/phone/forms.tsx': 'hands it to the shared one of the phone',
      'ui/phone/pro.tsx': 'hands it to the shared one of the phone',
      'ui/rooms/get-paid/invoice.tsx': 'asks in the words of the counter, speech/meant.tsx',
      'ui/rooms/pay/abroad.tsx': 'the money of another country, by how it is written there',
      'ui/rooms/pay/bring.tsx': 'hands it to the shared one',
      'ui/rooms/pay/shop-joins.tsx': 'asks in the words of the counter, speech/meant.tsx',
      'ui/rooms/shop/money.tsx': 'asks in the words of the counter, speech/meant.tsx',
      'ui/rooms/till/counter.tsx': 'asks in the words of the counter, speech/meant.tsx',
      'ui/rooms/till/sale.tsx': 'asks in the words of the counter, speech/meant.tsx',
    },
    next = join(import.meta.dirname, '..'),
    alone = readdirSync(join(next, 'ui'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !/\.(?:test|testkit)\./.test(file))
      .map((file) => `ui/${file}`)
      .filter((file) =>
        readFileSync(join(next, file), 'utf8')
          .split('<input')
          .slice(1)
          .some((rest) => {
            const tag = rest.split(/\/>/)[0]!;
            return tag.includes('"decimal"') && /onChange=\{(?!typed\.onChange\})/.test(tag);
          }),
      );
  expect(alone.filter((file) => !OTHERS[file])).toEqual([]);
});
function at2(placeholder: string): string {
  return `input[placeholder="${placeholder}"]`;
}
