// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { bookFile, monthOf, named } from '../../../live/rooms/shop/file.ts';
import { HOLD } from '../../../base/use-hold.ts';
import { still } from '../../../base/known.ts';
import type { Plug } from '../../../plug.ts';
import type { Book, Cashier, Gap, Guests, RefundAsk, Shop, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { YourShop } from './laptop.tsx';
import { asCode } from './shop.tsx';
import { leftOf } from './back.tsx';
import { shareOf } from './split.tsx';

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
    by: null,
    split: null,
    closed: false,
    refunded: '0',
    refunds: [],
  },
  paid: ShopSale = { ...open, arrivedMs: now, receipt: '11111111-1111-4111-8111-111111111111' };
const gone: ShopSale['refunds'][number] = {
    id: '6b3f2222-30b9-4155-8813-ba61ff346495',
    sale: id,
    minor: '15000',
    state: 'done',
    atMs: now,
  },
  reversedInPart: ShopSale = {
    ...paid,
    unpaid: 'reversed',
    reversed: { minor: '30000', atMs: now },
    refunded: '15000',
    refunds: [gone],
  };
afterEach(() => document.body.replaceChildren());

async function draw(at: string, part: Partial<ShopPart>, plug = partial<Plug>({})) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn(),
    nothing = { is: 'known', value: [], at: 0 } as const,
    engine = partial<ShopPart>({
      owner: { read: () => 'alex', watch: () => () => {} },
      kept: { read: () => nothing, watch: () => () => {} },
      ...part,
    });
  await act(async () => root.render(<YourShop plug={plug} at={at} engine={engine} to={to} door={() => {}} />));
  const write = (text: string, nth = 0) =>
    act(async () => {
      const field = host.querySelectorAll('input')[nth]!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const send = () => act(async () => host.querySelector('form')!.requestSubmit());
  const press = (words: string) => act(async () => [...host.querySelectorAll('button')].find((one) => one.textContent === words)!.click());
  return { host, to, write, send, press, close: () => act(async () => root.unmount()) };
}
/** Holds the one button that is held, with Enter, until it is full. */
const hold = async (host: HTMLElement) => {
  const button = host.querySelector('.hold')!;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const press = (type: string) => act(async () => button.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', bubbles: true })));
  try {
    await press('keydown');
    await act(async () => void (await vi.advanceTimersByTimeAsync(HOLD + 50)));
    await press('keyup');
  } finally {
    vi.useRealTimers();
  }
};
const shop: Shop = { name: 'Kopi Satu', city: 'Ubud', number: 'ID9000000000001' };
const till = (sales: ShopSale[], checked = true, is: Shop | null = shop): Pick<ShopPart, 'sell' | 'day'> => ({
  sell: vi.fn(async () => {}),
  day: async () => ({ checked, shop: is, me: null, staff: [], sales }),
});

// Catches: a sale without a name that the customer could check, and a name that no shop code can carry.
it('opens a shop by its name and town, and then stands at its till', async () => {
  let now: Shop | null = null;
  const open = vi.fn<ShopPart['open']>(async (asked) => {
      now = { ...shop, ...asked };
    }),
    { host, write, send, close } = await draw('', {
      ...till([]),
      open,
      day: async () => ({ checked: true, shop: now, me: null, staff: [], sales: [] }),
    });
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
// Catches: somebody who works at a till for dollars, and is told in their own shop that their shift has ended.
it('opens their own shop to whoever works at somebody else’s till for dollars', async () => {
  const kept = <T,>(_: string, first: T) => ({
      ...still({ is: 'known' as const, value: 'works' as T, at: first === '' ? 1 : 0 }),
      set: vi.fn(),
    }),
    at = async (is: Shop | null) => draw('', till([], true, is), partial<Plug>({ kept }));
  for (const [is, words] of [
    [shop, 'Amount'],
    [null, 'Open your shop'],
  ] as const) {
    const { host, close } = await at(is);
    expect(host.textContent).toContain(words);
    expect(host.textContent).not.toContain('Your shift has ended');
    await close();
  }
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
    // Somebody has said yes, which is no payment yet.
    [{ ...open, paying: true }, ['Waiting for payment', 'Somebody is paying this right now.', 'not paid yet']],
    // The payment never got here, or was taken back later: whoever stands at the counter hears it before the customer leaves.
    [
      { ...open, unpaid: 'missed' },
      ['Waiting for payment', 'The last payment didn’t arrive. This code can be paid again.', 'not paid yet'],
    ],
    [{ ...paid, unpaid: 'reversed' }, ['Rp 45,000 reversed', 'This payment was reversed after it arrived.']],
    [reversedInPart, ['Rp 30,000 reversed', 'Total: Rp 45,000 ·', 'Rp 15,000 given back']],
    [paid, ['Rp 45,000 received', '1 sale', 'Take another payment']],
  ] as const) {
    const { host, close } = await draw(id, till([sale]));
    for (const each of [...words, 'Simulated money. Not a real payment.', 'Two coffees']) expect(host.textContent).toContain(each);
    // A customer with another app reads at once that it isn't theirs.
    expect(host.textContent!.includes('Pay with the INTAFACED app')).toBe(!sale.arrivedMs);
    expect(host.textContent).not.toMatch(/\$|USD|dollar|crypto/i);
    expect(!!host.querySelector('svg[aria-label="Scan in Pay"]')).toBe(!sale.arrivedMs);
    expect(host.textContent!.includes('received')).toBe(!!sale.arrivedMs && sale.unpaid !== 'reversed');
    await close();
  }
});
// Catches: a guest who pays first and hears only then that nothing can come back, and a button that is always refused.
it('says with the code that refunds are in cash, and offers no other one afterwards', async () => {
  for (const sale of [
    { ...open, cashBack: true },
    { ...paid, cashBack: true },
  ]) {
    const { host, close } = await draw(id, till([sale]));
    expect(host.textContent).toContain('Refunds for this sale: cash only.');
    expect(host.textContent).not.toContain('Give money back');
    await close();
  }
});
it('says that a sale may have been paid when nobody can tell, and takes no rupiah where nobody pays it', async () => {
  const unsure = await draw(id, till([open], false));
  expect(unsure.host.textContent).toContain('don’t charge again');
  expect(unsure.host.textContent).not.toContain('Waiting for payment');
  await unsure.close();
  const none = await draw('', { ...till([]), day: async () => null });
  expect(none.host.querySelector('form')).toBeNull();
  await none.close();
});
// Catches: a second cashier for a press that got no answer, and a link that isn't the one the service knows.
it('adds a cashier once, and hands over their link', async () => {
  let staff: Cashier[] = [];
  const hire = vi
      .fn<ShopPart['hire']>()
      .mockRejectedValueOnce(new Error('Not added yet.'))
      .mockImplementation(async ({ id, name }) => void (staff = [{ id, name }])),
    dismiss = vi.fn<ShopPart['dismiss']>(async () => void (staff = [])),
    day = async () => ({ checked: true, shop, me: null, staff, sales: [] }),
    { host, write, send, press, close } = await draw('cashiers', { ...till([]), hire, dismiss, day });
  await write('Made');
  await write('12-34', 1);
  expect(host.querySelector('form button')).toHaveProperty('disabled', true);
  await write('482913', 1);
  await send();
  expect(host.textContent).toContain('Not added yet.');
  await send();
  const [first, second] = hire.mock.calls.map(([one]) => one);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ name: 'Made', pin: '482913' });
  expect(host.textContent).toContain('on their own phone');
  expect(host.innerHTML).not.toContain('482913');
  await press('Remove Made');
  expect(dismiss).toHaveBeenCalledWith(first!.id);
  await close();
});
// Catches: the owner's settings on a cashier's phone, and somebody whose shift ran out being asked to open a shop.
it('gives a cashier the till after the PIN, and nothing of the owner', async () => {
  let me: string | null = null;
  const enter = vi.fn<ShopPart['enter']>(async () => void (me = 'Made')),
    day = async () => ({ checked: true, shop: me ? shop : null, me, staff: [], sales: me ? [{ ...paid, by: 'Made' }] : [] }),
    work = await draw('work-' + id, { ...till([]), enter, day });
  expect(work.host.textContent).not.toContain('Open your shop');
  await work.write('482913');
  await work.send();
  expect(enter).toHaveBeenCalledWith(id, '482913');
  expect(work.to).toHaveBeenCalledWith('');
  await work.close();
  for (const at of ['', 'name', 'cashiers']) {
    me = 'Made';
    const leave = vi.fn<ShopPart['leave']>(async () => void (me = null)),
      again = await draw(at, { ...till([]), day, leave });
    expect(again.host.textContent).toContain('Made · End my shift');
    expect(again.host.textContent).toContain('Today, by you');
    expect(again.host.textContent).not.toMatch(/Change|Cashiers|National shop number/);
    await again.press('End my shift');
    expect(again.host.textContent).toContain('Your shift has ended');
    expect(again.host.textContent).not.toContain('Open your shop');
    await again.close();
  }
});
// Catches: a cashier whose page loaded again, and who has to type the PIN in the middle of a shift or is offered a shop of their own.
it('leads a cashier on shift straight back to the till with their own link, and to no other one', async () => {
  const day = async () => ({ checked: true, shop, me: 'Made', link: id, staff: [], sales: [] }),
    back = await draw('work-' + id, { ...till([]), day });
  expect(back.host.textContent).toContain('Made · End my shift');
  expect(back.host.textContent).toContain('Amount');
  expect(back.host.textContent).not.toMatch(/PIN|Open your shop/);
  await back.close();
  const other = await draw('work-9b3f2222-30b9-4155-8813-ba61ff346495', { ...till([]), day });
  expect(other.host.textContent).toContain('PIN');
  await other.close();
});
// Catches: parts that add up to another sum than the bill, a part that is asked for twice, and a cancelled one that still counts as taken.
it('splits a bill into parts that add up to it, to the rupiah', async () => {
  const split = { id, minor: '100000' },
    at = `split-${id}-100000`,
    part = (n: number, minor: string, more: Partial<ShopSale>): ShopSale => ({
      ...open,
      id: `${n}b3f2222-30b9-4155-8813-ba61ff346495`,
      minor,
      split,
      ...more,
    }),
    sell = vi.fn<ShopPart['sell']>().mockRejectedValueOnce(new Error('No code yet.')).mockResolvedValue(undefined);
  const form = await draw('', till([]));
  await form.write('100.000');
  await form.press('Split this bill');
  expect(form.to).toHaveBeenCalledWith(expect.stringMatching(/^split-[0-9a-f-]{36}-100000$/));
  await form.close();
  const some = [part(1, '33333', { arrivedMs: now }), part(2, '33333', {}), part(3, '50000', { closed: true })],
    { host, to, write, send, press, close } = await draw(at, { ...till(some), sell });
  expect(host.textContent).toContain('Rp 33,333 paid · Rp 66,667 open');
  await write('33.335');
  expect(host.textContent).toContain('Only Rp 33,334 of this bill has no code yet.');
  await press('The rest Rp 33,334');
  await send();
  await send();
  const [first, second] = sell.mock.calls.map(([sale]) => sale);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ minor: '33334', split });
  expect(to).toHaveBeenCalledWith(first!.id);
  await close();
  const all = await draw(at, till([...some.slice(0, 1), part(4, '66667', { arrivedMs: now })]));
  expect(all.host.textContent).toContain('Paid in full');
  expect(all.host.querySelector('form')).toBeNull();
  await all.close();
  expect([shareOf('100000', 3), shareOf('2', 3)]).toEqual(['33333', '0']);
  // What went back of a part isn't hidden behind "paid".
  const back = part(4, '66667', { arrivedMs: now, refunded: '66667' }),
    after = [part(1, '33333', { arrivedMs: now }), back];
  for (const [where, says] of [
    [at, 'Paid in full · Rp 66,667 given back'],
    [back.id, 'The whole bill was paid: Rp 100,000. Rp 66,667 of it went back.'],
  ] as const) {
    const page = await draw(where, till(after));
    expect(page.host.textContent).toContain(says);
    await page.close();
  }
});
// Catches: a cancelled code that the shop goes on showing.
it('calls a code off, and then shows no code', async () => {
  let sale = open;
  const cancel = vi.fn<ShopPart['cancel']>(async () => {
      sale = { ...open, closed: true };
      return { paid: false };
    }),
    { host, press, close } = await draw(id, { ...till([]), cancel, day: async () => ({ ...(await till([sale]).day())! }) });
  await press('Cancel this code');
  expect(cancel).toHaveBeenCalledWith(id);
  expect(host.textContent).toContain('Cancelled');
  expect(host.querySelector('svg[aria-label="Scan in Pay"]')).toBeNull();
  await close();
});
// Catches: more going back than came, a part that goes back twice after a lost answer, and a cashier who gives the shop's money away.
it('gives a sale back in parts, never more than is left, and only for the owner', () => {
  const half = { id: '9b3f2222-30b9-4155-8813-ba61ff346495', sale: id, minor: '15000', atMs: now };
  expect(leftOf({ minor: '45000', refunds: [] })).toBe('45000');
  expect(leftOf({ minor: '45000', refunds: [{ ...half, state: 'checking' }] })).toBe('30000');
  expect(leftOf({ minor: '45000', refunds: [{ ...half, state: 'refused' }] })).toBe('45000');
});
it('shows what went back, and offers the rest to the owner alone', async () => {
  const sold: ShopSale = {
    ...paid,
    refunded: '15000',
    refunds: [{ id: '9b3f2222-30b9-4155-8813-ba61ff346495', sale: id, minor: '15000', state: 'done', atMs: now }],
  };
  const giveBack = vi
      .fn<ShopPart['giveBack']>()
      .mockRejectedValueOnce(new Error('No response yet. Press again: it goes back only once.'))
      .mockResolvedValue('done'),
    { host, write, press, close } = await draw(id, { ...till([sold]), giveBack });
  expect(host.textContent).toContain('Rp 15,000 given back');
  expect(host.textContent).toContain('1 sale · Rp 15,000 given back');
  expect(host.querySelector('.till-today .sum, .till-today')!.textContent).toContain('Rp 30,000');
  await press('Give money back');
  expect(host.textContent).toContain('Hold to give back Rp 30,000');
  await write('30.001');
  expect(host.textContent).toContain('Only Rp 30,000 of this sale can still go back.');
  await write('10.000');
  await hold(host);
  expect(host.textContent).toContain('No response yet.');
  await hold(host);
  const [first, second] = giveBack.mock.calls.map(([one]) => one);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ sale: id, minor: '10000' });
  await close();
  const cashier = await draw(id, { ...till([]), day: async () => ({ checked: true, shop, me: 'Made', staff: [], sales: [sold] }) });
  expect(cashier.host.textContent).toContain('received');
  expect(cashier.host.textContent).not.toContain('Give money back');
  await cashier.close();
});
// Catches: "given back" while the guest has nothing yet, and an owner who gives the same money back in cash because nobody says that it is on its way.
it('says "given back" only when the guest has it, and until then that it is on its way', async () => {
  const of = (onWayMs: number) => ({
      id: '9b3f2222-30b9-4155-8813-ba61ff346495',
      sale: id,
      minor: '30000',
      state: 'checking' as const,
      atMs: null,
      onWayMs: String(onWayMs),
    }),
    read = async (onWayMs: number): Promise<string> => {
      const { host, close } = await draw(id, till([{ ...paid, refunds: [of(onWayMs)] }])),
        text = host.textContent!;
      await close();
      return text;
    },
    fresh = await read(Date.now() - 5_000);
  expect(fresh).toContain('Rp 30,000 is on its way to the guest. Usually there within a minute.');
  expect(fresh).toContain('Rp 30,000 going back');
  expect(fresh).not.toContain('given back');
  expect(await read(Date.now() - 600_000)).toContain(
    'Rp 30,000 is on its way to the guest and takes longer than usual. It arrives by itself, so don’t give it back another way.',
  );
});
// Catches: a guest who waits at the till because only the owner can give back, a second ask after a lost answer, and a refund that goes out under two numbers.
it('lets a cashier ask the owner, and the owner gives back exactly that under the number of the ask', async () => {
  const ask = { id: '5c3f2222-30b9-4155-8813-ba61ff346495', sale: id, minor: '40500', by: 'Made', atMs: now, no: false },
    dayOf = (me: string | null, asks: RefundAsk[]) => ({ checked: true, shop, me, staff: [], sales: [paid], asks });
  let asks: RefundAsk[] = [];
  const askBack = vi
      .fn<ShopPart['askBack']>()
      .mockRejectedValueOnce(new Error('Not asked yet. Press again: it is asked only once.'))
      .mockImplementation(async (one) => void (asks = [{ ...ask, ...one }])),
    made = await draw(id, { ...till([]), askBack, day: async () => dayOf('Made', asks) });
  await made.press('Ask for a refund');
  await made.write('45.001');
  expect(made.host.textContent).toContain('Only Rp 45,000 of this sale can still go back.');
  await made.write('40.500');
  await made.press('Ask for Rp 40,500 back');
  expect(made.host.textContent).toContain('Not asked yet.');
  await made.press('Ask for Rp 40,500 back');
  const [first, second] = askBack.mock.calls.map(([one]) => one);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ sale: id, minor: '40500' });
  expect(made.host.textContent).toContain('Refund of Rp 40,500 asked for. Nothing has gone back yet.');
  expect(made.host.textContent).not.toContain('Ask for a refund');
  await made.close();

  asks = [ask];
  const giveBack = vi.fn<ShopPart['giveBack']>(async () => ((asks = []), 'done')),
    owner = await draw(id, { ...till([]), giveBack, day: async () => dayOf(null, asks) });
  expect(owner.host.textContent).toContain('Made asks to give Rp 40,500 back.');
  expect(owner.host.textContent).toContain('refund asked for');
  await hold(owner.host);
  expect(giveBack.mock.calls).toEqual([[{ id: ask.id, sale: id, minor: '40500' }]]);
  expect(owner.host.textContent).not.toContain('Made asks');
  await owner.close();

  asks = [ask];
  const sayNo = vi.fn<ShopPart['sayNo']>(async () => void (asks = [])),
    no = await draw(id, { ...till([]), sayNo, day: async () => dayOf(null, asks) });
  await no.press('Don’t give it back');
  expect(sayNo).toHaveBeenCalledWith(ask.id);
  await no.close();
  const told = await draw(id, { ...till([]), day: async () => dayOf('Made', [{ ...ask, no: true }]) });
  expect(told.host.textContent).toContain('Refund of Rp 40,500 declined.');
  expect(told.host.textContent).toContain('Ask for a refund');
  await told.close();
});
// Catches: an owner who gives the whole sale back beside a request for less, and a changed sum that goes out under a number of its own and so twice.
it('has one way to give back while a request is open, for the sum the owner means and under the number of the request', async () => {
  const ask = { id: '5c3f2222-30b9-4155-8813-ba61ff346495', sale: id, minor: '40500', by: 'Made', atMs: now, no: false },
    ways = (host: HTMLElement) =>
      [...host.querySelectorAll('button')].filter((one) => /^(Give money back|Hold to give back.*)$/.test(one.textContent)).length;
  for (const sold of [paid, { ...paid, code: '', cash: { given: '50000' } }]) {
    const giveBack = vi.fn<ShopPart['giveBack']>().mockRejectedValue(new Error('No response yet. Press again: it goes back only once.')),
      page = await draw(id, { giveBack, day: async () => ({ checked: true, shop, me: null, staff: [], sales: [sold], asks: [ask] }) });
    expect(ways(page.host)).toBe(1);
    expect(page.host.textContent).toContain('Hold to give back Rp 40,500');
    await page.write('45.001');
    expect(page.host.textContent).toContain('Only Rp 45,000 of this sale can still go back.');
    expect(page.host.querySelector('.hold')!.getAttribute('aria-disabled')).toBe('true');
    await page.write('30.000');
    await hold(page.host);
    expect(giveBack.mock.calls).toEqual([[{ id: ask.id, sale: id, minor: '30000' }]]);
    await page.close();
  }
  // The partner said no to that number for good. The next try needs another one, and still begins with the sum that was asked for.
  const giveBack = vi.fn<ShopPart['giveBack']>(async () => 'done'),
    refunds: ShopSale['refunds'] = [{ id: ask.id, sale: id, minor: '40500', state: 'refused', atMs: null }],
    again = await draw(id, {
      giveBack,
      day: async () => ({ checked: true, shop, me: null, staff: [], sales: [{ ...paid, refunds }], asks: [ask] }),
    });
  expect(ways(again.host)).toBe(1);
  await again.press('Give money back');
  await hold(again.host);
  expect(giveBack.mock.calls[0]![0]).toMatchObject({ sale: id, minor: '40500' });
  expect(giveBack.mock.calls[0]![0].id).not.toBe(ask.id);
  await again.close();
});
// Catches: a manager who gives back more than the owner allows, twice for one request, or what only the owner may, and one who is stuck above their limit.
it('lets a manager give back up to what the owner allows, and ask for the rest', async () => {
  const ask: RefundAsk = { id: '5c3f2222-30b9-4155-8813-ba61ff346495', sale: id, minor: '20000', by: 'Made', atMs: now, no: false },
    buttons = (host: HTMLElement) => [...host.querySelectorAll('button')].map((one) => one.textContent),
    giveBack = vi.fn<ShopPart['giveBack']>(async () => 'done'),
    drawn = (upTo: string | undefined, asks: RefundAsk[] = []) =>
      draw(id, {
        ...till([]),
        giveBack,
        day: async () => ({ checked: true, shop, me: 'Ayu', manages: true, staff: [], sales: [{ ...paid, by: 'Made', upTo }], asks }),
      });
  const asked = await drawn('30000', [ask]);
  expect(buttons(asked.host)).not.toContain('Ask for a refund');
  await asked.write('30.001');
  expect(asked.host.textContent).toContain('You can give back up to Rp 30,000 of this sale now. Ask the owner for more.');
  expect(asked.host.querySelector('.hold')!.getAttribute('aria-disabled')).toBe('true');
  await asked.write('20.000');
  await hold(asked.host);
  expect(giveBack.mock.calls).toEqual([[{ id: ask.id, sale: id, minor: '20000' }]]);
  await asked.close();
  for (const upTo of ['19999', undefined]) {
    const owners = await drawn(upTo, [ask]);
    expect(owners.host.querySelector('.hold')).toBeNull();
    expect(owners.host.textContent).toContain('Only the owner can give it back.');
    await owners.close();
  }

  const some = await drawn('30000');
  expect(buttons(some.host)).toEqual(expect.arrayContaining(['Give money back', 'Ask for a refund']));
  await some.press('Give money back');
  expect(some.host.textContent).toContain('Hold to give back Rp 30,000');
  await some.close();
  const all = await drawn('45000');
  expect(buttons(all.host)).not.toContain('Ask for a refund');
  await all.close();
  const none = await drawn(undefined);
  expect(buttons(none.host)).not.toContain('Give money back');
  await none.close();
});
it('lets the owner say how much managers give back, and nothing until both amounts stand', async () => {
  let limits: ShopDay['limits'] = null;
  const ayu = { id: '3a3f2222-30b9-4155-8813-ba61ff346495', name: 'Ayu', manages: true },
    set = vi.fn<ShopPart['limits']>(async (most) => void (limits = most && { ...most, used: '20000' })),
    drawn = (staff: Cashier[]) =>
      draw('cashiers', { ...till([]), limits: set, day: async () => ({ checked: true, shop, me: null, staff, sales: [], limits }) });
  const nobody = await drawn([{ ...ayu, manages: false }]);
  expect(nobody.host.textContent).not.toContain('Refunds by managers');
  await nobody.close();
  const page = await drawn([ayu]);
  expect(page.host.textContent).toContain('They give nothing back until you set both amounts.');
  await page.write('100.000', 0);
  await page.send();
  await page.write('50.000', 1);
  expect(page.host.textContent).toContain('One sale can’t be more than the amount for 24 hours.');
  await page.send();
  expect(set).not.toHaveBeenCalled();
  await page.write('500.000', 1);
  await page.send();
  expect(set).toHaveBeenLastCalledWith({ one: '100000', day: '500000' });
  expect(page.host.textContent).toContain('Rp 20,000 of Rp 500,000 given back in the last 24 hours.');
  await page.press('No refunds by managers');
  expect(set).toHaveBeenLastCalledWith(null);
  expect(page.host.textContent).toContain('They give nothing back until you set both amounts.');
  await page.close();
});
// Catches: a manager who can change the shop, one who can't close the day, and a cashier who reads what only a manager may.
it('gives a manager every sale, the cashiers and the book, and nothing that is the owner’s alone', async () => {
  const made = { id: '3a3f2222-30b9-4155-8813-ba61ff346495', name: 'Made' },
    ask: RefundAsk = { id: '5c3f2222-30b9-4155-8813-ba61ff346495', sale: id, minor: '40500', by: 'Made', atMs: now, no: false },
    sold = { ...paid, by: 'Made' },
    dayOf =
      (more: object = {}) =>
      async () => ({
        checked: true,
        shop,
        me: 'Ayu',
        manages: true,
        link: '4a3f2222-30b9-4155-8813-ba61ff346495',
        staff: [made],
        sales: [sold, { ...paid, id: '6b3f2222-30b9-4155-8813-ba61ff346495' }],
        ...more,
      }),
    buttons = (host: HTMLElement) => [...host.querySelectorAll('button')].map((one) => one.textContent);
  const front = await draw('', { ...till([]), day: dayOf() });
  expect(front.host.querySelector('.till header')!.textContent).toBe('Kopi SatuAyu · End my shift · Cashiers · Book');
  expect(front.host.querySelector('.till-today')!.textContent).toMatch(/^TodayRp 90,000.*received · Made.*received · Owner/);
  await front.close();
  const plain = await draw('book', { ...till([]), day: dayOf({ manages: undefined }) });
  expect(buttons(plain.host)).not.toContain('Book');
  expect(buttons(plain.host)).not.toContain('Close the day');
  await plain.close();
  for (const at of ['name', 'guests']) {
    const page = await draw(at, { ...till([]), day: dayOf() });
    expect(buttons(page.host), at).toContain('Show code');
    await page.close();
  }

  const sayNo = vi.fn<ShopPart['sayNo']>(async () => {}),
    others = await draw(id, { ...till([]), sayNo, day: dayOf({ asks: [ask] }) });
  expect(others.host.textContent).toContain('Made asks to give Rp 40,500 back.');
  expect(others.host.textContent).toContain('Only the owner can give it back.');
  expect(others.host.querySelector('.hold')).toBeNull();
  await others.press('Don’t give it back');
  expect(sayNo).toHaveBeenCalledWith(ask.id);
  await others.close();
  const own = await draw(id, { ...till([]), day: dayOf({ asks: [{ ...ask, by: 'Ayu', mine: true }] }) });
  expect(own.host.textContent).toContain('Refund of Rp 40,500 asked for. Nothing has gone back yet.');
  expect(buttons(own.host)).not.toContain('Don’t give it back');
  await own.close();

  const dismiss = vi.fn<ShopPart['dismiss']>(async () => {}),
    staff = await draw('cashiers', { ...till([]), dismiss, day: dayOf() });
  expect(staff.host.querySelector('form')).toBeNull();
  await staff.press('Made');
  expect(buttons(staff.host)).toEqual(expect.arrayContaining(['Remove Made', 'All cashiers']));
  expect(staff.host.textContent).not.toMatch(/work-|Make Made/);
  await staff.press('Remove Made');
  expect(dismiss).toHaveBeenCalledWith(made.id);
  await staff.close();

  const guests = vi.fn<ShopPart['guests']>(),
    drawer = {
      openedMs: now,
      openedBy: null,
      float: '9000',
      sales: '0',
      gross: '0',
      back: '0',
      off: '0',
      has: '9000',
      counts: [],
      since: [],
      last: id,
    },
    none = { no: null, closedMs: null, sales: '1', gross: '45000', fee: '0', back: '0', net: '45000', cash: drawer },
    book = await draw('book', { ...till([]), guests, day: dayOf(), book: async () => ({ open: none, gaps: [], days: [], held: null }) });
  expect(buttons(book.host)).toContain('Close the day');
  expect(book.host.textContent).toMatch(/Opened \S+ by Owner/);
  expect(guests).not.toHaveBeenCalled();
  await book.close();
});
it('lets the owner say who manages, and shows in the book who gave back what and who had asked', async () => {
  const staff = [{ id: '3a3f2222-30b9-4155-8813-ba61ff346495', name: 'Ayu', manages: false }],
    role = vi.fn<ShopPart['role']>(async (_, to) => void (staff[0]!.manages = to === 'manager')),
    page = await draw('cashiers', {
      ...till([]),
      role,
      day: async () => ({ checked: true, shop, me: null, staff: [...staff], sales: [] }),
    });
  await page.press('AyuLink');
  expect(page.host.textContent).toContain('removes cashiers and gives back what you allow.');
  await page.press('Make Ayu a manager');
  expect(role).toHaveBeenCalledWith(staff[0]!.id, 'manager');
  expect(page.host.textContent).toContain('Make Ayu a cashier');
  await page.press('All cashiers');
  expect(page.host.querySelector('.till-staff')!.textContent).toBe('AyuManager · Link');
  await page.close();
  const none = { no: null, closedMs: null, sales: '0', gross: '0', fee: '0', back: '0', net: '0' },
    gave = { id, atMs: now, minor: '40500', cash: true, what: 'Two coffees', by: 'Ayu', asked: 'Made' },
    book = await draw('book', {
      ...till([]),
      guests: async () => ({ offer: null, guests: [] }),
      book: async () => ({
        open: none,
        gaps: [],
        days: [{ ...none, no: '1', closedMs: now, by: 'Ayu' }],
        gave: [gave, { ...gave, id: staff[0]!.id, cash: false, by: null, asked: null, what: '', minor: '5000' }],
      }),
    }),
    lines = [...book.host.querySelectorAll('[aria-label="Given back, last 7 days"] li')].map((one) => one.textContent);
  expect(lines[0]).toMatch(/^Two coffees.* · cashRp 40,500Ayu · asked by Made$/);
  expect(lines[1]).toMatch(/^Sale.*Rp 5,000Owner$/);
  expect(book.host.textContent).toContain('closed by Ayu');
  await book.close();
});
// Catches: a day that closes over a rupiah nobody can explain, and one press that makes two days.
it('closes the day only when every rupiah is explained, and once after a lost answer', async () => {
  const sums = { no: null, closedMs: null, sales: '2', gross: '145000', fee: '0', back: '45000', net: '100000' },
    gap = { receipt: 'aaaaaaaa-0000-4000-8000-0000004ffca0', ours: '97500', theirs: '95700' };
  for (const [gaps, words] of [
    [[gap], 'Sale …4ffca0 Rp 1,800 is missing at the partner.'],
    [[{ ...gap, theirs: null }], 'Sale …4ffca0 The partner hasn’t listed this Rp 97,500 sale.'],
    [[{ ...gap, ours: null }], 'Sale …4ffca0 Only the partner shows this Rp 95,700 sale.'],
    [[{ ...gap, ours: '-97500', theirs: '-95700' }], 'Refund …4ffca0 The partner shows Rp 1,800 less refunded.'],
    [[{ ...gap, ours: '95700', theirs: '97500' }], 'Sale …4ffca0 The partner shows Rp 1,800 more than your book.'],
    [[{ ...gap, ours: '-95700', theirs: '-97500' }], 'Refund …4ffca0 The partner shows Rp 1,800 more refunded.'],
    [[{ ...gap, ours: '-97500', theirs: null }], 'Refund …4ffca0 The partner hasn’t listed this Rp 97,500 refund.'],
    [[{ ...gap, ours: null, theirs: '-1' }], 'Refund …4ffca0 Only the partner shows this Rp 1 refund.'],
    [[{ ...gap, ours: null, theirs: '-52500', reversed: true }], 'Reversal …4ffca0 Only the partner shows this Rp 52,500 reversal.'],
    [null, 'The payment partner isn’t responding'],
  ] as const) {
    const { host, close } = await draw('book', {
      ...till([]),
      book: async () => ({ open: sums, gaps: gaps as Gap[] | null, days: [], held: '97500' }),
    });
    expect(host.textContent).toContain(words);
    expect(host.textContent).not.toContain('of yours is at the payment partner');
    expect(host.textContent).toContain('automatically');
    expect([...host.querySelectorAll('button')].find((one) => one.textContent === 'Close the day')).toHaveProperty('disabled', true);
    await close();
  }
  const done = {
    open: { ...sums, sales: '0', gross: '0', back: '0', net: '0' },
    gaps: [],
    days: [{ ...sums, no: '1', closedMs: now }],
    held: '100000',
  };
  let book: Book = { open: sums, gaps: [], days: [] };
  const closeDay = vi
      .fn<ShopPart['closeDay']>()
      .mockRejectedValueOnce(new Error('Not closed yet.'))
      .mockImplementation(async () => (book = done)),
    { host, press, close } = await draw('book', { ...till([]), book: async () => book, closeDay });
  expect(host.textContent).toContain('Rp 100,000');
  expect(host.textContent).not.toMatch(/\$|USD|dollar|crypto/i);
  await press('Close the day');
  await press('Close the day');
  expect(closeDay.mock.calls[0]).toEqual(closeDay.mock.calls[1]);
  expect(host.textContent).toContain('Day 1 ·');
  expect(host.textContent).toContain('Nothing has come in since.');
  // The closed day stays the big figure until something new comes in.
  expect(host.querySelector('header .rk-sum')?.textContent).toBe('Rp 100,000');
  expect(host.querySelector('header h2')?.textContent).toBe('Day 1, closed');
  expect(host.textContent).toContain('Rp 100,000 of yours is at the payment partner. Nothing has been paid out.');
  await close();
});
// Catches: an owner who can't tell where yesterday's rupiah are, and a cashier who reads what the shop has.
it('says where the shop’s rupiah are, to the owner alone', async () => {
  for (const [me, held] of [
    [null, '137500'],
    ['Made', null],
  ] as const) {
    const { host, close } = await draw('', { ...till([]), day: async () => ({ checked: true, shop, me, held, staff: [], sales: [] }) });
    expect(host.textContent!.includes('Your book shows Rp 137,500 in sales after refunds')).toBe(me === null);
    await close();
  }
});
// Catches: a shop that reads money it no longer has, a reversal that nobody can find again, and a part of a bill that nobody can pay any more.
it('counts nothing of a sale that the partner took back, and says which it was and when', async () => {
  const split = { id, minor: '100000' },
    sale: ShopSale = {
      ...paid,
      minor: '60000',
      split,
      unpaid: 'reversed',
      reversed: { minor: '40000', atMs: now },
      refunded: '20000',
      // One that the partner never heard of went back with the rest.
      refunds: [
        { ...gone, minor: '20000' },
        { ...gone, id: shop.number, minor: '5000', state: 'checking', atMs: null },
      ],
    },
    other = { ...paid, id: '5b3f2222-30b9-4155-8813-ba61ff346495', minor: '7000', what: '' },
    till_ = await draw('', till([sale, other])),
    today = till_.host.querySelector('.till-today')!;
  expect(today.querySelector('.rk-sum')!.textContent).toBe('Rp 7,000');
  expect(today.querySelector('header')!.textContent).toContain('2 sales · Rp 20,000 given back · Rp 40,000 reversed');
  expect(today.querySelector('li')!.textContent).toContain('Rp 20,000 given back · Rp 40,000 reversed');
  await till_.close();
  const bill = await draw(`split-${id}-100000`, till([sale]));
  expect(bill.host.textContent).toContain('Rp 0 paid · Rp 100,000 open');
  await bill.close();
  const sums = { no: null, closedMs: null, sales: '0', gross: '0', fee: '0', back: '0', reversed: '40000', net: '-40000' },
    gave = { id, atMs: now, minor: '40000', cash: false, what: 'Two coffees', by: null, asked: null, reversed: true, of: paid.receipt },
    book = await draw('book', {
      ...till([]),
      guests: async () => ({ offer: null, guests: [] }),
      book: async () => ({ open: sums, gaps: [], days: [], gave: [gave], held: '0' }),
    }),
    line = book.host.querySelector('[aria-label="Given back or reversed, last 7 days"] li')!.textContent;
  expect(book.host.querySelector('header .rk-sum')!.textContent).toMatch(/^[-−]Rp 40,000$/);
  expect(book.host.textContent).toContain('Reversed salesRp 40,000');
  expect(line).toMatch(/^Two coffees.* · …111111Rp 40,000reversed$/);
  expect([...book.host.querySelectorAll('button')].find((one) => one.textContent === 'Close the day')).toHaveProperty('disabled', false);
  await book.close();
});
// Catches: a file whose sums aren't its lines, a note that a spreadsheet runs, and a month that loses its first hours.
it('makes a file of whole rupiah that adds up', () => {
  const line = { back: false, madeMs: '1798800000000', bankMs: '1798800001000', receipt: 'r1', of: null, fee: '0', by: 'Made', day: '1' },
    text = bookFile(
      [
        { ...line, minor: '300000', what: '=1+1' },
        { ...line, back: true, receipt: 'r2', of: 'r1', minor: '100000', what: '', by: 'Ayu', asked: 'Made' },
        { ...line, back: true, reversed: true, of: 'r1', minor: '200000', what: '', by: null, day: null },
      ],
      'Asia/Makassar',
    ).split('\r\n');
  expect(text[0]).toContain('Time (Asia/Makassar)');
  expect(text[1]).toBe("2027-01-01,18:40:00,r1,Sale,'=1+1,Made,300000,0,0,0,0,300000,0,2027-01-01,18:40:01,,1,");
  expect(text[2]).toBe('2027-01-01,18:40:00,r2,Given back,,Ayu,0,0,100000,0,0,-100000,0,2027-01-01,18:40:01,r1,1,Made');
  // What the partner took back is a line of its own, which names its sale and nobody of the shop.
  expect(text[3]).toBe('2027-01-01,18:40:00,r1,Reversed sale,,,0,0,0,0,200000,-200000,0,2027-01-01,18:40:01,r1,still open,');
  expect(text[4]).toBe(',,,Total,,,300000,0,100000,0,200000,0,0,,,,,');
  expect(text.join('\n')).not.toMatch(/\$|USD|dollar/i);
  const january = monthOf('last', new Date(2027, 1, 1));
  expect([january.name, january.to - january.from]).toEqual(['2027-01', 31 * 86_400_000]);
  expect(named('Warung Makan!', january.name)).toBe('warung-makan-2027-01.csv');
});
// Catches: a second refund, or a second code, for a press whose answer got lost while the page had already read what it did.
it('asks for a refund once, also when the sale was read again before the second press', async () => {
  const sale = { ...paid, id: '5b3f2222-30b9-4155-8813-ba61ff346495' },
    refunds: ShopSale['refunds'] = [],
    giveBack = vi.fn<ShopPart['giveBack']>().mockRejectedValue(new Error('No response yet. Press again: it goes back only once.')),
    { host, write, press, close } = await draw(sale.id, { ...till([]), giveBack, day: till([{ ...sale, refunds }]).day }),
    reread = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await press('Give money back');
  await write('10.000');
  await hold(host);
  // The page was left and opened again, with the answer still missing.
  await press('Keep it');
  await press('Give money back');
  await write('10.000');
  await hold(host);
  const [first, second] = giveBack.mock.calls.map(([one]) => one);
  expect(second).toEqual(first);
  refunds.push({ ...first!, state: 'checking', atMs: null });
  await reread();
  expect(host.textContent).toContain('Giving back Rp 10,000. No response yet');
  expect(host.querySelector('.hold')).toBeNull();
  // The next one of the same size is meant, and is another refund.
  await press('Give money back');
  expect(host.textContent).not.toContain('No response yet. Press again');
  await write('10.000');
  await hold(host);
  expect(giveBack.mock.calls[2]![0].id).not.toBe(first!.id);
  await close();
});
it('opens one code for a part, also when the bill was read again before the second press', async () => {
  const split = { id, minor: '100000' },
    sales: ShopSale[] = [],
    sell = vi.fn<ShopPart['sell']>().mockRejectedValue(new Error('No code yet. Press again: it stays one sale.')),
    { host, to, write, send, close } = await draw(`split-${id}-100000`, { sell, day: till(sales).day });
  await write('40.000');
  await send();
  const first = sell.mock.calls[0]![0];
  sales.push({ ...open, id: first.id, minor: '40000', split });
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(host.textContent).toContain('Rp 40,000');
  expect(to).toHaveBeenCalledWith(first.id);
  await send();
  expect(sell.mock.calls.every(([one]) => one.id === first.id)).toBe(true);
  await close();
});

