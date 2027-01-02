// @vitest-environment happy-dom
/** What the dollar shop opens outside its till, in Spanish: its name, a link that came, and its own dollars that come over to pay a supplier. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../base/known.ts';
import type { Plug } from '../plug.ts';
import type { Money, Move, MoneyPreview, MoneyReviewed } from '../plug/money.ts';
import type { Pay, PayCame, Payee, PayItem, PayOutcome } from '../plug/pay.ts';
import type { Answer, PersonHere } from '../plug/person.ts';
import { HouseIs, type House } from '../ui/columns/kit.tsx';
import { MoveIs } from '../ui/columns/money.tsx';
import type { Page as Sheet } from '../ui/columns/trail.ts';
import { MoveCard, Review } from '../ui/glass/money-form.tsx';
import { GlassCollect } from '../ui/pay/glass.tsx';
import { PhoneCollect, PhoneSurePay } from '../ui/pay/phone.tsx';
import { Opens } from '../ui/phone/opens.ts';
import { PhoneSureMoney } from '../ui/phone/sure.tsx';
import { AccountSheet } from '../ui/you/sheet.tsx';
import { choose } from './lang.ts';
import { bareDollars, leftInEnglish } from './marked.testkit.ts';
import { Speaks } from './speaks.tsx';

// Each Spanish sentence stands between ‹ and ›.
vi.mock('./sentences.ts', async (real) => (await import('./marked.testkit.ts')).marks(await real()));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });
let box: HTMLElement, root: Root, opened: (Sheet | null)[];
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  opened = [];
  choose('es');
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  choose('en');
});
const isSpanish = (what: string): void => {
  // What Spending and trading are called is the same in both languages.
  expect(leftInEnglish(box, ['Nevera 300', 'Spending', 'trading', 'Trading']), what).toEqual([]);
  expect(bareDollars(box), what).toEqual([]);
};
const button = (words: string): HTMLButtonElement => [...box.querySelectorAll('button')].find((b) => b.textContent!.includes(words))!;
async function hold(words: string, happened: () => void): Promise<void> {
  const on = button(words);
  on.setPointerCapture = () => undefined;
  await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
  await vi.waitFor(happened, { timeout: 4000 });
  // The next sheet waits for the finger to leave the glass.
  await act(async () => void window.dispatchEvent(new PointerEvent('pointerup', { isPrimary: true, pointerId: 1 })));
  await act(async () => undefined);
}
async function show(what: JSX.Element, some: Partial<Plug>): Promise<void> {
  const plug = partial<Plug>({
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      quotes: still({ is: 'loading' }),
      who: live({ as: 'person', name: 'TEST', next: null } as never),
      account: still({ is: 'loading' }),
      money: partial<Money>({ ways: live([]), people: live([]), moves: live([]) }),
      ...some,
    }),
    house = partial<House>({ plug, open: (_lane, _at, _id, sheet) => void opened.push(sheet) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <Opens.Provider value={(sheet) => void opened.push(sheet as Sheet | null)}>{what}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  // The app fetches its Spanish when a shop first needs it.
  await vi.waitFor(() => expect(box.querySelector('[lang="es"]:not(.speech-switch)')).not.toBeNull());
}

// ---------------------------------------------------------------- what the shop is called
it('asks a shop for its name in Spanish, says a no by its code, and then who customers see', async () => {
  const answers: Answer[] = [
      { result: 'refused', code: 'identity.handle_taken', words: 'Somebody has that name already.', field: 'handle' as never },
      { result: 'unanswered', words: 'No answer came.' },
    ],
    sent = vi.fn(
      async (): Promise<Answer> => answers.shift() ?? { result: 'done', words: 'Others see you as frio_sur now.', named: 'frio_sur' },
    ),
    person = (handleChanges: number | null): PersonHere =>
      partial<PersonHere>({
        me: live({ handle: 'trader_1cca366bb3cb', handleChanges } as never),
        standing: live({ is: 'open' } as never),
        security: live({ ways: [] } as never),
        devices: live({ list: [] } as never),
        ready: live(true),
        before: () => ({ takes: [] }) as never,
        over: vi.fn(),
        do: sent,
      }),
    draw = (key: string, left: number | null): Promise<void> =>
      show(<AccountSheet key={key} act={{ do: 'change handle', id: 'shop' }} at={0} />, { person: person(left) });
  for (const [left, later] of [
    [1, 'Después no se puede cambiar.'],
    [2, 'una vez'],
    [5, '4 veces'],
    [null, 'sin espacios'],
  ] as const) {
    await draw(`n${left}`, left);
    expect(box.textContent).toContain(later);
    isSpanish(`${left} left`);
  }
  await act(async () => button('Usar este nombre').click());
  expect(box.textContent).toContain('Ese nombre ya está usado');
  isSpanish('taken');
  await act(async () => button('Usar este nombre').click());
  isSpanish('no answer');
  await draw('again', 3);
  await act(async () => button('Usar este nombre').click());
  expect(box.textContent).toContain('ahora te ven como frio_sur');
  expect(sent).toHaveBeenLastCalledWith({ do: 'change handle', handle: '' });
  expect(leftInEnglish(box, ['frio_sur'])).toEqual([]);
});

// ---------------------------------------------------------------- a link that came
const shop: Payee = { handle: 'nevera_sur', was: null, lastPaid: null },
  link = (some: Partial<PayItem> = {}): PayItem =>
    partial<PayItem>({
      id: 'c1',
      kind: 'link',
      way: 'in',
      who: shop,
      amount: '1410.5',
      note: 'INV-206',
      at: Date.now(),
      state: 'waits',
      final: false,
      waits: null,
      ends: Date.now() + 3 * 864e5,
      may: [],
      proof: null,
      ...some,
    });
it.each([
  ['the laptop', () => <GlassCollect />],
  ['the phone', () => <PhoneCollect at={0} />],
] as const)('lets a supplier collect a link in Spanish, once, on %s', async (_on, Page) => {
  const collect = vi.fn<Pay['collect']>(async (): Promise<PayOutcome> => ({ result: 'accepted', item: 'c1' })),
    draw = (key: string, came: PayCame): Promise<void> =>
      show(<i key={key}>{Page()}</i>, { pay: partial<Pay>({ came: live(came), collect, items: live([]), elsewhere: live([]) }) });
  await draw('open', { item: link(), from: shop, words: null, can: true });
  isSpanish('open');
  expect(box.textContent).toContain('US$\u00a01.410,50');
  collect.mockResolvedValueOnce({ result: 'refused', code: 'personal_pay.link_paused', words: 'Paused.' });
  await act(async () => button('Cobrar US$\u00a01.410,50').click());
  isSpanish('paused');
  await act(async () => button('Cobrar US$\u00a01.410,50').click());
  expect(collect).toHaveBeenCalledTimes(2);
  expect(opened).toEqual([{ k: 'paid', id: 'c1' }]);
  const nobody = { from: null, item: null, can: false };
  for (const [key, came] of Object.entries<PayCame>({
    door: { ...nobody, words: 'Sign in to collect it. It stays here until then.' },
    gone: { ...nobody, words: 'This link doesn’t exist. Ask the sender for a new one.', over: true },
    away: { ...nobody, words: 'Payments between people aren’t available right now.' },
    wallet: { item: link(), from: shop, words: 'Your wallet isn’t ready yet. Once it is, you can take it here.', can: false },
    sending: { item: link(), from: shop, words: 'Not ready yet. This page updates once it is.', can: false },
    mine: {
      item: link({ state: 'collected', collectedAt: Date.now() }),
      from: shop,
      words: 'You collected it at 14:30. It is in your wallet.',
      can: false,
    },
    over: {
      item: link({ state: 'ended' }),
      from: shop,
      words: 'No longer available: it was collected or went back.',
      can: false,
    },
    own: {
      item: link({ way: 'out', who: shop, state: 'collected', collectedAt: Date.now() }),
      from: null,
      words: 'This is your own link.',
      can: false,
    },
  })) {
    await draw(key, came);
    isSpanish(key);
  }
});

// ---------------------------------------------------------------- bringing dollars over
const preview = (some: Partial<MoneyPreview> = {}): MoneyPreview =>
    partial<MoneyPreview>({
      problems: [],
      way: { asset: 'USDC', from: 'trading', to: 'wallet', legs: 1 } as never,
      amount: '1411.5',
      fee: '1',
      arrives: '1410.5',
      takes: 240,
      from: { before: '5000', after: '3588.5' },
      to: null,
      risk: null,
      ...some,
    }),
  draft = { do: 'move', asset: 'USDC', amount: '1411.5', from: 'trading', to: 'wallet' } as const,
  reviewed = (some: Partial<MoneyReviewed> = {}): MoneyReviewed =>
    partial<MoneyReviewed>({
      id: 'm1',
      draft,
      preview: preview(),
      words: 'Take $1,411.50 out of trading. $1,410.50 arrives in your wallet on Base.',
      steps: ['Confirm it’s you, if asked', 'Your wallet signs', 'It leaves trading', 'It arrives in your wallet on Base'],
      must: [],
      until: Date.now() + 6e4,
      ...some,
    });
it.each([
  [
    'the laptop',
    () => (
      <Speaks>
        <Review draft={draft} />
      </Speaks>
    ),
  ],
  [
    'the phone',
    () => (
      <Speaks>
        <PhoneSureMoney draft={draft} at={0} shop />
      </Speaks>
    ),
  ],
] as const)('reviews what comes over from trading in Spanish, and sends it once, on %s', async (on, Page) => {
  const send = vi.fn<Money['send']>(async () => ({ result: 'accepted', move: 'm1' })),
    draw = (key: string, review: Money['review']): Promise<void> =>
      show(<i key={key}>{Page()}</i>, {
        money: partial<Money>({
          ways: live([]),
          people: live([]),
          moves: live([]),
          gaps: live([]),
          preview: () => preview(),
          review,
          send,
          move: () => live(null),
        } as never),
        holdings: live([{ id: 'w', asset: 'USDC', where: 'wallet', amount: '89' } as never]),
      });
  await draw('waits', () => new Promise(() => {}));
  isSpanish('waits');
  await draw('no', async () => ({
    refused: 'next.unread',
    words: 'Your wallet couldn’t be read. Nothing was sent. Try again in a moment.',
  }));
  await vi.waitFor(() => expect(box.textContent).toContain('No pudimos leer tu billetera'));
  isSpanish('a no');
  await draw('no words', async () => ({ refused: 'next.brand_new', words: 'Something nobody translated.' }));
  await vi.waitFor(() => expect(box.textContent).toContain('Ahora no se puede traer. No salió nada.'));
  isSpanish('a no that is new');
  await draw('risks', async () =>
    reviewed({
      must: [{ must: 'accept', id: 'again', words: 'You sent $1,411.50 this way at 14:30. Send another?' }] as never,
      changed: ['Fee: $1.00 before, $2.00 now'],
      preview: preview({
        problems: [
          {
            field: 'amount',
            weight: 'warns',
            words: 'This leaves less margin for your open positions, so they can be liquidated sooner.',
          },
        ],
      }),
    }),
  );
  await vi.waitFor(() => expect(box.textContent).toContain('¿Lo traés otra vez?'));
  isSpanish('risks');
  await draw('good', async () => reviewed());
  await vi.waitFor(() => expect(box.textContent).toContain('Llegan US$\u00a01.410,50 a tu billetera.'));
  isSpanish('good');
  await hold('Mantené apretado para traer US$\u00a01.411,50', () => expect(send).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(opened).toMatchObject([{ k: 'move', id: 'm1' }]));
  // On the phone the next page is a sheet of its own, and has to hear whose it is.
  if (on === 'the phone') expect(opened).toMatchObject([{ shop: true }]);
});
const moved = (some: Partial<Move> = {}): Move =>
  partial<Move>({
    id: 'm1',
    kind: 'withdraw',
    words: 'Moving',
    asset: 'USDC',
    amount: '1411.5',
    fee: '1',
    arrives: '1410.5',
    from: { where: 'trading' },
    to: { where: 'wallet' },
    startedAt: Date.now() - 6e4,
    endedAt: null,
    state: 'moving',
    late: false,
    now: { where: 'on its way', words: 'On its way to your wallet.' },
    steps: [
      { words: 'You confirmed it', at: 1, state: 'done' },
      { words: 'Your wallet signed it', at: Date.now(), state: 'done' },
      { words: 'It left trading', at: Date.now(), state: 'done' },
      { words: 'The network confirms it', at: null, state: 'now' },
      { words: 'It arrives in your wallet on Base', at: null, state: 'next' },
    ],
    expected: Date.now() + 2e5,
    needs: null,
    problem: null,
    canStop: false,
    proof: { words: 'On Base', value: '0x1', link: null },
    ...some,
  });
it.each([
  ['the laptop', () => <MoveCard id="m1" />],
  ['the phone', () => <MoveIs id="m1" />],
] as const)('tells in Spanish how money that comes over stands, in every state, on %s', async (_on, Page) => {
  const spending: Partial<Move> = {
    kind: 'move',
    from: { where: 'spending' },
    fee: '0',
    arrives: '1411.5',
    steps: [
      { words: 'Left Spending', at: 1, state: 'done' },
      { words: 'Reaches your wallet', at: null, state: 'now' },
    ],
  };
  const states: readonly Partial<Move>[] = [
    {},
    // Begun on an earlier day, so its day stands there and not its hour.
    { startedAt: 1 },
    { expected: null },
    { expected: 1 },
    { late: true },
    { unread: true },
    { now: { where: 'trading', words: 'Requested from the exchange.' } },
    { state: 'arrived', endedAt: Date.now(), now: { where: 'wallet', words: 'It is in your wallet.' } },
    { arrives: null, fee: null },
    { state: 'asking', now: { where: 'not known', words: 'We didn’t hear back.' } },
    ...(['code', 'signature', 'go on'] as const).map((what): Partial<Move> => ({
      state: 'needs you',
      canStop: true,
      now: { where: 'trading', words: '$1,411.50 is in trading. Nothing sent yet.' },
      needs: {
        what,
        words: {
          code: 'Enter the 6-digit code from your authenticator app.',
          signature: 'Sign in your wallet. Nothing sent yet.',
          'go on': 'Confirm it’s you. Nothing sent yet.',
        }[what],
        until: null,
      },
    })),
    { state: 'came back', endedAt: 1, now: { where: 'trading', words: 'In your trading account.' } },
    { state: 'stopped', endedAt: 1, now: { where: 'not known', words: 'It never left.' }, problem: 'It didn’t go through.' },
    spending,
    { ...spending, state: 'arrived', endedAt: 1, now: { where: 'wallet', words: 'In your wallet.' } },
  ];
  for (const [n, some] of states.entries()) {
    const m = moved(some);
    await show(
      <Speaks key={n}>
        <Page />
      </Speaks>,
      { money: partial<Money>({ move: () => live(m), moves: live([m]), ways: live([]), people: live([]) }) },
    );
    isSpanish(JSON.stringify(some));
    expect(box.textContent, JSON.stringify(some)).toMatch(/US\$\u00a01\.41[01],50/);
    // What came back or never left cost nothing: the fee that was quoted must not stand there as paid.
    if (m.state === 'came back' || m.state === 'stopped') expect(box.textContent, JSON.stringify(some)).not.toMatch(/US\$\u00a01,00/);
    if (m.state === 'came back') expect(box.textContent).toContain('Ninguno');
  }
});
// Catches: a shop on the phone that is led through the app's own English form for the dollars it is short of.
it('goes from a payment that is short straight to the review of what comes over, on the phone', async () => {
  const pays = { do: 'pay', to: shop, amount: '1500', note: 'INV-207', supplier: true, opened: 1 } as const;
  await show(<PhoneSurePay draft={pays as never} at={0} />, {
    money: partial<Money>({ ways: live([]), people: live([]), moves: live([]), preview: () => preview({ fee: '1' }) }),
    pay: partial<Pay>({
      here: live(true),
      now: live({ most: '89.5', off: null, links: true }),
      people: live([shop]),
      items: live([]),
      elsewhere: live([]),
      leave: () => undefined,
      review: () => new Promise(() => {}),
    }),
  });
  isSpanish('short');
  await act(async () => button('Primero traé US$\u00a01.411,50 desde Spending').click());
  expect(opened).toEqual([
    { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '1411.5', from: 'spending', to: 'wallet' }, shop: true },
  ]);
});
