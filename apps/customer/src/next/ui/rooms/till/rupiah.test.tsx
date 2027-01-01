// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Plug } from '../../../plug.ts';
import type { RupiahSale, RupiahTill, TillPart } from '../../../plug/rooms/till.ts';
import { Till } from './laptop.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const id = '7b3f2222-30b9-4155-8813-ba61ff346495',
  now = String(Date.now()),
  open: RupiahSale = {
    id,
    minor: '45000',
    what: 'Two coffees',
    code: '000201010212' + 'x'.repeat(60),
    madeMs: now,
    arrivedMs: null,
    receipt: null,
  },
  paid: RupiahSale = { ...open, arrivedMs: now, receipt: '11111111-1111-4111-8111-111111111111' };
afterEach(() => document.body.replaceChildren());

async function draw(at: string, rupiah: RupiahTill) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn(),
    engine = partial<TillPart>({ owner: { read: () => 'alex', watch: () => () => {} }, rupiah });
  await act(async () => root.render(<Till plug={partial<Plug>({})} at={at} engine={engine} to={to} door={() => {}} />));
  const write = (text: string) =>
    act(async () => {
      const field = host.querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const send = () => act(async () => host.querySelector('form')!.requestSubmit());
  return { host, to, write, send, close: () => act(async () => root.unmount()) };
}
const till = (sales: RupiahSale[], checked = true): RupiahTill => ({ sell: vi.fn(async () => {}), day: async () => ({ checked, sales }) });

// Catches: 45.000 read as forty-five, and a second sale for a press that got no answer.
it('takes whole rupiah as they are written there, and a second press stays one sale', async () => {
  const sell = vi.fn<RupiahTill['sell']>().mockRejectedValueOnce(new Error('No code yet.')).mockResolvedValue(undefined);
  const { host, to, write, send, close } = await draw('rp', { ...till([]), sell });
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
  expect(to).toHaveBeenCalledWith('rp/' + first!.id);
  await close();
});
// Catches: a screen that a cashier takes for real money, and a shop that reads of any money but rupiah.
it('shows the code, then the rupiah that came, and never a dollar or a coin', async () => {
  for (const [sale, words] of [
    [open, ['Waiting for payment', 'Rp 45,000', 'not paid yet']],
    [paid, ['Rp 45,000 received', '1 sale', 'Take another payment']],
  ] as const) {
    const { host, close } = await draw('rp/' + id, till([sale]));
    for (const each of [...words, 'SIMULATED MONEY NOT A REAL PAYMENT', 'Two coffees']) expect(host.textContent).toContain(each);
    expect(host.textContent).not.toMatch(/\$|USD|dollar|crypto/i);
    expect(!!host.querySelector('svg[aria-label="Scan in Pay"]')).toBe(sale === open);
    await close();
  }
});
it('says that a sale may have been paid when nobody can tell, and takes no rupiah where nobody pays it', async () => {
  const unsure = await draw('rp/' + id, till([open], false));
  expect(unsure.host.textContent).toContain('don’t take it a second time');
  expect(unsure.host.textContent).not.toContain('Waiting for payment');
  await unsure.close();
  const none = await draw('rp', { ...till([]), day: async () => null });
  expect(none.host.querySelector('form')).toBeNull();
  await none.close();
});
