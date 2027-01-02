// @vitest-environment happy-dom
import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Known, Live, Plug } from '../../../plug.ts';
import type { Came, Morning, Offer, Page, Payment, Purchase, Sale } from '../../../plug/rooms/get-paid.ts';
import type { Move } from '../../../plug/money.ts';
import type { Pay, PayAsking, PayNow } from '../../../plug/pay.ts';
import type { Me } from '../../../plug/person.ts';
import type { TillChoice, TillPart } from '../../../plug/rooms/till.ts';
import type { SpendNow } from '../../../plug/spend.ts';
import { dayOf } from './today.tsx';
import { rememberLink } from '../../../get-paid/whose.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { CHOOSE_SHOP } from '../../pay/my-name.tsx';
import { Counter, price } from './counter.tsx';
import { Buyer } from './sale.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });
const code = 'ABC123123123',
  id = '7b3f2222-30b9-4155-8813-ba61ff346495',
  amount = '4.5',
  title = 'Flat white',
  dueAt = new Date(Date.now() + 900000).toISOString(),
  at = new Date().toISOString();
const offer = partial<Offer>({ code, title, amount, dueAt, kind: 'sale', state: 'open', paid: false });
const page = partial<Page>({
  code,
  title,
  amount,
  dueAt,
  kind: 'sale',
  leader: { wallet: '0x42', handle: 'corner', trading: null, since: at },
  network: { coin: 'USDC', name: 'Local network', chainId: 31337, token: '0x21' },
  shut: null,
});
const paid = { id, amount, final: true, back: '0', backComing: '0' };