// Catches: a limit that isn't set, a stop that takes more than one press, a dollar or a name on the shop's side.
it('switches new guests on with a limit, stops it with one press, and says what each one costs in rupiah', async () => {
  let is: Guests = { offer: null, guests: [] };
  const offer = vi.fn<ShopPart['offer']>(async (set) => {
      is = {
        offer: { ...set, spent: '30000' },
        guests: [
          { receipt: 'r', atMs: now, minor: '300000', cost: '30000', state: 'waiting', takenMs: String(Number(now) + 7 * 86_400_000) },
        ],
      };
    }),
    { host, write, send, press, close } = await draw('guests', { ...till([]), guests: async () => is, offer });
  await write('4,999', 2);
  await send();
  expect(offer).not.toHaveBeenCalled();
  await write('500,000', 2);
  await send();
  expect(offer.mock.calls[0]![0]).toMatchObject({ on: true, from: '14:00', to: '17:00', most: '500000' });
  for (const words of ['Rp 30,000 of Rp 500,000 used', 'New guest · Rp 300,000', 'Will be taken on'])
    expect(host.textContent).toContain(words);
  expect(host.textContent).not.toMatch(/\$|USDC|dollar/i);
  await send();
  expect(offer).toHaveBeenCalledTimes(1);
  await press('Stop');
  expect(offer.mock.calls[1]![0]).toMatchObject({ on: false, most: '500000' });
  expect(host.textContent).toContain('What you promised to earlier new guests stays.');
  await close();
});
it('has what a new guest costs on a line and in a column of its own', async () => {
  const day = { no: null, closedMs: null, sales: '1', gross: '300000', fee: '0', back: '100000', guests: '20000', net: '180000' },
    { host, close } = await draw('book', {
      ...till([]),
      book: async () => ({ open: day, gaps: [], days: [] }),
      guests: async () => ({ offer: null, guests: [] }),
    });
  expect(host.textContent).toContain('New guestsRp 20,000');
  await close();
  const line = {
      back: true,
      guest: true,
      madeMs: now,
      bankMs: now,
      receipt: 'r',
      of: 's',
      minor: '20000',
      fee: '0',
      what: '',
      by: null,
      day: '1',
    },
    file = bookFile([line], 'UTC');
  expect(file).toContain('New guest');
  expect(file).toMatch(/"?0"?,"?0"?,"?0"?,"?20000"?,"?0"?,"?-20000"?/);
});
