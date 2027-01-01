// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Plug } from '../../../plug.ts';
import type { Shop, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { YourShop } from './laptop.tsx';
import { asCode } from './shop.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const id = '7b3f2222-30b9-4155-8813-ba61ff346495',
  now = String(Date.now()),
  open: ShopSale = {
    id,
    minor: '45000',
    what: 'Two coffees',
    code: '000201010212' + 'x'.repeat(60),
    madeMs: now,
    arrivedMs: null,
    receipt: null,
  },
  paid: ShopSale = { ...open, arrivedMs: now, receipt: '11111111-1111-4111-8111-111111111111' };
afterEach(() => document.body.replaceChildren());

async function draw(at: string, part: Partial<ShopPart>) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn(),
    engine = partial<ShopPart>({ owner: { read: () => 'alex', watch: () => () => {} }, ...part });
  await act(async () => root.render(<YourShop plug={partial<Plug>({})} at={at} engine={engine} to={to} door={() => {}} />));
  const write = (text: string, nth = 0) =>
    act(async () => {
      const field = host.querySelectorAll('input')[nth]!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const send = () => act(async () => host.querySelector('form')!.requestSubmit());
  return { host, to, write, send, close: () => act(async () => root.unmount()) };
}
const shop: Shop = { name: 'Kopi Satu', city: 'Ubud', number: 'ID9000000000001' };
const till = (sales: ShopSale[], checked = true, is: Shop | null = shop): Pick<ShopPart, 'sell' | 'day'> => ({
  sell: vi.fn(async () => {}),
  day: async () => ({ checked, shop: is, sales }),
});

// Catches: a sale without a name that the customer could check, and a name that no shop code can carry.
it('opens a shop by its name and town, and then stands at its till', async () => {
  let now: Shop | null = null;
  const open = vi.fn<ShopPart['open']>(async (asked) => {
      now = { ...shop, ...asked };
    }),
    { host, write, send, close } = await draw('', { ...till([]), open, day: async () => ({ checked: true, shop: now, sales: [] }) });
  expect(host.textContent).toContain('Open your shop');
  expect(host.textContent).not.toContain('Amount');
  expect(host.textContent).not.toMatch(/\$|USD|dollar|crypto/i);
  await write('Warung 東京');
  await write('Ubud', 1);
  expect(host.textContent).toContain('plain letters');
  await write('Café Ibu’s');
  expect(host.textContent).toContain("Customers read “Cafe Ibu's, Ubud”");
  await send();
  expect(open).toHaveBeenCalledWith({ name: "Cafe Ibu's", city: 'Ubud' });
  expect(host.textContent).toContain("Cafe Ibu's");
  expect(host.textContent).toContain('Amount');
  await close();
  expect([asCode('  Kopi   Satu '), asCode('東')]).toEqual(['Kopi Satu', null]);
});
// Catches: 45.000 read as forty-five, and a second sale for a press that got no answer.
it('takes whole rupiah as they are written there, and a second press stays one sale', async () => {
  const sell = vi.fn<ShopPart['sell']>().mockRejectedValueOnce(new Error('No code yet.')).mockResolvedValue(undefined);
  const { host, to, write, send, close } = await draw('', { ...till([]), sell });
  for (const wrong of ['45000,50', '45.00', '0', '-1']) {
    await write(wrong);
    expect(host.textContent, wrong).toContain('Use whole rupiah');
  }
  await write('45.000');
  expect(host.textContent).toContain('Show code for Rp 45,000');
  await send();
  expect(host.textContent).toContain('No code yet.');
  expect(to).not.toHaveBeenCalled();
  await send();
  const [first, second] = sell.mock.calls.map(([sale]) => sale);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ minor: '45000' });
  expect(to).toHaveBeenCalledWith(first!.id);
  await close();
});
// Catches: a screen that a cashier takes for real money, and a shop that reads of any money but rupiah.
it('shows the code, then the rupiah that came, and never a dollar or a coin', async () => {
  for (const [sale, words] of [
    [open, ['Waiting for payment', 'Rp 45,000', 'not paid yet']],
    [paid, ['Rp 45,000 received', '1 sale', 'Take another payment']],
  ] as const) {
    const { host, close } = await draw(id, till([sale]));
    for (const each of [...words, 'SIMULATED MONEY NOT A REAL PAYMENT', 'Two coffees']) expect(host.textContent).toContain(each);
    expect(host.textContent).not.toMatch(/\$|USD|dollar|crypto/i);
    expect(!!host.querySelector('svg[aria-label="Scan in Pay"]')).toBe(sale === open);
    await close();
  }
});
it('says that a sale may have been paid when nobody can tell, and takes no rupiah where nobody pays it', async () => {
  const unsure = await draw(id, till([open], false));
  expect(unsure.host.textContent).toContain('don’t take it a second time');
  expect(unsure.host.textContent).not.toContain('Waiting for payment');
  await unsure.close();
  const none = await draw('', { ...till([]), day: async () => null });
  expect(none.host.querySelector('form')).toBeNull();
  await none.close();
});
