// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Plug } from '../../../plug.ts';
import type { Came, Morning, Offer, Page, Payment, Purchase, Sale } from '../../../plug/rooms/get-paid.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { Counter, price } from './counter.tsx';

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
  leader: { wallet: '0x42', handle: 'corner', record: null, since: at },
  network: { coin: 'USDC', name: 'Local network', chainId: 31337, token: '0x21' },
  shut: null,
});
const paid = { id, amount, final: true, back: '0', backComing: '0' };

function draw() {
  const host = document.createElement('div'),
    root = createRoot(host),
    to = vi.fn(),
    buy = vi.fn(),
    giveBack = vi.fn();
  function open(path: string, args: { sale?: Sale; page?: Page; buys?: Purchase[] } = {}) {
    const engine: TillPart = {
      owner: { read: () => 'alex', watch: () => () => {} },
      sales: {
        morning: live(partial<Morning>({ buys: args.buys ?? [] })),
        page: () => live(args.page ?? page),
        sale: () => live(args.sale ?? { offer, came: [] }),
        doing: live(null),
        urlOf: (c) => 'https://shop.test/pay/' + c,
        make: vi.fn(),
        buy,
        giveBack,
      },
    };
    act(() => root.render(<Counter plug={partial<Plug>({})} at={path + '/' + code} engine={engine} to={to} door={vi.fn()} />));
    return host.textContent;
  }
  return { host, open, buy, giveBack, close: () => act(() => root.unmount()) };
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
  ['1,000.00', null],
])('takes %s only down to whole cents', (typed, result) => {
  expect(price(typed!)).toBe(result);
});
it('offers a code only for a waiting sale, never after expiry or during confirmation', () => {
  const { host, open, close } = draw();
  expect(open('sale')).toContain('Waiting for payment');
  expect(host.querySelector('svg')).not.toBeNull();
  expect(open('sale', { sale: { offer: { ...offer, dueAt: at }, came: [] } })).toContain('Expired');
  expect(host.querySelector('svg')).toBeNull();
  expect(open('sale', { sale: { offer: { ...offer, paid: true }, came: [partial<Came>({ ...paid, at, final: false })] } })).toContain(
    'Confirming',
  );
  expect(host.textContent).not.toContain(id);
  expect(host.querySelector('svg')).toBeNull();
  close();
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
    other = partial<Came>({ ...paid, id: id.replace('7b', '8c'), at, left: amount, stray: true });
  const shop = open('sale', { sale: { offer: { ...offer, paid: true }, came: [other, sold] } });
  expect(host.querySelectorAll('.till-return')).toHaveLength(2);
  expect(shop).toContain('It didn’t pay for this sale. Give it back.');
  expect(shop?.indexOf(id)).toBeLessThan(shop?.indexOf(other.id) ?? 0);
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
      expect(view).toContain(id);
      expect(view).toContain(back === '0' ? 'Paid' : 'Refunded');
    }
    if (back === amount) expect(person).toContain('$4.50 back in your wallet at');
    else expect(shop?.indexOf('Take another payment')).toBeLessThan(shop?.indexOf('Hold to refund') ?? 0);
    expect(shop?.includes('Hold to refund')).toBe(back === '0');
  }
  expect(open('pay', { page: shut })).not.toContain(id);
  expect(open('pay', { page: shut })).not.toContain('Hold to pay');
  expect(giveBack).not.toHaveBeenCalled();
  close();
});
