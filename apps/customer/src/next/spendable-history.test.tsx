// @vitest-environment happy-dom
/**
 * One history of spendable money: a limit, a hold, its release, the last cent. Six open surfaces follow it: Money, Pay and Search, on the laptop and the phone.
 *
 * Real here: `haveOf` (balance and holds), `createPay` (limit and promises), `createSpend`, and the components themselves. Made up: what the services answer.
 * Rendered means drawn by the real component into happy-dom, without layout: this is no walk, and no picture of a screen.
 * Every expected amount was worked out by hand, in millionths of a dollar, and is read from no production code.
 *
 * Not covered: the connector of a person's own assistant, because it has no tool that says what can be spent (the last test). Search tells the figure and
 * why, and not what is promised or set aside. All of this only tells: whether a payment may go is asked of `pay.look`, apart from every figure.
 */
import { emptyOverview, payment, paidTo, repeats, toSign } from '@intafaced/personal-pay-contract/examples';
import type { Overview } from '@intafaced/personal-pay-contract';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from './base/still.ts';
import { cell } from './live/cell.ts';
import { haveOf, type Aside, type Coin, type Have, type Network } from './live/money/have.ts';
import { written } from './live/money/cents.ts';
import { createPay, type PayDeps } from './live/pay/index.ts';
import { tools } from './live/rooms/your-ai/tools.ts';
import type { Reading } from './live/services.ts';
import { createSpend } from './live/spend/index.ts';
import { derive, type Store } from './live/store.ts';
import type { Account, Known, Live, Plug } from './plug.ts';
import type { Activity, Money } from './plug/money.ts';
import type { PayDraft } from './plug/pay.ts';
import type { Standing } from './plug/person.ts';
import type { PayPart } from './plug/rooms/pay.ts';
import type { SpendNow } from './plug/spend.ts';
import { HouseIs, type House } from './ui/columns/kit.tsx';
import { MoneyRoom as LaptopMoney } from './ui/glass/money.tsx';
import { Palette, useCommand } from './ui/glass/palette.tsx';
import type { RoomProps } from './ui/glass/stage.tsx';
import { Dock } from './ui/phone/dock.tsx';
import { MoneyRoom as PhoneMoney } from './ui/phone/room-money.tsx';
import { Pay as LaptopPay } from './ui/rooms/pay/laptop.tsx';
import { PayPhone } from './ui/rooms/pay/phone.tsx';
import { Line } from './ui/sheet/moment.ts';

// A drawing on a canvas, and nothing here is about it.
vi.mock('./ui/glass/money-picture.tsx', () => ({ CENT: 0.01, Picture: ({ children }: { children?: unknown }) => children }));
vi.mock('./ui/phone/lens.tsx', () => ({ Lens: () => null }));

const partial = <T,>(some: Partial<T>): T => some as T,
  /** The examples of the contract are of this moment. */
  NOW = Date.parse(payment(1, 'to_sign').createdAt) + 1_000,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
  /** Millionths of a dollar, as a service writes them. */
  usdc = (atoms: bigint): string => `${atoms / 1_000_000n}.${String(atoms % 1_000_000n).padStart(6, '0')}`,
  coin = (asset: string, amount: string): Coin => ({ asset, amount, sure: true });

/** What the services say. `hold`: card purchases that no shop has collected. `left`: of the limit for 24 hours, which counts everything together. */
interface Says {
  readonly hold: bigint;
  readonly left: bigint;
}
const SPENDING = 140_509_999n,
  RENT = 15_000_000n,
  WALLET = 80_254_999n,
  PROMISED = 10_000_000n,
  CHAIN = emptyOverview.standing.chainId;

