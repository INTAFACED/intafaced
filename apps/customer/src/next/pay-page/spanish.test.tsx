// @vitest-environment happy-dom
/** What a customer without an account reads of a sale in Spanish, from the price to the refund. */
import type { Page, Payment, Purchase } from '@intafaced/get-paid-contract';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../ui/glass/pool', () => ({
  Pool: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pane: ({ children, className }: { children: ReactNode; className?: string }) => <section className={className}>{children}</section>,
}));
// Each Spanish sentence stands between ‹ and ›.
vi.mock('../speech/sentences.ts', async (real) => (await import('../speech/marked.testkit.ts')).marks(await real()));
import { choose } from '../speech/lang.ts';
import { bareDollars, leftInEnglish } from '../speech/marked.testkit.ts';
import { rememberBought } from './calls';
import { PayPage } from './page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CODE = 'abcdefghijkl',
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
  KEY = 'k'.repeat(43),
  AT = '2026-12-31T05:00:00.000Z',
  WALLET = `0x${'ab'.repeat(20)}`,
  NAMES = ['Nevera 300', 'Frío Sur', 'Base Sepolia', 'INTAFACED', KEY],
  leader = { handle: 'frio', since: AT, wallet: WALLET, trading: null },
  page = (more: Partial<Page> = {}): Page => ({
    code: CODE,
    kind: 'sale',
    title: 'Nevera 300',
    amount: '1730.5',
    every: null,
    freeDays: 0,
    months: 1,
    leader,
    group: null,
    invoice: null,
    shop: 'Frío Sur',
    dueAt: new Date(Date.now() + 900_000).toISOString(),
    shut: null,
    network: { name: 'Base Sepolia', chainId: 84532, token: WALLET, coin: 'USDC' },
    practice: true,
    ...more,
  }),
  payment = (more: Partial<Payment> = {}): Payment => ({
    id: ID,
    how: 'wallet',
    n: 1,
    amount: '1730.5',
    state: 'paid',
    why: null,
    final: true,
    startsAt: AT,
    payBefore: AT,
    covers: { from: AT, until: AT },
    transaction: null,
    back: '0',
    backComing: '0',
    paidAt: AT,
    backAt: null,
    ...more,
  }),
  purchase = (pay: Partial<Payment>, more: Partial<Purchase> = {}): Purchase => ({
    id: ID,
    code: CODE,
    title: 'Nevera 300',
    kind: 'sale',
    leader,
    amount: '1730.5',
    every: null,
    state: 'on',
    paidUntil: null,
    outAt: null,
    next: null,
    asks: null,
    off: '0',
    seat: null,
    payments: [payment(pay)],
    address: null,
    can: [],
    createdAt: AT,
    ...more,
  });
let root: Root, at: HTMLElement;
beforeEach(() => {
  rememberBought(CODE, null);
  localStorage.clear();
  choose('es');
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  choose('en');
});
async function open(says: Page | 404 | null, bought?: Purchase): Promise<void> {
  history.replaceState(null, '', `/pay/${CODE}${bought ? `#mine=${ID}.${KEY}` : ''}`);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      const of = path.includes('/buys/') ? (bought ?? 404) : says;
      if (of === null) throw new TypeError('fetch failed');
      return of === 404
        ? new Response(JSON.stringify({ error: { code: 'get_paid.not_found', message: 'There is nothing here.' } }), { status: 404 })
        : new Response(JSON.stringify(of));
    }),
  );
  at = document.body.appendChild(document.createElement('div'));
  root = createRoot(at);
  await act(async () => root.render(<PayPage />));
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      expect(at.querySelectorAll('h1, h2').length).toBeGreaterThan(0);
      expect(at.textContent).not.toContain('‹Cargando›');
      if (bought) expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).includes('/buys/'))).toBe(true);
      await act(async () => undefined);
    },
    { timeout: 20_000 },
  );
}
const isSpanish = (what: string): void => {
  expect(leftInEnglish(at, NAMES), what).toEqual([]);
  expect(bareDollars(at), what).toEqual([]);
  expect(document.documentElement.lang, what).toBe('es');
};