function draw() {
  const host = document.createElement('div'),
    root = createRoot(host),
    to = vi.fn(),
    buy = vi.fn(),
    giveBack = vi.fn(),
    change = vi.fn<TillPart['sales']['change']>(async () => ({ done: offer }));
  function open(path: string, args: { sale?: Sale; page?: Page; buys?: Purchase[] } = {}) {
    const engine: TillPart = {
      owner: { read: () => 'alex', watch: () => () => {} },
      sales: {
        morning: live(partial<Morning>({ buys: args.buys ?? [] })),
        page: () => live(args.page ?? page),
        sale: () => live(args.sale ?? { offer, came: [] }),
        doing: live(null),
        wallet: { read: () => null, watch: () => () => {} },
        receipt: vi.fn(),
        urlOf: ({ code: c }) => 'https://shop.test/pay/' + c,
        make: vi.fn(),
        buy,
        giveBack,
        sendBack: vi.fn(),
        cancelBack: vi.fn(),
        byHand: vi.fn(),
        change,
      },
    };
    act(() => root.render(<Counter plug={partial<Plug>({})} at={path + '/' + code} engine={engine} to={to} door={vi.fn()} />));
    return host.textContent;
  }
  return { host, open, buy, giveBack, change, close: () => act(() => root.unmount()) };
}
it.each([
  ['4.50', '4.5'],
  ['4,50', '4.5'],
  ['0.01', '0.01'],
  ['123456789012.99', '123456789012.99'],
  ['4.501', null],
  ['0.00', null],
  ['-1', null],
  ['1e2', null],
  ['1,000.00', '1000'],
  ['1,500', '1500'],
  ['1.500', null],
  ['1.500,50', '1500.5'],
  ['1,00.00', null],
])('takes %s only down to whole cents', (typed, result) => {
  expect(price(typed!)).toBe(result);
});
it('offers a code only for a waiting sale, never after expiry or once somebody has paid', () => {
  const { host, open, close } = draw();
  expect(open('sale')).toContain('Waiting for payment');
  expect(host.querySelector('svg')).not.toBeNull();
  expect(open('sale', { sale: { offer: { ...offer, dueAt: at }, came: [] } })).toContain('Expired');
  expect(host.querySelector('svg')).toBeNull();
  expect(open('sale', { sale: { offer: { ...offer, paid: true }, came: [] } })).toContain('Confirming');
  expect(host.querySelector('svg')).toBeNull();
  close();
});
// Catches: a shopkeeper who waits for a payment that nobody can make, and is told to cancel a code where nothing cancels it.
it('says until when a refused payment keeps the code, and calls it off', async () => {
  const { host, open, change, close } = draw(),
    mine = { ...offer, id };
  const said = open('sale', { sale: { offer: mine, came: [], refusedUntil: new Date(2027, 0, 2, 4, 10).toISOString() } });
  expect(said).toContain('Payment refused. Nobody can pay this code before 04:10. Cancel it and show a new one.');
  expect(said).not.toContain('Waiting for payment');
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Cancel this code')!.click());
  expect(change).toHaveBeenCalledWith(id, { state: 'ended' });
  expect(open('sale', { sale: { offer: { ...mine, state: 'ended' }, came: [] } })).toContain('Take another payment');
  expect(open('sale', { sale: { offer: mine, came: [], refusedUntil: null } })).not.toContain('Cancel this code');
  close();
});
// Catches: a phone that is held to the till after the sale is over or paid, and is still given its bill, or that of the customer before.
it('holds a bill out to another phone only while it can be paid', () => {
  const heard: string[] = [],
    till: { postMessage(link: string): void; onmessage: ((said: { data: unknown }) => void) | null } = {
      postMessage: (link) => void heard.push(link),
      onmessage: null,
    };
  vi.stubGlobal('intafacedTill', till);
  const { host, open, close } = draw();
  open('sale');
  expect(heard).toEqual(['https://shop.test/pay/' + code]);
  expect(host.textContent).toContain('Press Scan in Pay');
  act(() => till.onmessage?.({ data: 'ready' }));
  expect(host.textContent).toContain('Hold their phone');
  act(() => till.onmessage?.({ data: 'read' }));
  expect(host.textContent).toContain('Their phone has the bill.');
  open('sale', { sale: { offer: { ...offer, paid: true }, came: [] } });
  expect(heard.at(-1)).toBe('');
  open('sale', { sale: { offer: { ...offer, dueAt: at }, came: [] } });
  expect(heard).toHaveLength(2);
  close();
  vi.unstubAllGlobals();
});
// Catches: a guest who waits minutes for "Paid" while the dollars are there, a refund that says it left before the sale is final, and a shop that hands out
// goods for a payment that the network took back.
it('says Received to both as soon as it is there and Paid once it is final, and to both when the network takes it back', () => {
  const { host, open, close } = draw(),
    buys = (fields: Partial<Payment>) => [partial<Purchase>({ code, payments: [partial<Payment>({ ...paid, final: false, ...fields })] })];
  const shop = open('sale', {
    sale: { offer: { ...offer, paid: true }, came: [partial<Came>({ ...paid, at, left: amount, final: false })] },
  });
  const person = open('pay', { page: { ...page, shut: 'paid' }, buys: buys({ state: 'arrived', paidAt: at }) });
  for (const view of [shop, person]) expect(view).toMatch(/Received.*the network could still undo it/);
  expect(shop).toContain('wait until this says Paid');
  expect(person).not.toContain('wait until this says Paid');
  expect(shop).toContain('Take another payment');
  // It can be agreed to now, and leaves only once the sale is final.
  expect(shop).toContain('Hold to refund');
  expect(shop).not.toMatch(/Refund on the way|Refunded/);
  for (const again of [true, false]) {
    const gone = open('sale', { sale: { offer, came: [], undone: [{ id, for: title, kind: 'sale', code, amount, at, again }] } });
    expect(gone).toContain('Not paid');
    expect(gone).toContain(again ? 'being sent again' : 'won’t come any more');
    expect(host.querySelector('svg')).toBeNull();
  }
  const told = open('pay', { page: { ...page, shut: 'busy' }, buys: buys({ state: 'sending', undone: true }) });
  expect(told).toContain('it isn’t paid. It’s being sent again: don’t pay twice.');
  expect(told).not.toContain('Hold to pay');
  close();
});
// Catches: a customer who reads "@trader_29691e" as the shop, and a shop that can't take money with somebody waiting because it has no name yet.
it('asks a shop without a name for one before its first sale, and lets it go on', () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    open = vi.fn(),
    sales = partial<TillPart['sales']>({ morning: live(partial<Morning>({ buys: [] })), doing: live(null) }),
    show = (handle: string) => {
      const person = partial<NonNullable<Plug['person']>>({ me: live(partial<Me>({ handle, findable: true, handleChanges: null })) }),
        plug = partial<Plug>({ person }),
        engine: TillPart = { owner: { read: () => 'alex', watch: () => () => {} }, sales };
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug, open })}>
            <Counter plug={plug} at="" engine={engine} to={vi.fn()} door={vi.fn()} />
          </HouseIs.Provider>,
        ),
      );
    },
    press = (words: string) => act(() => [...host.querySelectorAll('button')].find((one) => one.textContent === words)?.click());
  show('trader_29691ef02340');
  expect(host.textContent).toContain('Now that is @trader_29691ef02340.');
  expect(host.querySelector('input')).toBeNull();
  press('Choose a name');
  expect(open).toHaveBeenCalledWith('home', 0, '', CHOOSE_SHOP, undefined);
  press('Not now');
  expect(host.querySelector('input')).not.toBeNull();
  show('corner');
  expect(host.textContent).not.toContain('Choose a name');
  act(() => root.unmount());
});
function typeIn(field: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}
// Catches: 45 typed and 5 charged. A browser draws between two listeners of one key, which a test's own event doesn't do by itself.
it('keeps the first digit of somebody who types without touching the field', () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    sales = partial<TillPart['sales']>({ morning: live(partial<Morning>({ buys: [] })), doing: live(null) }),
    engine: TillPart = { owner: { read: () => 'mia', watch: () => () => {} }, sales };
  act(() => root.render(<Counter plug={partial<Plug>({})} at="" engine={engine} to={vi.fn()} door={vi.fn()} />));
  host.querySelector('form')!.addEventListener('input', () => flushSync(() => undefined), true);
  for (const [label, text] of [
    ['Amount in dollars', '4'],
    ['What for?', 'T'],
  ] as const) {
    const field = [...host.querySelectorAll('input')].find(
      (one) => one.getAttribute('aria-label') === label || one.closest('label')?.textContent === label,
    )!;
    act(() => typeIn(field, text));
    expect(field.value).toBe(text);
  }
  act(() => root.unmount());
});
// Catches: a cashier in a hurry who types the amount and finds a button that stays grey without a word.
it('shows a code for the amount alone, and its buyer reads that it is a sale', async () => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    make = vi.fn(async () => ({ done: { code: 'abcdefghijkl' } }) as never),
    sales = partial<TillPart['sales']>({ morning: live(partial<Morning>({ buys: [] })), doing: live(null), make }),
    to = vi.fn();
  act(() =>
    root.render(
      <Counter
        plug={partial<Plug>({})}
        at=""
        engine={{ owner: { read: () => 'mia', watch: () => () => {} }, sales }}
        to={to}
        door={vi.fn()}
      />,
    ),
  );
  act(() => typeIn(host.querySelector<HTMLInputElement>('input[aria-label="Amount in dollars"]')!, '4.50'));
  await act(async () => [...host.querySelectorAll('button')].find((one) => one.textContent === 'Show code for $4.50')!.click());
  expect(make).toHaveBeenCalledWith(expect.objectContaining({ amount: '4.5', title: 'Sale' }));
  expect(to).toHaveBeenCalledWith('sale/abcdefghijkl');
  act(() => root.unmount());
  host.remove();
});
// Catches: a form taken away from under somebody who types, and a question that comes back after each sale.
it('never puts the question for a name over a form that somebody has begun, and asks once', () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    sales = partial<TillPart['sales']>({ morning: live(partial<Morning>({ buys: [] })), doing: live(null) }),
    show = (user: string, handle: string | null, sale = 0) => {
      const person = partial<NonNullable<Plug['person']>>(
          handle ? { me: live(partial<Me>({ handle, findable: true, handleChanges: null })) } : {},
        ),
        engine: TillPart = { owner: { read: () => user, watch: () => () => {} }, sales };
      act(() => root.render(<Counter key={sale} plug={partial<Plug>({ person })} at="" engine={engine} to={vi.fn()} door={vi.fn()} />));
    },
    none = 'trader_29691ef02340',
    asks = () => host.textContent!.includes('Name your shop');
  // Nobody has touched it: the question may come.
  show('kim', null);
  show('kim', none);
  expect(asks()).toBe(true);
  act(() => [...host.querySelectorAll('button')].find((one) => one.textContent === 'Not now')!.click());
  expect(asks()).toBe(false);
  // After a sale the till is drawn anew. Somebody else on this phone is still asked.
  show('kim', none, 1);
  expect(asks()).toBe(false);
  show('lou', none, 2);
  expect(asks()).toBe(true);
  for (const [sale, touch] of [
    [3, (field: HTMLInputElement) => field.click()],
    [4, (field: HTMLInputElement) => typeIn(field, '4')],
  ] as const) {
    show('lou', null, sale);
    act(() => touch(host.querySelector('input')!));
    show('lou', none, sale);
    expect(asks()).toBe(false);
  }
  act(() => root.unmount());
});
// Catches: a question that is back each time the page is loaded, and one that stands there before anybody knows what they said to it.
it('keeps "Not now" for the next visit', () => {
  const host = document.createElement('div'),
    set = vi.fn(),
    sales = partial<TillPart['sales']>({ morning: live(partial<Morning>({ buys: [] })), doing: live(null) }),
    person = partial<NonNullable<Plug['person']>>({
      me: live(partial<Me>({ handle: 'trader_29691ef02340', findable: true, handleChanges: null })),
    }),
    // Each visit is somebody else, so that only what is kept can answer.
    visit = (user: string, said: Known<boolean>) => {
      const root = createRoot(host),
        kept = { ...still(said), set },
        plug = partial<Plug>({ person, kept: <T,>() => kept as Live<T> & { set(next: T): unknown } }),
        engine: TillPart = { owner: { read: () => user, watch: () => () => {} }, sales };
      act(() => root.render(<Counter plug={plug} at="" engine={engine} to={vi.fn()} door={vi.fn()} />));
      const asks = host.textContent!.includes('Name your shop');
      if (asks) act(() => [...host.querySelectorAll('button')].find((one) => one.textContent === 'Not now')!.click());
      act(() => root.unmount());
      return asks;
    };
  expect(visit('ada', { is: 'known', value: false, at: 1 })).toBe(true);
  expect(set).toHaveBeenCalledWith(true);
  expect(visit('ben', { is: 'known', value: true, at: 1 })).toBe(false);
  expect(visit('cleo', { is: 'loading' })).toBe(false);
});
it('shows the buyer who, what and how much, with no payment on open or rounding a smaller unit', () => {
  const { open, close, buy } = draw(),
    review = open('pay');
  for (const word of ['@corner', 'Flat white', '$4.50', 'Hold to pay']) expect(review).toContain(word);
  expect(open('pay', { page: { ...page, amount: '4.500001' } })).not.toContain('Hold to pay');
  expect(buy).not.toHaveBeenCalled();
  close();
});
// Catches: money for a sale that its seller never sees, and a buyer who waits at the till for a payment that can't go.
it('shows the seller everything that came for a sale, and the buyer why nothing goes', () => {
  const { host, open, close } = draw(),
    sold = partial<Came>({ ...paid, at, left: amount, stray: false }),
    other = partial<Came>({ ...paid, id: id.slice(0, -6) + '8c8c8c', at, left: amount, stray: true });
  const shop = open('sale', { sale: { offer: { ...offer, paid: true }, came: [other, sold] } });
  expect(host.querySelectorAll('.till-return')).toHaveLength(2);
  expect(shop).toContain('It didn’t pay for this sale. Give it back.');
  expect(shop?.indexOf(id.slice(-6))).toBeGreaterThan(-1);
  expect(shop?.indexOf(id.slice(-6))).toBeLessThan(shop?.indexOf('8c8c8c') ?? 0);
  // What nobody asked for doesn't take the code away from whoever stands there.
  expect(open('sale', { sale: { offer, came: [other] } })).toContain('Waiting for payment');
  expect(host.querySelector('svg')).not.toBeNull();
  const mine = (why: Payment['why']) => {
    const held = partial<Payment>({ id, amount, state: 'held', why, final: false, payBefore: at });
    return open('pay', { buys: [partial<Purchase>({ code, payments: [held] })] });
  };
  expect(mine('money')).toContain('Not paid yet.');
  expect(mine('paused')).toContain('Not paid. Nothing leaves your wallet');
  expect(open('pay', { page: { ...page, shut: 'busy' } })).toContain('Somebody is paying this right now.');
  // After a no of a card's owner nobody is paying, and whoever stands there next learns from when they can.
  expect(open('pay', { page: { ...page, shut: 'busy', freeAt: '2027-01-02T10:05:00Z' } })).toMatch(
    /Nobody paid this\. You can pay it here from .*05/,
  );
  // Somebody approved it and was too late: nobody is paying, and it opens again once that is there for good.
  const late = open('pay', { page: { ...page, shut: 'busy', opensAt: new Date(Date.now() + 1_000).toISOString() } });
  expect(late).toContain('An approved payment didn’t arrive in time. This link opens again in a moment.');
  expect(late).not.toContain('Somebody is paying');
  close();
});
it('shows a receipt and a return to the seller and the buyer alone, even after the code expires', () => {
  const { open, close, giveBack } = draw();
  const shut = { ...page, shut: 'paid' as const, dueAt: at };
  for (const back of ['0', amount]) {
    const line = { ...paid, back, paidAt: at, backAt: back === amount ? at : null },
      sale = { offer: { ...offer, paid: true, dueAt: at }, came: [partial<Came>({ ...line, at, left: back === '0' ? amount : '0' })] },
      buys = [partial<Purchase>({ code, payments: [partial<Payment>({ ...line, state: 'paid' })] })];
    const shop = open('sale', { sale }),
      person = open('pay', { page: shut, buys });
    for (const view of [shop, person]) {
      expect(view).toContain('Receipt …' + id.slice(-6));
      expect(view).not.toContain(id);
      expect(view).toContain(back === '0' ? 'Paid' : 'Refunded');
    }
    if (back === amount) expect(person).toContain('$4.50 back in your wallet at');
    else expect(shop?.indexOf('Take another payment')).toBeLessThan(shop?.indexOf('Hold to refund') ?? 0);
    expect(shop?.includes('Hold to refund')).toBe(back === '0');
  }
  expect(open('pay', { page: shut })).not.toContain('Receipt');
  expect(open('pay', { page: shut })).not.toContain('Hold to pay');
  expect(giveBack).not.toHaveBeenCalled();
  close();
});
it('shows what each way leaves, starts with the one that can pay, and pays with the one that is chosen', async () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    send = vi.fn(async () => 'taken' as const),
    buy = vi.fn(async () => ({ done: partial<Purchase>({}) }));
  const draw = async (spending: string | null, wallet: string, card: Partial<TillChoice> = {}) => {
    const plug = partial<Plug>({
        spend: {
          now: live(
            partial<SpendNow>({
              parts: [
                { pocket: 'spending', amount: spending },
                { pocket: 'wallet', amount: wallet },
              ],
            }),
          ),
          trading: live(null),
          mayLeave: () => false,
        },
      }),
      engine: TillPart = {
        owner: { read: () => 'alex', watch: () => () => {} },
        sales: {
          morning: live(partial<Morning>({ buys: [] })),
          page: () => live(page),
          sale: () => live({ offer, came: [] }),
          doing: live(null),
          wallet: { read: () => null, watch: () => () => {} },
          receipt: vi.fn(),
          urlOf: ({ code: c }) => c,
          make: vi.fn(),
          giveBack: vi.fn(),
          sendBack: vi.fn(),
          cancelBack: vi.fn(),
          byHand: vi.fn(),
          change: vi.fn(),
          buy,
          cards: { offer: async () => ({ id: 'k1', tail: '4821', ...card }), send },
        },
      };
    await act(async () => root.render(<Counter key={wallet} plug={plug} at={'pay/' + code} engine={engine} to={vi.fn()} door={vi.fn()} />));
  };
  const way = (name: string) => [...host.querySelectorAll('[role=radio]')].find((b) => b.textContent?.includes(name))!;
  await draw('146.5', '3');
  expect(way('4821').textContent).toContain('$146.50 now, $142.00 after');
  expect(way('Your wallet').textContent).toContain('$3.00, $1.50 short');
  expect(way('4821').getAttribute('aria-checked')).toBe('true');
  await draw(null, '30');
  expect(way('4821').textContent).toContain('unavailable');
  await act(async () => (way('Your wallet') as HTMLButtonElement).click());
  expect(way('Your wallet').getAttribute('aria-checked')).toBe('true');
  expect(way('Your wallet').textContent).toContain('$25.50 after');
  // Seen on the beta: a card over its limit was chosen, and its dead button stood over a wallet that could pay.
  for (const [wallet, card] of [
    ['31', { limit: 'This costs more than your limit per purchase.' }],
    ['32', { frozen: true }],
  ] as const) {
    await draw('146.5', wallet, card);
    expect(way('Your wallet').getAttribute('aria-checked')).toBe('true');
  }
  expect(send).not.toHaveBeenCalled();
  expect(buy).not.toHaveBeenCalled();
  act(() => root.unmount());
});
// Catches: a sale that shows what lies in MetaMask, lets somebody hold, and then refuses because it is paid from another wallet.
it('with MetaMask open it names the wallet that pays and what lies there, and opens it before anybody holds', async () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    openOurs = vi.fn(async () => {}),
    buy = vi.fn(async () => ({ done: partial<Purchase>({}) }));
  const draw = (now: Partial<SpendNow>) =>
    act(async () =>
      root.render(
        <Counter
          plug={partial<Plug>({ spend: { now: live(partial<SpendNow>(now)), trading: live(null), mayLeave: () => false, openOurs } })}
          at={'pay/' + code}
          engine={{
            owner: { read: () => 'alex', watch: () => () => {} },
            sales: partial<TillPart['sales']>({
              morning: live(partial<Morning>({ buys: [] })),
              page: () => live(page),
              sale: () => live({ offer, came: [] }),
              doing: live(null),
              wallet: { read: () => null, watch: () => () => {} },
              buy,
            }),
          }}
          to={vi.fn()}
          door={vi.fn()}
        />,
      ),
    );
  const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(name));
  const wallet = (amount: string) => ({ parts: [{ pocket: 'wallet' as const, amount }] });
  await draw({ ...wallet('300'), brought: { name: 'MetaMask', amount: '300', pays: true, ours: '30' } });
  expect(host.textContent).toContain('MetaMask is open. This is paid from your INTAFACED wallet.');
  expect(host.textContent).toContain('$30.00 now, $25.50 after');
  expect(host.textContent).not.toContain('$300');
  expect(button('Hold to pay')).toBeUndefined();
  await act(async () => button('Open your INTAFACED wallet')!.click());
  expect(openOurs).toHaveBeenCalledTimes(1);
  // What nobody can read isn't made up from the wallet that is open.
  await draw({ ...wallet('300'), brought: { name: 'MetaMask', amount: '300', pays: true } });
  expect(host.textContent).toContain('Balance unavailable');
  await draw(wallet('30'));
  expect(host.textContent).not.toContain('MetaMask');
  expect(button('Hold to pay $4.50')).toBeDefined();
  expect(buy).not.toHaveBeenCalled();
  act(() => root.unmount());
});
// Catches: somebody whose dollars are all in Trading stands at a counter with a refusal and no way on, or is offered the same move twice.
it('fills the wallet from Trading for a sale, and offers no card that draws on a Spending nobody has', async () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    bring = vi.fn(),
    told = new Set<() => void>();
  let moves: Known<readonly Move[]> = { is: 'known', value: [], at: 1 };
  const plug = partial<Plug>({
      // Savings could pay a shop abroad beside the wallet. A till takes nothing out of them, so they must not hide the way on.
      pay: partial<NonNullable<Plug['pay']>>({ now: live(partial<PayNow>({ most: '101', saved: '100', beside: true })) }),
      spend: {
        now: live(partial<SpendNow>({ parts: [{ pocket: 'wallet', amount: '1' }] })),
        trading: live(null),
        mayLeave: () => false,
      },
      money: partial<NonNullable<Plug['money']>>({
        ways: live([]),
        moves: { read: () => moves, watch: (f: () => void) => (told.add(f), () => told.delete(f)) } as never,
        preview: (() => ({ way: { fee: '1', most: '100' }, problems: [] })) as never,
      }),
    }),
    engine = partial<TillPart>({
      owner: { read: () => 'alex', watch: () => () => {} },
      sales: partial<TillPart['sales']>({
        morning: live(partial<Morning>({ buys: [] })),
        page: () => live(page),
        doing: live(null),
        cards: { offer: async () => ({ id: 'k1', tail: '4821' }), send: vi.fn() },
      }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open: vi.fn() })}>
        <Counter plug={plug} at={'pay/' + code} engine={engine} to={vi.fn()} door={vi.fn()} bring={bring} />
      </HouseIs.Provider>,
    ),
  );
  const button = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words);
  expect(host.textContent).not.toContain('4821');
  expect(host.textContent).toContain('$1.00, $3.50 short');
  await act(async () => button('Move $4.50 from Trading')!.click());
  expect(bring).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'wallet', amount: '4.5' });
  const turn = (value: readonly Partial<Move>[]) =>
    act(async () => {
      moves = { is: 'known', value: value as Move[], at: 2 };
      for (const f of told) f();
    });
  await turn([
    { id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'wallet' }, state: 'moving', arrives: '3.5' } as Partial<Move>,
  ]);
  expect(host.textContent).toContain('on its way from Trading');
  expect(button('Move $4.50 from Trading')).toBeUndefined();
  // It hasn't left as long as they haven't signed it.
  await turn([
    { id: 'm', asset: 'USDC', from: { where: 'trading' }, to: { where: 'wallet' }, state: 'needs you', arrives: '3.5' } as Partial<Move>,
  ]);
  expect(host.textContent).toContain('Your transfer from Trading waits for you.');
  expect(host.textContent).not.toContain('on its way');
  // It landed, and the wallet stands there as it was read before.
  await turn([]);
  expect(bring).toHaveBeenLastCalledWith(null);
  expect(host.textContent).toContain('Checking your wallet…');
  expect(button('Move $4.50 from Trading')).toBeUndefined();
  act(() => root.unmount());
});
// Catches: a page that only says "Checking" after a press nobody answered, and a wallet that pays what the card may have paid.
it('says that nobody answered a card, for a payment and a refund, and lets the same press go again', async () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    send = vi.fn<NonNullable<TillPart['sales']['cards']>['send']>().mockResolvedValue('unanswered'),
    came = partial<Came>({ ...paid, at, left: amount, how: 'card', ref: 'k1' } as Partial<Came>),
    sales = partial<TillPart['sales']>({
      morning: live(partial<Morning>({ buys: [] })),
      page: () => live(page),
      sale: () => live({ offer: { ...offer, paid: true }, came: [came] }),
      doing: live(null),
      wallet: { read: () => null, watch: () => () => {} },
      receipt: vi.fn(),
      urlOf: ({ code: c }) => c,
      cards: { offer: async () => ({ id: 'k1', tail: '4821' }), send },
    }),
    engine: TillPart = { owner: { read: () => 'alex', watch: () => () => {} }, sales },
    way = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role=radio]')].find((b) => b.textContent?.includes(name))!,
    hold = async (words: string) => {
      const on = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(words))!;
      on.setPointerCapture = () => undefined;
      const before = send.mock.calls.length;
      await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
      await vi.waitFor(() => expect(send.mock.calls.length).toBe(before + 1), { timeout: 4000 });
      await act(async () => undefined);
    },
    draw = (at_: string) =>
      act(async () => root.render(<Counter key={at_} plug={partial<Plug>({})} at={at_} engine={engine} to={vi.fn()} door={vi.fn()} />));
  document.body.append(host);
  await draw('pay/' + code);
  await act(async () => way('4821').click());
  await hold('Hold to pay');
  expect(host.textContent).toContain('No response yet. Don’t pay another way.');
  expect(way('Your wallet').disabled).toBe(true);
  send.mockResolvedValueOnce('declined');
  await hold('Hold to pay');
  expect(host.textContent).toContain('The card was declined.');
  expect(way('Your wallet').disabled).toBe(false);
  await draw('sale/' + code);
  await hold('Hold to refund');
  expect(host.textContent).toContain('No response yet. Hold again to check');
  send.mockResolvedValueOnce('taken');
  await hold('Hold to refund');
  expect(host.textContent).toContain('Checking the refund…');
  act(() => root.unmount());
  host.remove();
});
// Catches: a friend who reads "Don't pay again" for five minutes while nobody has paid anything, also after a reload.
it('waits for the owner of a shared card by their name, and says a no', async () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    heardOwner = vi
      .fn<NonNullable<NonNullable<TillPart['sales']['cards']>['heardOwner']>>()
      .mockRejectedValueOnce(new Error('unread'))
      // The page shows a payment from when it is reserved, and that is before its holder has signed and its owner is asked.
      .mockResolvedValueOnce({ is: 'none' })
      .mockResolvedValueOnce({ is: 'waits', by: 'ada' })
      .mockResolvedValue({ is: 'declined', by: 'ada' }),
    sent = partial<Payment>({ id: 'p1', amount, state: 'sending', final: false, payBefore: '2027-01-02T10:05:00Z' }),
    sales = partial<TillPart['sales']>({
      morning: live(partial<Morning>({ buys: [partial<Morning['buys'][number]>({ code, payments: [sent] })] })),
      page: () => live(page),
      urlOf: ({ code: c }) => c,
      cards: { offer: async () => null, send: vi.fn(), heardOwner },
    });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await act(async () => root.render(<Buyer code={code} plug={partial<Plug>({})} sales={sales} />));
  expect(heardOwner).toHaveBeenCalledWith(code, 'p1');
  expect(host.textContent).toContain('Checking payment…');
  await act(async () => void (await vi.advanceTimersByTimeAsync(2500)));
  expect(host.textContent).toContain('Checking payment…');
  await act(async () => void (await vi.advanceTimersByTimeAsync(2500)));
  expect(host.textContent).toContain('Waiting for @ada');
  expect(host.textContent).not.toContain('Don’t pay again');
  await act(async () => void (await vi.advanceTimersByTimeAsync(2500)));
  expect(host.textContent).toContain('@ada didn’t say yes. Nothing was paid.');
  act(() => root.unmount());
  vi.useRealTimers();
});
// Catches: a shared card whose owner froze, and its holder reads "Don't pay again" until the code runs out. And a no that is said before it is one.
it('says that a card was refused once the service has said so, and never before', async () => {
  const sent = partial<Payment>({ id: 'p1', amount, state: 'sending', final: false, payBefore: '2027-01-02T10:05:00Z' }),
    shown = async (payment: Payment, dueAt: string): Promise<string> => {
      const host = document.createElement('div'),
        root = createRoot(host),
        sales = partial<TillPart['sales']>({
          morning: live(partial<Morning>({ buys: [partial<Morning['buys'][number]>({ code, payments: [payment] })] })),
          page: () => live({ ...page, dueAt }),
          urlOf: ({ code: c }) => c,
        });
      await act(async () => root.render(<Buyer code={code} plug={partial<Plug>({})} sales={sales} />));
      const text = host.textContent ?? '';
      act(() => root.unmount());
      return text;
    },
    later = '2027-01-02T10:10:00Z';
  expect(await shown(sent, later)).toContain('Don’t pay again');
  const refused = await shown({ ...sent, refused: true }, later);
  expect(refused).toContain('This card can’t be used right now. Nothing was paid.');
  expect(refused).toContain('You can pay another way from');
  expect(refused).not.toContain('Don’t pay again');
  // The code runs out with the payment, so no time is promised.
  const last = await shown({ ...sent, refused: true }, sent.payBefore);
  expect(last).toContain('ask the shop for a new code');
  expect(last).not.toContain('You can pay another way from');
});
it('adds up only what is there for good today, less what goes back, and never calls a part of the day all of it', () => {
  const now = Date.now(),
    one = (more: Partial<Came>): Came =>
      partial<Came>({
        kind: 'sale',
        amount: '4.5',
        back: '0',
        backComing: '0',
        left: '4.5',
        final: true,
        at: new Date(now).toISOString(),
        ...more,
      }),
    old = new Date(now - 2 * 86_400_000).toISOString(),
    came = [
      one({}),
      one({ amount: '12.35', back: '10', backComing: '2.35', left: '0' }),
      one({ amount: '99', final: false }),
      one({ amount: '7', at: old }),
      one({ amount: '8', kind: 'member' }),
      one({ amount: '4.5', stray: true }),
    ],
    day = dayOf({ came, more: 0, since: old }, now);
  expect(day).toMatchObject({ took: '16.85', returned: '12.35', kept: '4.5', unsure: 1, partly: false });
  expect(day.sales).toHaveLength(3);
  // Money nobody said yes to is no sale: it stands apart, in none of the figures.
  expect(day.strays).toHaveLength(1);
  expect(dayOf({ came, more: 2, since: old }, now).partly).toBe(true);
  expect(dayOf({ came, more: 0, since: new Date(now).toISOString() }, now).partly).toBe(true);
});
it('keeps what somebody is about to pay on the page while the sale is read again, and sends nothing until it is answered', () => {
  const host = document.createElement('div'),
    root = createRoot(host),
    heard = new Set<() => void>();
  let now: Known<Page> = { is: 'known', value: page, at: 1 };
  const say = (next: Known<Page>): void =>
    act(() => {
      now = next;
      for (const one of heard) one();
    });
  const engine: TillPart = {
    owner: { read: () => 'alex', watch: () => () => {} },
    sales: {
      morning: live(partial<Morning>({ buys: [] })),
      page: () => reading,
      sale: () => live({ offer, came: [] }),
      doing: live(null),
      wallet: { read: () => null, watch: () => () => {} },
      receipt: vi.fn(),
      urlOf: ({ code: c }) => c,
      make: vi.fn(),
      giveBack: vi.fn(),
      sendBack: vi.fn(),
      cancelBack: vi.fn(),
      byHand: vi.fn(),
      change: vi.fn(),
      buy: vi.fn(),
    },
  };
  const reading: Live<Page> = { read: () => now, watch: (hear) => (heard.add(hear), () => void heard.delete(hear)) };
  act(() => root.render(<Counter plug={partial<Plug>({})} at={'pay/' + code} engine={engine} to={vi.fn()} door={vi.fn()} />));
  const button = (): HTMLButtonElement => [...host.querySelectorAll('button')].at(-1)!;
  expect(button().textContent).toContain('Hold to pay $4.50');
  say({ is: 'old', value: page, at: 1 });
  expect(host.textContent).toContain('Flat white');
  expect(host.textContent).toContain('Can’t check this sale right now. Last checked at');
  expect(button().disabled || button().getAttribute('aria-disabled') === 'true').toBe(true);
  say({ is: 'known', value: page, at: 2 });
  expect(button().textContent).toContain('Hold to pay $4.50');
  expect(host.textContent).not.toContain('Can’t check');
  // Whatever else it said when it was last read isn't said as if it were so now.
  say({ is: 'old', value: { ...page, shut: 'busy' }, at: 2 });
  expect(host.textContent).not.toContain('Somebody is paying');
  expect(host.textContent).toContain('Can’t check this sale right now');
  act(() => root.unmount());
});
// Catches: a whole link that was scanned in Pay and loses the seller's address on its way to the page that takes the money.
it('hands a link that is no sale at a till on as it was scanned', () => {
  const end = '#to=0x' + 'a1'.repeat(20),
    { host, open, close } = draw();
  rememberLink(code, end);
  open('pay', { page: { ...page, kind: 'once' } });
  expect(host.querySelector('a')?.getAttribute('href')).toBe('https://shop.test/pay/' + code + end);
  rememberLink(code, '');
  close();
});
it('never tells a seller that a sale waits or has expired once it can’t be read any more, and offers no second payment for it', () => {
  const show = (one: Partial<Offer>, is: 'known' | 'old'): string => {
    const host = document.createElement('div'),
      root = createRoot(host);
    const engine = partial<TillPart>({
      owner: { read: () => 'alex', watch: () => () => {} },
      sales: partial<TillPart['sales']>({
        morning: live(partial<Morning>({ buys: [] })),
        sale: () => still({ is, value: { offer: { ...offer, ...one }, came: [] }, at: 1 }),
        doing: live(null),
        wallet: { read: () => null, watch: () => () => {} },
        receipt: vi.fn(),
        urlOf: ({ code: c }) => c,
      }),
    });
    act(() => root.render(<Counter plug={partial<Plug>({})} at={'sale/' + code} engine={engine} to={vi.fn()} door={vi.fn()} />));
    const said = host.textContent;
    act(() => root.unmount());
    return said;
  };
  const past = { dueAt: new Date(Date.now() - 1000).toISOString() };
  expect(show({}, 'known')).toContain('Waiting for payment');
  expect(show(past, 'known')).toContain('Expired');
  for (const one of [{}, past]) {
    const said = show(one, 'old');
    expect(said).toContain('It may have been paid since');
    for (const word of ['Waiting for payment', 'Expired', 'Take another payment']) expect(said).not.toContain(word);
  }
});