function account(first: Says) {
  const bill: Aside = { id: 'rent', for: 'bills', bill: { name: 'Rent', due: NOW + 3 * 86_400_000 }, coin: coin('USDC', usdc(RENT)) },
    networks: Network[] = [
      {
        chainId: CHAIN,
        name: 'Base',
        unread: [],
        gas: 'ETH',
        coins: { at: NOW, value: [coin('USDC', usdc(WALLET)), coin('ETH', '0.01')] },
      },
    ],
    haveNow = ({ hold, left }: Says): Have =>
      haveOf(
        {
          address: '0xme',
          exchange: 'TEST',
          trading: { at: NOW, value: { coins: [], leaves: '0', stays: false, apart: [], positions: [], orders: [] } },
          wallet: networks,
          spending: {
            at: NOW,
            value: {
              label: 'TEST bank',
              coins: [coin('USDC', usdc(SPENDING))],
              leaves: [coin('USDC', usdc(SPENDING - RENT - hold))],
              aside: [bill, { id: 'card', for: 'card', coin: coin('USDC', usdc(hold)) }],
              day: { left: usdc(left), everything: true },
            },
          },
          between: { at: NOW, value: [] },
          price: (asset) => (asset === 'USDC' ? '1' : '0'),
          change: () => null,
          name: () => null,
        },
        Date.now(),
      ),
    overview = ({ left }: Says): Overview => ({
      ...emptyOverview,
      repeats: [repeats[1]!],
      held: usdc(PROMISED),
      free: usdc(WALLET - PROMISED),
      day: { limited: true, left: usdc(left), limit: '1000', frees: [] },
    }),
    have = cell(known(haveNow(first))),
    people = cell(known(overview(first))),
    calls: string[] = [],
    sign = vi.fn<PayDeps['sign']>(),
    kept = <T,>(value: T) => {
      const one = cell(known(value));
      return { read: one.read, watch: one.watch, set: (next: T) => one.set(known(next)) };
    },
    is = <T,>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined }),
    pay = createPay({
      api: () =>
        partial<ReturnType<PayDeps['api']>>({
          scopedRest: (async (
            _module: string,
            path: string,
            _schema: unknown,
            opts: { method?: string; body?: Record<string, string> } = {},
          ) => {
            const { method = 'GET', body } = opts,
              all = people.read();
            if (method !== 'GET') calls.push(path);
            if (path === '/v1/overview' && 'value' in all) return { ok: true, data: all.value };
            if (path !== '/v1/sends') return { ok: false, reason: 'unreachable', message: '' };
            const word = toSign(1),
              { id, amount, to } = body!;
            return {
              ok: true,
              data: {
                payment: payment(1, 'to_sign', { id: id!, amount: amount!, to: { ...payment(1, 'to_sign').to, handle: to! } }),
                paidTo,
                toSign: [{ ...word, typedData: { ...word.typedData, message: { ...word.typedData.message, value: String(TERMS_ATOMS) } } }],
              },
            };
          }) as never,
        }),
      userId: is<string | null>('sam'),
      address: is<string | null>('0x1111111111111111111111111111111111111111'),
      sign,
      asksThem: () => false,
      read: <T,>(key: string) =>
        derive((get): Reading<T> => {
          const all = get(people);
          return { data: (key === 'next-people-pay:sam' && 'value' in all ? all.value : null) as T | null, failure: null, at: NOW };
        }),
      again: () => undefined,
      secrets: kept({}),
      waits: kept([]),
      made: kept([]),
      paidAt: kept([]),
      runs: is(true),
    }),
    spend = createSpend({
      mine: is<string | null>('sam'),
      pay: pay.now,
      signs: pay.here,
      networks: () => networks,
      plan: still<never>({ is: 'loading' }),
      have,
      ways: still(known([])),
      withdrawable: () => '0',
      around: () => null,
      worstDay: still<never>({ is: 'loading' }),
      pace: { everyMs: 100, but: still<never>({ is: 'loading' }) },
    });
  return {
    pay,
    spend,
    have,
    calls,
    sign,
    /** Both services answer anew. */
    says(next: Says): void {
      have.set(known(haveNow(next)));
      people.set(known(overview(next)));
    },
  };
}
const TERMS_ATOMS = 70_250_000n,
  TERMS: PayDraft = { do: 'pay', to: { handle: 'nina', was: null, lastPaid: null }, amount: '70.25', note: 'Pizza', opened: 7 };