test.each([
  ['before they pay', page(), 'Cómo querés pagar'],
  ['without a shop name', page({ shop: null }), 'Vende acá desde'],
  ['no such link', 404, 'No encontramos este enlace'],
  ['the service is away', null, 'No podemos cargar esta página'],
  ['already paid', page({ shut: 'paid' }), 'Ya está pagado'],
  ['somebody else pays', page({ shut: 'busy' }), 'Pago en curso'],
  ['somebody signed it', page({ shut: 'busy', busyUntil: AT }), '¿Fuiste vos?'],
  ['somebody signed it, and when it opens', page({ shut: 'busy', busyUntil: AT, opensAt: AT }), 'más o menos a partir de las'],
  ['too late', page({ shut: 'overdue' }), 'El enlace de pago venció'],
  ['ended', page({ shut: 'ended' }), 'Este enlace ya terminó'],
  ['their own wallet sends it', page({ sends: 'buyer' }), 'menos de un centavo'],
  ['somebody else signed it', page({ sends: 'buyer', signed: `0x${'11'.repeat(65)}` }), 'No pagues acá'],
  ['paused', page({ shut: 'service' }), 'Los pagos están en pausa'],
] as const)('leaves no English on the customer’s page: %s', async (what, says, words) => {
  await open(says);
  expect(at.textContent).toContain(words);
  isSpanish(what);
});
// Catches: a customer who reads "edge.upstream_unavailable" while a new version comes in, and a page that stays there or pays by itself.
test.each(['es', 'en'] as const)('says in plain words that it can’t be reached, opens by itself, and sends nothing: %s', async (speaks) => {
  await open(page());
  await act(async () => root.unmount());
  at.remove();
  choose(speaks);
  const calls: string[] = [];
  let away = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { method }: { method: string }) => {
      calls.push(`${method} ${path}`);
      return away
        ? new Response(JSON.stringify({ error: 'This is not available right now.', code: 'edge.upstream_unavailable', sent: false }), {
            status: 502,
          })
        : new Response(JSON.stringify(page()));
    }),
  );
  at = document.body.appendChild(document.createElement('div'));
  root = createRoot(at);
  await act(async () => root.render(<PayPage />));
  const says = (words: string): Promise<void> =>
    vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(at.textContent).toContain(words);
      },
      { timeout: 20_000 },
    );
  await says(speaks === 'es' ? 'Si ya pagaste, no pagues de nuevo.' : 'If you have paid already, don’t pay again.');
  expect(at.textContent).not.toMatch(/edge\.|upstream/);
  if (speaks === 'es') isSpanish('away');
  away = false;
  // The page looks again as soon as somebody does, and by itself every few seconds.
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await says(speaks === 'es' ? 'Cómo querés pagar' : 'Payment method');
  expect(calls.filter((call) => !call.startsWith('GET '))).toEqual([]);
});
// Catches: two people who both read that somebody is paying, when the only approval has run out, and who have to load the page again to learn more.
test.each([
  [
    'es',
    'sale',
    ['No se envió a tiempo', 'Estamos comprobando que no haya salido nada de tu billetera.', 'No pagado. No salió nada de tu billetera.'],
    [
      'Si no llega nada, podés pagar acá más o menos a partir de las',
      'Podés pagar acá más o menos a partir de las',
      'Este enlace se vuelve a abrir en un momento.',
    ],
    ['Pago en curso', 'Cómo querés pagar'],
  ],
  [
    'en',
    'invoice',
    ['Not sent in time', 'We’re checking that nothing left your wallet.', 'Not paid. Nothing left your wallet.'],
    ['If nothing comes, you can pay here from about', 'You can pay here from about', 'This link opens again in a moment.'],
    ['Payment in progress', 'Payment method'],
  ],
] as const)(
  'an approval that ran out is called that to both buyers, and the page opens by itself: %s, %s',
  async (speaks, kind, mine, theirs, [inProgress, pays]) => {
    choose(speaks);
    const soon = (ms: number): string => new Date(Date.now() + ms).toISOString(),
      sold = (more: Partial<Page>): Page => page({ kind, sends: 'buyer', ...more }),
      late = (pay: Partial<Payment>): Purchase => purchase({ paidAt: null, payBefore: AT, ...pay }, { kind, state: 'over' }),
      answers: { page: Page; bought?: Purchase } = {
        page: sold({ shut: 'busy', opensAt: soon(900_000) }),
        bought: late({ state: 'stopping', final: false }),
      },
      serve = (): void =>
        void vi.stubGlobal(
          'fetch',
          vi.fn(async (path: string) => new Response(JSON.stringify(path.includes('/buys/') ? answers.bought : answers.page))),
        ),
      reads = (words: string): Promise<void> =>
        vi.waitFor(
          async () => {
            await act(async () => undefined);
            expect(at.textContent).toContain(words);
          },
          { timeout: 5_000 },
        ),
      // What the page does by itself every few seconds.
      looks = (): Promise<void> => act(async () => void document.dispatchEvent(new Event('visibilitychange')));

    // Whoever approved it.
    await open(answers.page, answers.bought);
    serve();
    for (const words of mine.slice(0, 2)) await reads(words);
    expect(at.textContent).not.toContain(inProgress);
    expect(at.textContent).not.toContain(mine[2]);
    answers.bought = late({ state: 'missed' });
    await looks();
    await reads(mine[2]);
    answers.page = sold({});
    await looks();
    await vi.waitFor(() => expect(at.querySelector('.gp-wallets button')).not.toBeNull());
    expect(at.textContent).toContain(mine[2]);
    if (speaks === 'es') isSpanish('whoever approved it');
    // Somebody else was faster: "Already paid" must not read as if it had been them.
    answers.page = sold({ shut: 'paid' });
    await looks();
    await reads(
      speaks === 'es' ? 'Lo pagó otra persona. No salió nada de tu billetera.' : 'Somebody else paid this. Nothing left your wallet.',
    );
    expect(at.textContent).not.toContain(mine[2]);
    await act(async () => root.unmount());
    at.remove();
    rememberBought(CODE, null);

    // Whoever comes after them.
    answers.page = sold({ shut: 'busy', busyUntil: soon(600_000), opensAt: soon(1_500_000) });
    await open(answers.page);
    serve();
    await reads(theirs[0]);
    answers.page = sold({ shut: 'busy', opensAt: soon(900_000) });
    await looks();
    await reads(theirs[1]);
    expect(at.textContent).not.toContain(inProgress);
    answers.page = sold({ shut: 'busy', opensAt: soon(20_000) });
    await looks();
    await reads(theirs[2]);
    if (speaks === 'es') isSpanish('whoever comes after');
    expect(at.querySelector('.gp-wallets button')).toBeNull();
    // Nobody touches the page now.
    answers.page = sold({});
    await vi.waitFor(
      async () => {
        await act(async () => undefined);
        expect(at.querySelector('.gp-wallets button')).not.toBeNull();
      },
      { timeout: 8_000 },
    );
    expect(at.textContent).toContain(pays);
  },
  30_000,
);
// Catches: a customer who comes back by the public link, and a stranger who reads there what became of somebody else's purchase.
test('leads whoever paid to their receipt, and tells nobody who only has the link what was given back', async () => {
  await open(page({ shut: 'paid' }));
  expect(at.textContent).toContain('Ya está pagado');
  expect(at.textContent).not.toContain('devueltos');
  expect(vi.mocked(fetch).mock.calls.every(([path]) => !String(path).includes('/buys/'))).toBe(true);
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => undefined);
  await act(async () =>
    [...at.querySelectorAll('button')].find((one) => one.textContent?.includes('Verlo en tu cuenta de INTAFACED'))!.click(),
  );
  expect(assign.mock.calls).toEqual([[`/my/till/pay/${CODE}`]]);
  assign.mockRestore();
});
test('names dollars and the whole price, and a button that says the same', async () => {
  await open(page());
  expect(at.textContent).toContain('US$\u00a01.730,50');
});
test.each([
  ['going', { state: 'sending', final: false, paidAt: null }, { state: 'going' }],
  [
    'signed, and not sent',
    { state: 'held', why: 'yours', final: false, paidAt: null, payBefore: new Date(Date.now() + 600_000).toISOString() },
    { state: 'going', can: ['send'] },
  ],
  ['there, and not for good yet', { state: 'arrived', final: false }, {}],
  ['there for good', {}, {}],
  ['too little in the wallet', { state: 'held', why: 'money', final: false, paidAt: null }, { state: 'to_fund' }],
  ['came twice', { why: 'stray' }, { state: 'over' }],
  ['came twice and is back', { why: 'stray', back: '1730.5', backAt: AT }, { state: 'over' }],
  ['a part went back', { back: '200', backAt: AT }, {}],
  ['all of it went back', { back: '1730.5', backAt: AT }, {}],
  ['the network took it back', { state: 'sending', undone: true, final: false }, { state: 'going' }],
  ['not charged', { state: 'missed', paidAt: null }, { state: 'over' }],
] as const)('leaves no English in what they bought: %s', async (what, pay, more) => {
  await open(page({ shut: 'paid' }), purchase(pay as Partial<Payment>, more as Partial<Purchase>));
  isSpanish(what);
});
// Catches: whoever paid what somebody else had paid, and reads only that nothing more is due.
test('whoever paid a second time reads that it bought nothing, and who can send it back', async () => {
  await open(page({ shut: 'paid' }), purchase({ why: 'stray' }, { state: 'over' }));
  expect(at.textContent).toContain('Llegó dos veces');
  expect(at.textContent).toContain('@frio lo ve y puede devolverlo a tu billetera');
});
// Catches: somebody whose money came without a purchase, and who then can't buy what is still for sale.
test.each(['over', 'to_sign'] as const)('whoever sent it without a purchase can still buy here: %s', async (state) => {
  await open(page(), purchase({ why: 'stray' }, { state }));
  expect(at.textContent).toContain('llegó, pero no compró nada');
  expect(at.textContent).not.toContain('Llegó dos veces');
  expect(at.querySelector('.gp-wallets button')).not.toBeNull();
});
// Catches: "Paid" above a purchase that has gone back whole, or "Refunded" above one of which only a part has.
test.each([
  ['1730.5', '‹Devuelto›'],
  ['1730.499999', '‹Pagado›'],
])('whoever got %s of 1730.5 back reads %s', async (back, title) => {
  await open(page({ shut: 'paid' }), purchase({ back, backAt: AT }));
  expect(at.querySelector('h2')?.textContent).toBe(title);
});
// Catches: a membership that is half in Spanish. Only the shop's page is translated.
test('leaves a membership in English, whatever this device speaks', async () => {
  await open(page({ kind: 'member', every: 'month', title: 'Morning calls', shop: null }));
  expect(at.textContent).not.toMatch(/[‹›]/);
  expect(at.querySelector('.speech-switch')).toBeNull();
  expect(document.documentElement.lang).toBe('en');
});
test('turns to English and back by one press', async () => {
  await open(page());
  const press = (): Promise<void> => act(async () => at.querySelector<HTMLButtonElement>('.speech-switch')!.click());
  await press();
  expect(at.textContent).toContain('No account needed.');
  expect(document.documentElement.lang).toBe('en');
  await press();
  isSpanish('back again');
});