// Catches: a shopkeeper whose MetaMask asks behind this window, with no way back from it here, and who isn't told that the question still stands there.
it.each(['sale/' + code, ''])(
  'says at "%s" that their wallet asks, takes it back, and says that the question still stands there',
  async (at) => {
    const host = document.createElement('div'),
      root = createRoot(host),
      leaveAsked = vi.fn(),
      engine: TillPart = {
        owner: { read: () => 'alex', watch: () => () => {} },
        sales: partial<TillPart['sales']>({
          morning: live(partial<Morning>({ buys: [], came: [] })),
          sale: () => live({ offer, came: [] }),
          doing: live(null),
          wallet: { read: () => null, watch: () => () => {} },
          urlOf: ({ code: c }) => c,
        }),
      };
    const draw = (asking: PayAsking | null) => {
      const plug = partial<Plug>({ pay: partial<Pay>({ here: live(true), asking: live(asking), leaveAsked }) });
      act(() => root.render(<Counter plug={plug} at={at} engine={engine} to={vi.fn()} door={vi.fn()} />));
      return [...host.querySelectorAll('button')].filter((one) => one.textContent === 'Cancel');
    };
    expect(draw(null)).toEqual([]);
    const [cancel, ...more] = draw({ name: 'MetaMask', older: false });
    expect(more).toEqual([]);
    expect(host.textContent).toContain('Waiting for MetaMask. Confirm there.');
    await act(async () => cancel!.click());
    expect(leaveAsked).toHaveBeenCalledOnce();
    expect(draw({ name: 'MetaMask', older: false, left: true })).toEqual([]);
    expect(host.textContent).toContain('MetaMask still shows a question you went back from. A yes to it now does nothing.');
    // A refund that their own wallet sends ends only there, so no Cancel stands beside it.
    expect(draw({ name: 'MetaMask', older: false, stays: true })).toEqual([]);
    expect(host.textContent).toContain('Waiting for MetaMask. Confirm there.');
    act(() => root.unmount());
  },
);