type Own = ReturnType<typeof account>;
const plugOf = ({ pay, have, spend }: Own, now: NonNullable<Plug['spend']>['now'] = spend.now): Plug => {
  const none = still(known([])),
    of = <T,>(part: (one: ReturnType<typeof written>) => T) =>
      derive((get): Known<T> => {
        const all = get(have);
        return 'value' in all ? { ...all, value: part(written(all.value)) } : all;
      });
  return partial<Plug>({
    mode: 'test',
    markets: none,
    holdings: of((one) => one.holdings),
    positions: none,
    orders: none,
    trades: none,
    dangers: none,
    holds: none,
    events: none,
    quotes: still(known({})),
    quote: () => cell(),
    book: () => cell(known({ bids: [], asks: [] })),
    watchlist: { ...none, set: () => undefined },
    account: still(known(partial<Account>({ everything: '220.76' }))),
    who: still(known({ as: 'person' as const, name: null, blocked: null })),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    person: partial<NonNullable<Plug['person']>>({
      standing: still(known(partial<Standing>({ is: 'open', limits: [], may: [] }))),
      me: cell(),
      keys: cell(),
      devices: cell(),
      security: cell(),
    }),
    money: partial<Money>({
      ways: none,
      moves: none,
      people: none,
      statements: none,
      years: none,
      gaps: none,
      places: of((one) => one.places),
      mayLeave: still(known('0')),
      activity: () =>
        Object.assign(still(known(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0' }) }))), {
          older: async () => false,
        }),
    }),
    more: partial<NonNullable<Plug['more']>>({
      rooms: still(known([{ name: 'card', closed: 'TEST' }])) as never,
      goes: none as never,
      holds: none as never,
    }),
    pay,
    spend: { ...spend, now },
  });
};

// ---------------------------------------------------------------- the surfaces
const ENGINE = partial<PayPart>({
    card: partial<PayPart['card']>({ owner: { read: () => 'sam', watch: () => () => undefined } }),
    bank: partial<PayPart['bank']>({ orders: async () => [] } as never),
    abroad: partial<PayPart['abroad']>({ lately: async () => ({ paid: [], lost: false }), codes: async () => [] }),
    underWay: async () => [],
    tillReady: async () => false,
    identify: (value) => ({ kind: 'unknown', value }),
    scan: () => null,
  }),
  screen = (plug: Plug) => ({ plug, engine: ENGINE, at: '', to: () => undefined, door: () => undefined });
function LaptopSearch({ plug }: { plug: Plug }): JSX.Element {
  const cmd = useCommand({ plug, go: () => undefined, room: () => undefined, here: () => null });
  return <Palette plug={plug} go={() => undefined} cmd={cmd} home reviewing={false} />;
}
const SURFACES: Readonly<Record<string, (plug: Plug, box: HTMLDivElement) => JSX.Element>> = {
  'Money, laptop': () => <LaptopMoney {...partial<RoomProps>({ trail: [] })} />,
  'Money, phone': () => <PhoneMoney />,
  'Pay, laptop': (plug) => <LaptopPay {...screen(plug)} />,
  'Pay, phone': (plug) => <PayPhone {...screen(plug)} />,
  'Search, laptop': (plug) => <LaptopSearch plug={plug} />,
  'Search, phone': (plug, box) => (
    <Dock
      plug={plug}
      open={() => undefined}
      under={false}
      covered={false}
      here={null}
      room="money"
      visit={() => undefined}
      box={{ current: box }}
    />
  ),
};
const changed = (now: Known<SpendNow | null>, to: (one: SpendNow) => SpendNow): Known<SpendNow | null> =>
  'value' in now && now.value ? { ...now, value: to(now.value) } : now;
let roots: { name: string; box: HTMLDivElement; root: Root }[] = [];
const settle = (ms = 300): Promise<void> =>
  act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
  });
