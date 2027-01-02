// @vitest-environment happy-dom
/** The dollar shop in Spanish: its screens with every sentence marked. What stands there without a mark was left in English. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../base/known.ts';
import { cell } from '../live/cell.ts';
import type { Plug } from '../plug.ts';
import type { Pay, Payee, PayItem, PayNow, PayReviewed } from '../plug/pay.ts';
import type { Came, Morning, Offer, Page, Payment, Purchase, Sale } from '../plug/rooms/get-paid.ts';
import type { TillPart } from '../plug/rooms/till.ts';
import { HouseIs, type House } from '../ui/columns/kit.tsx';
import type { Page as Sheet } from '../ui/columns/trail.ts';
import { GlassPaid, GlassPay, GlassSurePay } from '../ui/pay/glass.tsx';
import { PhonePaid, PhonePay, PhoneSurePay } from '../ui/pay/phone.tsx';
import { WalletAsking, WalletCut } from '../ui/pay/wallet-asks.tsx';
import { Opens } from '../ui/phone/opens.ts';
import { Counter } from '../ui/rooms/till/counter.tsx';
import { Dollars } from '../ui/rooms/till/dollars.tsx';
import { TillHead } from '../ui/rooms/till/head.tsx';
import { TheyRead } from '../ui/rooms/till/they-read.tsx';
import { Today, dayOf } from '../ui/rooms/till/today.tsx';
import { choose } from './lang.ts';
import { bareDollars, leftInEnglish } from './marked.testkit.ts';
import { Speaks } from './speaks.tsx';

// Each Spanish sentence stands between ‹ and ›.
vi.mock('./sentences.ts', async (real) => (await import('./marked.testkit.ts')).marks(await real()));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 }),
  code = 'ABC123123123',
  id = '7b3f2222-30b9-4155-8813-ba61ff346495',
  title = 'Nevera 300',
  at = new Date().toISOString(),
  dueAt = new Date(Date.now() + 900_000).toISOString(),
  offer = partial<Offer>({ code, title, amount: '730', dueAt, kind: 'sale', state: 'open', paid: false }),
  page = partial<Page>({
    code,
    title,
    amount: '730',
    dueAt,
    kind: 'sale',
    leader: { wallet: '0x42', handle: '9042', trading: null, since: at },
    network: { coin: 'USDC', name: 'Base', chainId: 31337, token: '0x21' },
    shut: null,
  }),
  came = (some: Partial<Came> = {}): Came =>
    partial<Came>({
      id,
      code,
      kind: 'sale',
      for: title,
      amount: '730',
      at,
      final: true,
      back: '0',
      backComing: '0',
      left: '730',
      stray: false,
      wallet: '0x77',
      ...some,
    });
let box: HTMLElement, root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  choose('es');
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  choose('en');
});

const isSpanish = (what: string): void => {
  expect(leftInEnglish(box, [title]), what).toEqual([]);
  expect(bareDollars(box), what).toEqual([]);
};
const field = (n = 0): HTMLInputElement => box.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')[n]!;
async function type(into: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(into, text);
    into.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const button = (words: string | RegExp): HTMLButtonElement =>
  [...box.querySelectorAll('button')].find((b) =>
    typeof words === 'string' ? b.textContent!.includes(words) : words.test(b.textContent!),
  )!;
async function hold(words: string, happened: () => void): Promise<void> {
  const on = button(words);
  on.setPointerCapture = () => undefined;
  await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
  await vi.waitFor(happened, { timeout: 4000 });
  await act(async () => undefined);
}

// ---------------------------------------------------------------- the till
type Args = { sale?: Sale; page?: Page; buys?: Purchase[]; undone?: Morning['undone'] };
function till(path: string, args: Args = {}, more: Partial<TillPart['sales']> = {}): string {
  const engine: TillPart = {
    owner: { read: () => 'alex', watch: () => () => {} },
    sales: {
      morning: live(partial<Morning>({ buys: args.buys ?? [], came: [], more: 0, ...(args.undone ? { undone: args.undone } : {}) })),
      page: () => live(args.page ?? page),
      sale: () => live(args.sale ?? { offer, came: [] }),
      doing: live(null),
      wallet: { read: () => null, watch: () => () => {} },
      receipt: vi.fn(),
      urlOf: ({ code: c }) => 'https://shop.test/pay/' + c,
      make: vi.fn(),
      buy: vi.fn(),
      giveBack: vi.fn(),
      sendBack: vi.fn(),
      cancelBack: vi.fn(),
      byHand: vi.fn(),
      change: vi.fn(),
      ...more,
    },
  };
  act(() =>
    root.render(
      <Speaks>
        <Counter plug={partial<Plug>({})} at={path} engine={engine} to={vi.fn()} door={vi.fn()} />
      </Speaks>,
    ),
  );
  return box.textContent!;
}
it('leaves nothing of the till in English, in any state of a sale', () => {
  const buying = (some: Partial<Payment>, shut: Page['shut'] = null): Args => ({
    page: { ...page, shut },
    buys: [
      partial<Purchase>({ code, payments: [partial<Payment>({ id, amount: '730', back: '0', backComing: '0', payBefore: at, ...some })] }),
    ],
  });
  const gone = { id, code, kind: 'sale', for: title, amount: '730', at, again: false } as never;
  const states: readonly (readonly [string, string, Args?])[] = [
    ['the form', ''],
    ['no such link', 'sale/x'],
    ['a code that waits', `sale/${code}`],
    ['expired', `sale/${code}`, { sale: { offer: { ...offer, dueAt: at }, came: [] } }],
    ['just paid', `sale/${code}`, { sale: { offer: { ...offer, paid: true }, came: [came({ final: false })] } }],
    [
      'paid, and a second one came',
      `sale/${code}`,
      { sale: { offer: { ...offer, paid: true }, came: [came(), came({ id: id.slice(0, -1) + '6', stray: true })] } },
    ],
    [
      'a part is back',
      `sale/${code}`,
      { sale: { offer: { ...offer, paid: true }, came: [came({ back: '200', left: '530', backAt: at } as Partial<Came>)] } },
    ],
    [
      'a part is on its way',
      `sale/${code}`,
      { sale: { offer: { ...offer, paid: true }, came: [came({ backComing: '200', left: '530' })] } },
    ],
    [
      'all of it is back',
      `sale/${code}`,
      { sale: { offer: { ...offer, paid: true }, came: [came({ back: '730', left: '0', backAt: at } as Partial<Came>)] } },
    ],
    ['another sale was taken back', '', { undone: [gone] }],
    ['the buyer before the press', `pay/${code}`],
    ['the buyer has paid', `pay/${code}`, buying({ state: 'paid', final: true, why: null, paidAt: at }, 'paid')],
    [
      'the buyer got it back',
      `pay/${code}`,
      buying({ state: 'paid', final: true, why: null, paidAt: at, back: '730', backAt: at }, 'paid'),
    ],
    ['too little in the wallet', `pay/${code}`, buying({ state: 'held', final: false, why: 'money' })],
    ['frozen', `pay/${code}`, buying({ state: 'held', final: false, why: 'paused' })],
    ['somebody else pays', `pay/${code}`, { page: { ...page, shut: 'busy' } }],
    ['too late', `pay/${code}`, { page: { ...page, shut: 'overdue' } }],
    ['shut', `pay/${code}`, { page: { ...page, shut: 'ended' } }],
  ];
  for (const [what, path, args] of states) {
    till(path, args);
    isSpanish(what);
  }
  expect(box.querySelector('[lang="es"]')).not.toBeNull();
});
it('leaves nothing of the day in English', () => {
  const list = [came(), came({ id: '2', final: false }), came({ id: '3', back: '30.5', left: '699.5' }), came({ id: '4', stray: true })];
  const draw = (one: JSX.Element): void => act(() => root.render(<Speaks>{one}</Speaks>));
  draw(<Today day={dayOf({ came: list, more: 0, since: '2026-01-01T00:00:00Z', undone: [] }, Date.now())} to={vi.fn()} />);
  isSpanish('today');
  expect(box.textContent).toContain('US$\u00a01.429,50');
  draw(<Today day={{ ...dayOf({ came: [], more: 0, since: '2026-01-01T00:00:00Z', undone: [] }, Date.now()), old: true }} to={vi.fn()} />);
  isSpanish('an empty day');
  draw(<TheyRead typed={{ title: '', amount: null }} />);
  isSpanish('what the buyer reads');
  // Catches: an example that reads like the bill of somebody who has typed nothing.
  expect(box.querySelector('bdi')!.textContent!.trim()).toBe('');
  for (const pays of [true, false]) {
    draw(<TillHead pays={pays} back={vi.fn()} />);
    isSpanish('the line above it on the phone');
  }
});
// Catches: a fridge for $1.50, or for $150,000, because a mark means the other thing where the shop stands.
it.each([
  ['730', '730', 'setecientos treinta dólares'],
  ['1.500', '1500', 'mil quinientos dólares'],
  ['1.500,50', '1500.5', 'mil quinientos dólares con cincuenta centavos'],
  ['1500,50', '1500.5', 'mil quinientos dólares con cincuenta centavos'],
  ['1500.50', '1500.5', 'mil quinientos dólares con cincuenta centavos'],
  ['1,500.50', '1500.5', 'mil quinientos dólares con cincuenta centavos'],
])('opens a sale for what %s means in Spanish, after saying it in words', async (typed, amount, words) => {
  const make = vi.fn(async () => ({ done: { code } }) as never);
  till('', {}, { make });
  await type(field(), typed);
  await type([...box.querySelectorAll('input')].at(-1)!, title);
  expect(box.querySelector('.meant-words')!.textContent).toBe(words);
  await act(async () => box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(make).toHaveBeenCalledWith(expect.objectContaining({ amount }));
});
it('asks which one is meant before it opens a sale for 1,500, and opens it for the one that was pressed', async () => {
  const make = vi.fn(async () => ({ done: { code } }) as never);
  till('', {}, { make });
  await type([...box.querySelectorAll('input')].at(-1)!, title);
  await type(field(), '1,500');
  const send = (): Promise<void> =>
    act(async () => void box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  isSpanish('which one');
  await send();
  expect(make).not.toHaveBeenCalled();
  expect([...box.querySelectorAll('.meant-which button')].map((b) => b.textContent)).toEqual([
    'US$\u00a01.500,00 mil quinientos dólares',
    'US$\u00a01,50 un dólar con cincuenta centavos',
  ]);
  await act(async () => button('mil quinientos').click());
  await send();
  expect(make).toHaveBeenCalledWith(expect.objectContaining({ amount: '1500' }));
});
it('turns to English and back by one press, and says so to the screen reader', async () => {
  till('');
  await act(async () => button('English').click());
  expect(box.querySelector('.speaks')!.getAttribute('lang')).toBe('en');
  expect(box.textContent).toContain('Your buyer scans one code.');
  expect(localStorage.getItem('if.speech')).toBe('en');
  await act(async () => button('Español').click());
  isSpanish('back again');
});
// Catches: a second part that can't go because the first one did, more than came, and the whole sale back where a part was asked for.
it('gives back one part after the other, never more than is left, and each once', async () => {
  const sale = cell<Sale>({ is: 'known', value: { offer: { ...offer, paid: true }, came: [came()] }, at: 1 }),
    giveBack = vi.fn<TillPart['sales']['giveBack']>(async () => ({ done: {} }) as never),
    now = (some: Partial<Came>): Promise<void> =>
      act(async () => sale.set({ is: 'known', value: { offer: { ...offer, paid: true }, came: [came(some)] }, at: 2 }));
  till(`sale/${code}`, {}, { sale: () => sale, giveBack });
  await act(async () => button('Devolver una parte').click());
  expect(button('Escribí cuánto').getAttribute('aria-disabled') ?? String(button('Escribí cuánto').disabled)).toBe('true');
  await type(field(), '731');
  expect(box.textContent).toContain('Podés devolver hasta US$\u00a0730,00');
  isSpanish('too much');
  await type(field(), '200');
  expect(box.textContent).toContain('Te quedan US$\u00a0530,00');
  isSpanish('a part');
  await hold('para devolver US$\u00a0200,00', () => expect(giveBack).toHaveBeenCalledTimes(1));
  expect(giveBack.mock.calls[0]![1]).toBe('200');
  // Until the sale says that it went, nothing can be pressed again.
  expect(button('Mantené')).toBeUndefined();
  await now({ backComing: '200', left: '530' });
  expect(button('Mantené')).toBeUndefined();
  await now({ back: '200', left: '530' });
  await act(async () => button('Devolver una parte').click());
  await type(field(), '30,50');
  await hold('para devolver US$\u00a030,50', () => expect(giveBack).toHaveBeenCalledTimes(2));
  expect(giveBack.mock.calls[1]![1]).toBe('30.5');
  expect(giveBack.mock.calls[1]![0].left).toBe('530');
});
// Catches: “refunded” while the money still lies in the shop's wallet, and a second refund beside the one that waits.
it('a refund that the wallet didn’t send yet says so, and is sent by one press', async () => {
  const sendBack = vi.fn<TillPart['sales']['sendBack']>(async () => ({ refused: 'next.refund_lost', words: 'No word.' }) as never),
    toSend = { back: 'b', amount: '730', until: new Date(Date.now() + 500_000).toISOString(), over: false },
    at = (some: Partial<Came>) => ({ sale: { offer: { ...offer, paid: true }, came: [came({ left: '0', ownBack: true, ...some })] } });
  till(`sale/${code}`, at({ toSend }), { sendBack });
  expect(box.textContent).toContain('todavía no se envió');
  expect(button('Devolver')).toBeUndefined();
  await hold('para enviar US$\u00a0730,00', () => expect(sendBack).toHaveBeenCalledTimes(1));
  expect(box.textContent).toContain('se devuelve una sola vez');
  isSpanish('not sent');
  till(`sale/${code}`, at({ toSend: { ...toSend, over: true } }), { sendBack });
  expect(box.textContent).toContain('En unos minutos podés empezarlo de nuevo');
  expect(button('Mantené')).toBeUndefined();
  isSpanish('too late');
});
// Catches: a cashier who isn't told when it leaves or can't take it back, and a guest who reads that the money is back while it hasn't left.
it('a refund that waits for the sale says when it leaves to both, and can be cancelled', async () => {
  const cancelBack = vi.fn<TillPart['sales']['cancelBack']>(async () => ({ refused: 'get_paid.over', words: 'Too late.' }) as never),
    finalAt = new Date(Date.now() + 600_000).toISOString(),
    some = { final: false, ownBack: true as const, left: '530', toSend: null, waiting: [{ back: 'b', amount: '200' }], finalAt };
  for (const byItself of [true, false]) {
    till(`sale/${code}`, { sale: { offer: { ...offer, paid: true }, came: [came(some)] } }, { cancelBack, leavesByItself: () => byItself });
    expect(box.textContent).toContain(byItself ? 'sale solo alrededor de las' : 'Lo podés enviar alrededor de las');
    expect(box.textContent).not.toContain('Devuelto');
    expect(box.querySelector('h2')?.textContent).toBe('‹Recibido›');
    isSpanish('waits');
  }
  // Where we send it, nobody has to keep the app open, and once it can leave nobody can cancel it.
  const ours = { ...some, ownBack: undefined };
  const during: [Partial<Came>, string][] = [
    [ours, 'sale solo alrededor de las'],
    [{ ...ours, final: true, finalAt: undefined }, 'sale solo en un momento'],
    [{ ...ours, final: true, waiting: [{ back: 'b', amount: '200', short: true }] }, 'tiene menos que tu reembolso'],
  ];
  for (const [now, says] of during) {
    till(`sale/${code}`, { sale: { offer: { ...offer, paid: true }, came: [came(now)] } }, { cancelBack });
    expect(box.textContent).toContain(says);
    expect(box.textContent).not.toContain('Dejá la app abierta');
    expect(!!button('Cancelar el reembolso')).toBe(!now.final);
    isSpanish('ours');
  }
  till(`sale/${code}`, { sale: { offer: { ...offer, paid: true }, came: [came(ours)] } }, { cancelBack });
  await act(async () => button('Cancelar el reembolso').click());
  expect(cancelBack.mock.calls.map(([, back]) => back)).toEqual(['b']);
  const paid = {
    id,
    amount: '730',
    state: 'arrived',
    final: false,
    why: null,
    paidAt: at,
    back: '0',
    backComing: '0',
    backAt: null,
  } as const;
  till(`pay/${code}`, {
    buys: [partial<Purchase>({ code, payments: [partial<Payment>({ ...paid, backAgreed: '200', finalAt })] })],
  });
  expect(box.textContent).toContain('Te devuelven US$\u00a0200,00. Salen alrededor de las');
  expect(box.textContent).not.toContain('Devuelto');
  isSpanish('the guest');
  // Nobody is told to wait for the other: both read whose app sends it, and that it is there as soon as it is.
  for (const [more, says, not] of [
    [{ backAgreed: '200' }, 'Salen de la app del vendedor, que tiene que estar abierta.', 'todavía tiene que'],
    [{ back: '200' }, 'US$\u00a0200,00 ya están en tu billetera.', 'en camino'],
  ] as const) {
    till(`pay/${code}`, {
      buys: [partial<Purchase>({ code, payments: [partial<Payment>({ ...paid, state: 'paid', final: true, ...more })] })],
    });
    expect(box.textContent).toContain(says);
    expect(box.textContent).not.toContain(not);
    isSpanish('the guest, once it may go');
  }
});
// Catches: "given back" in the day's list for money that the network could still take back, while the sale itself says it is on its way.
it('the list says that a refund is there only once it is there for good', () => {
  const list = (some: Partial<Came>): string => {
    const day = dayOf({ came: [came({ left: '0', ...some })], more: 0, since: '2026-01-01T00:00:00Z' }, Date.now());
    act(() =>
      root.render(
        <Speaks>
          <Today day={day} to={vi.fn()} />
        </Speaks>,
      ),
    );
    isSpanish('the list');
    return box.textContent ?? '';
  };
  const going = list({ back: '730', backAt: null });
  expect(going).toContain('en camino de vuelta');
  expect(going).toContain('devueltos o en camino de vuelta');
  const there = list({ back: '730', backAt: at });
  expect(there).toContain('devuelto');
  expect(there).not.toContain('en camino');
  list({ final: false, ownBack: true, waiting: [{ back: 'b', amount: '730' }] });
  expect(box.querySelector('li strong')?.className).toBe('open');
});
it('says why a refund didn’t go by its code, and lets it be tried again', async () => {
  const giveBack = vi.fn(async () => ({ refused: 'get_paid.more_than_came', words: 'That is more.' }) as never);
  till(`sale/${code}`, { sale: { offer: { ...offer, paid: true }, came: [came()] } }, { giveBack });
  await hold('para devolver US$\u00a0730,00', () => expect(giveBack).toHaveBeenCalledTimes(1));
  expect(box.textContent).toContain('Es más de lo que todavía se puede devolver.');
  isSpanish('a no');
  expect(button('Mantené')).toBeDefined();
});

// ---------------------------------------------------------------- suppliers
const supplier: Payee = { handle: 'frio_sur', was: null, lastPaid: Date.now() - 9e8 },
  item = (some: Partial<PayItem> = {}): PayItem => ({
    id: 'p1',
    kind: 'payment',
    way: 'out',
    who: supplier,
    amount: '410.5',
    note: 'INV-204',
    supplier: true,
    at: Date.now() - 2 * 864e5,
    state: 'arrived',
    final: true,
    waits: null,
    ends: null,
    may: [],
    proof: null,
    ...some,
  }),
  reviewed = partial<PayReviewed>({
    id: 'p2',
    to: supplier,
    amount: '410.5',
    note: 'INV-205',
    fee: '0',
    have: { before: '1500', after: '1089.5' },
    must: [],
    open: [],
    runs: [],
    asks: 0,
    ends: Date.now() + 1e6,
    until: Date.now() + 6e4,
  });
let opened: (Sheet | null)[];
async function shop(what: JSX.Element, some: Partial<Pay> = {}, now: Partial<PayNow> = {}): Promise<void> {
  opened = [];
  const plug = partial<Plug>({
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      who: live({ as: 'person', name: 'TEST', next: null } as never),
      account: still({ is: 'loading' }),
      money: partial<NonNullable<Plug['money']>>({ ways: live([]), people: live([]) }),
      pay: partial<Pay>({
        here: live(true),
        now: live({ most: '1500', off: null, links: true, ...now }),
        people: live([supplier]),
        items: live([]),
        elsewhere: live([]),
        look: () => [],
        find: async () => null,
        leave: () => undefined,
        ...some,
      }),
    }),
    house = partial<House>({ plug, open: (_lane, _at, _id, sheet) => void opened.push(sheet) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <Opens.Provider value={(sheet) => void opened.push(sheet as Sheet | null)}>{what}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  // The phone fetches its Spanish when a shop first needs it.
  await vi.waitFor(() => expect(box.querySelector('[lang="es"]')).not.toBeNull());
}
const laptop = (amount = '', note?: string): JSX.Element => (
    <Speaks>
      <GlassPay asked={{ supplier: 'simulated', who: [supplier], amount, ...(note ? { note } : {}) }} address={vi.fn()} flows={vi.fn()} />
    </Speaks>
  ),
  phone = (amount = '', note?: string): JSX.Element => (
    <PhonePay asked={{ supplier: 'simulated', who: [supplier], amount, ...(note ? { note } : {}) } as never} at={0} />
  );
it.each([
  ['the laptop', laptop],
  ['the phone', phone],
] as const)('pays a supplier exactly what was typed in Spanish, on %s', async (_on, form) => {
  await shop(form('', 'INV-205'));
  isSpanish('empty');
  for (const [typed, amount] of [
    ['410,50', '410.5'],
    ['1.200', '1200'],
  ]) {
    await type(field(), typed!);
    isSpanish(typed!);
    expect(field().value).toBe(typed);
    await act(async () => button('Revisar').click());
    expect(opened.at(-1)).toMatchObject({ k: 'surepay', draft: { amount, note: 'INV-205', supplier: true } });
  }
  const before = opened.length;
  await type(field(), '1,200');
  isSpanish('which one');
  await act(async () => button('Revisar')?.click());
  expect(opened).toHaveLength(before);
  await act(async () => button('mil doscientos').click());
  await act(async () => button('Revisar').click());
  expect(opened.at(-1)).toMatchObject({ draft: { amount: '1200' } });
  await shop(<i key="again">{form('410.5', 'inv 204')}</i>, { items: live([item()]) });
  expect(box.textContent).toContain('Ya le pagaste US$\u00a0410,50 a @frio_sur');
  isSpanish('paid before');
});
it.each([
  [
    'the laptop',
    (draft: never) => <Speaks>{<GlassSurePay draft={draft} />}</Speaks>,
    (one: string) => <Speaks>{<GlassPaid id={one} leave={() => undefined} />}</Speaks>,
  ],
  ['the phone', (draft: never) => <PhoneSurePay draft={draft} at={0} />, (one: string) => <PhonePaid id={one} at={0} />],
] as const)('leaves nothing of a payment to a supplier in English, on %s', async (_on, Sure, Paid) => {
  const draft = { do: 'pay', to: supplier, amount: '410.5', note: 'INV-205', supplier: true, opened: 1 } as const,
    review = (some: Partial<PayReviewed> = {}): Partial<Pay> => ({ review: async () => ({ ...reviewed, draft, ...some }) });
  await shop(Sure(draft as never), review());
  await vi.waitFor(() => expect(box.textContent).toContain('Mantené apretado para pagar'));
  isSpanish('the review');
  await shop(
    <i key="a">{Sure(draft as never)}</i>,
    review({ must: [{ id: 'other', words: 'I know.' }], runs: [item({ kind: 'repeat', every: 'week', state: 'runs', each: [] })] }),
  );
  await vi.waitFor(() => expect(box.textContent).toContain('ahora es otra persona'));
  isSpanish('what has to be agreed to');
  await shop(<i key="b">{Sure(draft as never)}</i>, review({ open: [item({ state: 'on its way' })] }));
  await vi.waitFor(() => expect(box.textContent).toContain('ya están en camino'));
  isSpanish('one is open');
  await shop(<i key="c">{Sure(draft as never)}</i>, {
    review: async () => ({ refused: 'personal_pay.over_day', words: 'Too much for today.' }),
  });
  await vi.waitFor(() => expect(box.textContent).toContain('24 horas'));
  isSpanish('a no');
  const ends = Date.now() + 3 * 864e5;
  const states: readonly Partial<PayItem>[] = [
    {},
    { final: false },
    { state: 'on its way', final: false },
    { state: 'on its way', slow: 'offered', may: ['hurry'] },
    { state: 'on its way', slow: 'asked' },
    { state: 'unsure' },
    { state: 'not there', may: ['again'] },
    { state: 'not there', may: ['finish', 'drop'], ends },
    { state: 'never left', refused: 'It was turned down.', may: ['again'] },
    { state: 'not paid', heldBack: true, may: ['finish', 'drop'], ends },
    { state: 'planned', waits: 'money' },
    { state: 'planned', waits: 'service' },
    { state: 'planned', waits: 'frozen' },
    { state: 'on its way', waits: 'left_before_freeze' },
    { cut: true, may: ['finish', 'drop'] },
    { who: null, once: 'frio_sur' },
    { proof: 'https://network.test/1' },
    { kind: 'link', who: null, state: 'waits', url: 'https://shop.test/l', may: ['take back'], ends },
    { kind: 'link', who: null, state: 'waits', url: null, may: ['take back'], ends },
    { kind: 'link', who: null, state: 'back' },
  ];
  for (const [n, some] of states.entries()) {
    await shop(<i key={n}>{Paid('p1')}</i>, { items: live([item(some)]) });
    isSpanish(JSON.stringify(some));
  }
});
it('shows the shop’s dollars and what its suppliers were paid, in Spanish', async () => {
  const draw = (some: readonly PayItem[], now: Partial<PayNow> = {}): Promise<void> =>
    shop(
      <Speaks>
        <Dollars pays={vi.fn()} opens={vi.fn()} back={vi.fn()} />
      </Speaks>,
      { items: live(some) },
      now,
    );
  await draw([item(), item({ id: 'p3', state: 'unsure' })], { saved: '200' });
  isSpanish('paid');
  await draw([], { off: 'Payments are off.' });
  isSpanish('none yet');
});
it('keeps supplier mode when paying a supplier again and translates wallet prompts and card checkout refusals', async () => {
  await shop(<Speaks>{<GlassPaid id="p1" leave={() => undefined} />}</Speaks>, { items: live([item({ supplier: true })]) });
  await act(async () => button('Pagarle de nuevo a @frio_sur').click());
  expect(opened.at(-1)).toMatchObject({ k: 'pay', who: [supplier], supplier: 'real' });

  await shop(<PhonePaid id="p1" at={0} />, { items: live([item({ supplier: true })]) });
  await act(async () => button('Pagarle de nuevo a @frio_sur').click());
  expect(opened.at(-1)).toMatchObject({ k: 'pay', who: [supplier], supplier: 'real' });

  await shop(
    <Speaks>
      <WalletAsking />
      <WalletCut words="MetaMask isn’t connected any more." />
    </Speaks>,
    { asking: live({ name: 'MetaMask', older: true }) },
  );
  expect(box.textContent).toContain('MetaMask todavía muestra un pedido anterior');
  expect(box.textContent).toContain('MetaMask ya no está conectada.');
  expect(leftInEnglish(box, ['MetaMask'])).toEqual([]);

  const payWalletCard = vi.fn().mockRejectedValueOnce(new Error('This card is over. Choose another way to pay.'));
  till(
    `pay/${code}`,
    { page: { ...page, amount: '50' } },
    {
      cards: {
        offer: async () => null,
        walletOffer: async () => [{ id: 'c1', tail: '1234', wallet: true, version: '1', frozen: false, limit: null, confirm: false }],
        payWalletCard,
        send: vi.fn(),
      },
    },
  );
  await vi.waitFor(() => {
    expect(box.textContent).toContain('Tarjeta •• 1234');
    expect(button('Mantené apretado para pagar').getAttribute('aria-disabled')).toBeNull();
  });
  await hold('Mantené apretado para pagar', () => expect(payWalletCard).toHaveBeenCalled());
  await vi.waitFor(() => expect(box.textContent).toContain('Esta tarjeta ya terminó.'));
  isSpanish('card checkout error');
});