async function open(plug: Plug): Promise<void> {
  for (const [name, draw] of Object.entries(SURFACES)) {
    const box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box);
    roots.push({ name, box, root });
    const house = partial<House>({
      plug,
      open: () => undefined,
      leave: () => undefined,
      times: partial<NonNullable<House['times']>>({ line: new Line() }),
    });
    await act(async () => root.render(<HouseIs.Provider value={house}>{draw(plug, box)}</HouseIs.Provider>));
    await settle();
    if (!name.startsWith('Search')) continue;
    await act(async () => {
      const field = box.querySelector('input')!;
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'what can i spend');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
  }
}
const text = (name: string): string => roots.find((one) => one.name === name)!.box.textContent ?? '';
/** What each surface drew right behind its words, and nothing that stands further on: another amount is never taken for it. */
const drawn = (): Record<string, string | undefined> =>
  Object.fromEntries(
    roots.map(({ name }) => [name, /You can spend(?: now)?[\s:]*(\$[\d,]+\.\d\d|nothing now)/i.exec(text(name))?.[1]?.toLowerCase()]),
  );
/** What a surface says lies in each place, in cents. */
const places = (name: string): readonly [spending: string | undefined, wallet: string | undefined] => {
  const at = (place: string) => new RegExp(`\\$([\\d,]+\\.\\d\\d) in ${place}`, 'i').exec(text(name))?.[1];
  return [at('Spending'), at('your wallet')];
};
/** Where nothing can go, Money says so in words, beside all they have. Pay and Search write the zero. */
const all = (figure: string): Record<string, string> =>
  Object.fromEntries(Object.keys(SURFACES).map((name) => [name, figure === '$0.00' && name.startsWith('Money') ? 'nothing now' : figure]));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
});
afterEach(async () => {
  for (const { root, box } of roots) {
    await act(async () => root.unmount());
    box.remove();
  }
  roots = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * 140.509999 in Spending, 15 of it for the rent. 80.254999 in the wallet, 10 of it promised. Without a hold 195.764998 can be spent. The two places end in
 * .509999 and .254999, so rounding each of them for itself loses a cent that is there.
 */
const START: Says = { hold: 20_000_000n, left: 1_000_000_000n },
  LOWERED: Says = { hold: 20_000_000n, left: 175_759_999n },
  HISTORY: readonly (readonly [what: string, Says, atoms: bigint, figure: string, limited: boolean])[] = [
    ['a limit that is wide enough', START, 175_764_998n, '$175.76', false],
    ['the limit is lowered, a millionth under the last cent', LOWERED, 175_759_999n, '$175.75', true],
    [
      'the next card purchase holds $20.01 and counts for the day',
      { hold: 40_010_000n, left: 155_749_999n },
      155_749_999n,
      '$155.74',
      true,
    ],
    ['that hold is released', LOWERED, 175_759_999n, '$175.75', true],
    ['the limit lets exactly the last cent go', { hold: 20_000_000n, left: 175_760_000n }, 175_760_000n, '$175.76', false],
    ['one cent is left of the day', { hold: 20_000_000n, left: 10_000n }, 10_000n, '$0.01', true],
    ['less than a cent is left of the day', { hold: 20_000_000n, left: 9_999n }, 9_999n, '$0.00', true],
    ['the limit is wide again and no hold is left', { hold: 0n, left: 1_000_000_000n }, 195_764_998n, '$195.76', false],
  ];

// Catches: a surface that stays at the figure of before, or a cent beside it, after a limit or a hold changed while it was open. And a change that alters what
// somebody had agreed to already.
it('says the same exact amount on every open surface through a history of limits and holds, and leaves agreed terms alone', async () => {
  const own = account(START);
  await open(plugOf(own));
  const agreed = await act(() => own.pay.review(TERMS));
  if ('refused' in agreed) throw new Error(agreed.words);
  const terms = structuredClone({ ...agreed });
  for (const [what, says, atoms, figure, limited] of HISTORY) {
    await act(async () => own.says(says));
    await settle();
    // The two ways the amount is written here agree, down to the cent that can go.
    expect(`$${atoms / 1_000_000n}.${String((atoms / 10_000n) % 100n).padStart(2, '0')}`, what).toBe(figure);
    expect(drawn(), what).toEqual(all(figure));
    for (const name of Object.keys(SURFACES)) expect(text(name).includes('24-hour limit'), `${what}: ${name}`).toBe(limited);
    // Agreed before: the rent, what is promised, the payment that repeats, and the one somebody has just read.
    for (const name of ['Money, laptop', 'Money, phone']) {
      expect(text(name), what).toContain('$15.00 is set aside for Rent');
      expect(text(name), what).toContain('$10.00 is promised already');
    }
    for (const name of ['Pay, laptop', 'Pay, phone']) {
      expect(text(name), what).toContain('$15.00 more is set aside for Rent');
      expect(text(name), what).toContain('$10.00 more reserved');
      expect(text(name), what).toContain('2 payments of $10');
    }
    expect({ ...agreed }, what).toEqual(terms);
    // Whether that much may go now is another question, and its answer follows the limit.
    const stops = own.pay.look(TERMS).filter(({ weight }) => weight === 'stops');
    expect(stops.length > 0, what).toBe(says.left < TERMS_ATOMS);
  }
  expect(terms).toMatchObject({ amount: '70.25', have: { before: '70.254999', after: '0.004999' } });
  // Looking signed and sent nothing.
  expect(own.calls).toEqual(['/v1/sends']);
  expect(own.sign).not.toHaveBeenCalled();
});

// Catches: "$105.50 in Spending, $70.25 in your wallet" under "You can spend $175.76" (#23110). By hand: 105.509999 and 70.254999 are 175.764998.
it('says the places in cents that come to the figure above them, on every surface', async () => {
  const own = account(START);
  await open(plugOf(own));
  for (const [hold, spending] of [
    [20_000_000n, '105.51'],
    // 85.499999 and 70.254999 are 155.754998.
    [40_010_000n, '85.50'],
    [0n, '125.51'],
  ] as const)
    // The second limit lets only a part of it go, and then the places come to what is there in all.
    for (const left of [1_000_000_000n, 50_000_000n]) {
      await act(async () => own.says({ hold, left }));
      await settle();
      for (const name of Object.keys(SURFACES)) expect(places(name), `${name}, ${hold} held, ${left} left`).toEqual([spending, '70.25']);
    }
});

// Catches: a test that only compares the surfaces with each other. They all ask one decision, so a mistake in it is the same everywhere.
it.each<[string, (real: Live<SpendNow | null>) => Live<SpendNow | null>]>([
  ['a cent too much', (real) => derive((get) => changed(get(real), (one) => ({ ...one, today: '175.76' })))],
  ['the figure from before the change', (real) => still(real.read())],
])('refuses %s, although every surface agrees on it', async (_what, wrong) => {
  const own = account(START);
  await open(plugOf(own, wrong(own.spend.now)));
  await act(async () => own.says(LOWERED));
  await settle();
  expect(drawn()).toEqual(all('$175.76'));
  expect(() => expect(drawn()).toEqual(all('$175.75'))).toThrow();
});

// Not supported, and said here: whoever gives the assistant such an answer has to add it to the surfaces above.
it('has no answer of the person’s assistant to hold against it', () => {
  expect(tools.filter(({ name, description }) => /spend|balance|afford/i.test(`${name} ${description}`))).toEqual([]);
});
