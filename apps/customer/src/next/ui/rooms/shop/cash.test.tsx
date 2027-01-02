// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { bookFile } from '../../../live/rooms/shop/file.ts';
import { createShop } from '../../../live/rooms/shop/index.ts';
import type { Plug } from '../../../plug.ts';
import type { CashKept, DrawerDay, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { typedRupiah } from '../../../base/rupiah.ts';
import { notesFor } from './cash.tsx';
import { YourShop } from './laptop.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const id = (n: number): string => `7b3f2222-30b9-4155-8813-${String(n).padStart(12, '0')}`,
  now = String(Date.now()),
  day: ShopDay = {
    checked: true,
    shop: { name: 'Kopi Satu', city: 'Ubud', number: 'ID9000000000001' },
    me: null,
    staff: [],
    sales: [],
    drawer: { openedMs: now, openedBy: 'Made', last: id(1), countedMs: null },
  },
  code: ShopSale = {
    id: id(7),
    minor: '45000',
    what: '',
    code: '000201010212' + 'x'.repeat(60),
    madeMs: now,
    arrivedMs: null,
    receipt: null,
    by: null,
    split: null,
    closed: false,
    refunded: '0',
    refunds: [],
  };
beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());

/** The room as somebody walks through it: what it opens, it shows. */
function Walked({ engine }: { engine: ShopPart }) {
  const [at, to] = useState('');
  return <YourShop plug={partial<Plug>({})} at={at} engine={engine} to={to} door={() => {}} />;
}
async function draw(at: string, part: Partial<ShopPart>) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn(),
    none = { is: 'known', value: [], at: 0 } as const,
    engine = partial<ShopPart>({
      owner: { read: () => 'alex', watch: () => () => {} },
      kept: { read: () => none, watch: () => () => {} },
      day: async () => day,
      guests: async () => ({ offer: null, guests: [] }),
      ...part,
    });
  await act(async () => root.render(<YourShop plug={partial<Plug>({})} at={at} engine={engine} to={to} door={() => {}} />));
  const write = (text: string, nth = 0) =>
      act(async () => {
        const field = host.querySelectorAll('input')[nth]!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    button = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words)!,
    press = (words: string) => act(async () => button(words).click());
  return { host, to, write, press, button, close: () => act(async () => root.unmount()) };
}

// Catches: a till that goes blank the moment the connection does, with the customer's note in the cashier's hand.
it('gives the change and goes on selling when the connection dies with the press', async () => {
  let cut = false,
    is: { is: 'known'; value: readonly CashKept[]; at: number } = { is: 'known', value: [], at: 0 };
  const told = new Set<() => void>(),
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    engine = partial<ShopPart>({
      owner: { read: () => 'alex', watch: () => () => {} },
      kept: { read: () => is, watch: (tell) => (told.add(tell), () => void told.delete(tell)) },
      day: async () => (cut ? Promise.reject(new Error('No connection')) : day),
      takeCash: async (sale) => {
        cut = true;
        is = { ...is, value: [...is.value, { ...sale, atMs: String(Date.now()) }] };
        for (const tell of told) tell();
      },
    }),
    button = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words)!,
    press = (words: string) => act(async () => button(words).click()),
    write = (text: string) =>
      act(async () => {
        const field = host.querySelector('input')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
  await act(async () => root.render(<Walked engine={engine} />));
  for (const [price, given, change] of [
    ['45.000', '50.000', 'Rp 5,000'],
    ['30.000', '100.000', 'Rp 70,000'],
  ] as const) {
    await write(price);
    await press('Paid in cash');
    await write(given);
    await press('Cash received');
    expect(host.textContent).not.toContain('Can’t read your shop');
    expect(host.textContent).toContain(change);
    expect(host.textContent).toContain('It is saved here and recorded automatically, once.');
    await press('Take another payment');
  }
  expect(is.value.map((one) => one.minor)).toEqual(['45000', '30000']);
  await act(async () => root.unmount());
});
// Catches: change that is wrong, a sale for less than it costs, and two sales for a press that got no answer.
it('says the change before the press, and a second press stays one cash sale', async () => {
  const takeCash = vi.fn<ShopPart['takeCash']>().mockRejectedValueOnce(new Error('No answer yet.')).mockResolvedValue(undefined),
    { host, to, write, press, button, close } = await draw('', { takeCash });
  await write('45.000');
  await press('Paid in cash');
  for (const [given, says] of [
    ['50.000', 'Change dueRp 5,000'],
    ['44.999', 'Rp 1 is still missing.'],
    ['100000', 'Change dueRp 55,000'],
  ] as const) {
    await write(given);
    expect(host.textContent).toContain(says);
    expect(button('Cash received').disabled).toBe(says.includes('missing'));
  }
  await press('Rp 50,000');
  await press('Cash received');
  expect(host.textContent).toContain('No answer yet.');
  await press('Cash received');
  const [first, second] = takeCash.mock.calls.map(([one]) => one);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ minor: '45000', given: '50000' });
  expect(to).toHaveBeenCalledWith(first!.id);
  await close();
  expect([notesFor('45000'), notesFor('97500'), notesFor('100000')]).toEqual([['50000', '60000', '100000'], ['100000'], []]);
});
// Catches: cash that lies in a drawer nobody counted, and a button for cash where the service takes none.
it('takes no cash before the drawer is open, and offers none where it can’t be written down', async () => {
  let drawer: ShopDay['drawer'] = null;
  const openDrawer = vi.fn<ShopPart['openDrawer']>(async () => void (drawer = day.drawer)),
    page = await draw('', { openDrawer, day: async () => ({ ...day, drawer }) });
  await page.write('45000');
  await page.press('Paid in cash');
  expect(page.button('Cash received')).toBeUndefined();
  await page.write('0');
  await page.press('Open the drawer');
  expect(openDrawer).toHaveBeenCalledWith(expect.objectContaining({ counted: '0' }));
  expect(page.button('Cash received').disabled).toBe(false);
  await page.close();
  const old = await draw('', { day: async () => ({ ...day, drawer: undefined }) });
  await old.write('45000');
  expect(old.button('Split this bill')).toBeTruthy();
  expect(old.button('Paid in cash')).toBeUndefined();
  await old.close();
});
// Catches: one bill paid twice, by phone and in cash.
it('calls the code off before the same sale is taken in cash, and takes none if somebody has just paid', async () => {
  for (const paid of [true, false]) {
    let sale = code;
    const order: string[] = [],
      { host, press, close } = await draw(code.id, {
        day: async () => ({ ...day, sales: [sale] }),
        cancel: async () => {
          order.push('cancel');
          sale = paid ? { ...code, arrivedMs: now, receipt: id(8) } : { ...code, closed: true };
          return { paid };
        },
        takeCash: async () => void order.push('cash'),
      });
    await press('Paid in cash instead');
    await press('Cash received');
    expect(order).toEqual(paid ? ['cancel'] : ['cancel', 'cash']);
    expect(host.textContent!.includes('Rp 45,000 received')).toBe(paid);
    expect(host.textContent!.includes('hand it back')).toBe(paid);
    await close();
  }
});
// Catches: a cashier who reads by how much the drawer is off, a miscount that stands at once, and a shift that ends with cash nobody knows of.
it('counts at the end of a shift, twice if it doesn’t fit, and says no amount', async () => {
  const count = vi.fn<ShopPart['count']>().mockResolvedValue(false),
    leave = vi.fn<ShopPart['leave']>(async () => {}),
    cashier = { ...day, me: 'Wayan', link: id(2) },
    { host, write, press, close } = await draw('', { count, leave, day: async () => cashier });
  await press('End my shift');
  await write('290.000');
  await press('Count and end my shift');
  expect(leave).not.toHaveBeenCalled();
  expect(host.textContent).toContain('doesn’t match the book');
  await press('Rp 290,000 is right, end my shift');
  expect(count.mock.calls.map(([one]) => [one.counted, one.last, one.staff, one.sure])).toEqual([
    ['290000', id(1), id(2), false],
    ['290000', id(1), id(2), true],
  ]);
  expect(leave).toHaveBeenCalledOnce();
  await close();
  const kept = [{ id: id(3), minor: '45000', what: '', given: '50000', staff: id(2), atMs: now }],
    is = { is: 'known', value: kept, at: 0 } as const,
    waits = await draw('', { leave, day: async () => cashier, kept: { read: () => is, watch: () => () => {} } });
  expect(waits.host.textContent).toContain('kept on this phone');
  await waits.press('End my shift');
  expect(waits.button('End it without counting').disabled).toBe(true);
  await waits.close();
});

const drawer: DrawerDay = {
  openedMs: now,
  openedBy: 'Made',
  float: '200000',
  sales: '3',
  gross: '95000',
  back: '15000',
  off: '-5000',
  has: '275000',
  counts: [{ atMs: now, by: 'Wayan', counted: '290000', off: '-5000', hands: [{ by: 'Made', minor: '65000' }] }],
  since: [{ by: null, minor: '-15000' }],
  last: id(9),
};
// Catches: a day that closes without its cash, and a difference that nobody can place.
it('closes the day with the counted drawer, and says what is missing and who had it', async () => {
  const sums = { no: null, closedMs: null, sales: '1', gross: '97500', fee: '0', back: '0', net: '97500', cash: drawer },
    closeDay = vi.fn<ShopPart['closeDay']>(async () => ({ open: sums, gaps: [], days: [] })),
    { host, write, press, button, close } = await draw('book', { closeDay, book: async () => ({ open: sums, gaps: [], days: [] }) });
  for (const words of ['Rp 97,500', 'Rp 80,000', 'Should be in the drawerRp 275,000', 'Rp 5,000 missing', 'Made took Rp 65,000'])
    expect(host.textContent).toContain(words);
  expect(host.textContent).not.toContain('177,500');
  expect(button('Close the day').disabled).toBe(true);
  await write('275000');
  expect(host.textContent).toContain('Right to the rupiah.');
  await write('274000');
  expect(host.textContent).toContain('Rp 1,000 missing. Since');
  expect(host.textContent).toContain('you gave back Rp 15,000.');
  await press('Close the day');
  expect(closeDay.mock.calls[0]![1]).toEqual({ counted: '274000', last: id(9) });
  await close();
});

/** The shop's service, as far as cash goes: gone, answering, or refusing. */
function service() {
  const asked: { path: string; input: unknown }[] = [],
    book: { id: string }[] = [];
  const is = { how: 'gone' as 'gone' | 'there' | 'shut', user: 'alex' as string | null, link: null as string | null },
    call = async ({ path }: { path: string }, input: { id: string; minor: string; given: string }) => {
      if (is.how === 'gone') return { ok: false, reason: 'unreachable' };
      asked.push({ path, input });
      if (path === 'bankPay.tillSales')
        return { ok: true, data: { ...day, ...(is.link ? { me: 'Ayu', link: is.link } : {}), cash: [...book] } };
      if (is.how === 'shut') return { ok: false, code: 'bank.till_drawer' };
      const one = { ...input, atMs: now, by: null, split: null, refunded: '0', refunds: [] };
      if (!book.some((each) => each.id === input.id)) book.push(one);
      return { ok: true, data: one };
    };
  const page = (): ShopPart =>
    createShop({
      api: () => partial<ApiClient>({ call: call as ApiClient['call'] }),
      userId: { read: () => is.user, watch: () => () => {} },
    });
  return { is, asked, book, page };
}
const keeps = (shop: ShopPart) => {
  const is = shop.kept.read();
  return is.is === 'known' ? is.value : [];
};
// Catches: a customer's cash that is lost with a closed page, written down twice, or under whoever signs in next.
it('keeps a cash sale through a closed page, and writes it down once', async () => {
  const { is, book, page } = service(),
    sale = { id: id(4), minor: '45000', what: 'Coffee', given: '50000' };
  await page().takeCash(sale);
  expect(book).toEqual([]);
  is.how = 'there';
  is.user = 'somebody';
  await page().day();
  expect([book.length, keeps(page()).length]).toEqual([0, 0]);
  is.user = 'alex';
  const shop = page();
  expect(keeps(shop)).toMatchObject([sale]);
  await shop.day();
  await vi.waitFor(() => expect(keeps(shop)[0]?.doneMs).toBeLessThan(Date.now()));
  const read = await shop.day();
  expect(book).toHaveLength(1);
  expect(read!.sales).toMatchObject([{ id: sale.id, minor: '45000', cash: { given: '50000' } }]);
  expect(keeps(shop)).toEqual([]);
  expect(keeps(page())).toEqual([]);
});
// Catches: something that only some may do, and that is done under another name or in another shop because a page was read before.
it('says who pressed with everything that only some may do, and of nobody once another account signs in', async () => {
  const { is, asked, page } = service(),
    shop = page(),
    by = async (act: () => Promise<unknown>) => {
      await act().catch(() => undefined);
      return (asked.at(-1)!.input as { staff?: string }).staff;
    },
    all = [
      () => shop.giveBack({ id: id(6), sale: id(7), minor: '100' }),
      () => shop.sayNo(id(6)),
      () => shop.dismiss(id(6)),
      () => shop.closeDay(id(6)),
      () => shop.file({ day: '1' }, 'Kopi'),
    ];
  is.how = 'there';
  is.link = id(21);
  await shop.day();
  for (const one of all) expect(await by(one)).toBe(id(21));
  is.user = 'somebody';
  for (const one of all) expect(await by(one)).toBeUndefined();
});
// Catches: a refused sale that disappears, or that goes into the next day's drawer without anybody deciding it.
it('keeps what the shop refuses until somebody has read why', async () => {
  const { is, asked, page } = service(),
    shop = page();
  await shop.takeCash({ id: id(5), minor: '45000', what: '', given: '45000' });
  is.how = 'shut';
  await shop.day();
  await vi.waitFor(() => expect(keeps(shop)[0]!.why).toContain('Open it first.'));
  const before = asked.length;
  await shop.day();
  expect(asked.length).toBe(before + 1);
  await shop.settle(id(5), 'leave out');
  expect(keeps(shop)).toEqual([]);
  await expect(shop.takeCash({ id: id(6), minor: '1000', what: '', given: '1000' })).rejects.toThrow('The drawer isn’t open.');
  expect(keeps(shop)).toEqual([]);
});
// Catches: cash that is added into what arrived.
it('gives cash a column of its own in the file', () => {
  const line = { madeMs: now, bankMs: now, receipt: 'r', of: null, fee: '0', what: '', by: 'Made', day: '1', guest: false, cash: true },
    rows = bookFile(
      [
        { ...line, back: false, minor: '45000' },
        { ...line, back: true, minor: '15000' },
        { ...line, back: true, off: true, minor: '5000' },
        { ...line, back: false, cash: false, minor: '97500' },
      ],
      'UTC',
    ).split('\r\n');
  expect(rows[1]).toContain(',Cash sale,,Made,0,0,0,0,0,0,45000,,,');
  expect(rows[2]).toContain(',Cash given back,,Made,0,0,0,0,0,0,-15000,,,');
  expect(rows[3]).toContain(',Cash missing,,Made,0,0,0,0,0,0,-5000,,,');
  expect(rows[5]).toBe(',,,Total,,,97500,0,0,0,0,97500,25000,,,,,');
});
// Catches: an amount misread by a zero, one that grows a hundredfold because of a sign somebody typed, and a cursor that jumps to the end.
it('groups the thousands while somebody types, and leaves the cursor where it was', async () => {
  const keys = (text: string): string => [...text].reduce((was, key) => typedRupiah(was + key, was), '');
  expect(
    ['45000', '1250000', '1.250.000', '12.500.000', '45.000,50', '1250.000', '45.000', '0', '45000,50', '45000.5', '007'].map(keys),
  ).toEqual(['45,000', '1,250,000', '1.250.000', '12.500.000', '45.000,50', '1,250.000', '45.000', '0', '45,000,50', '45,000.5', '007']);
  expect([typedRupiah('45,00', '45,000'), typedRupiah('45,0500', '45,000'), typedRupiah('450,50', '45,000')]).toEqual([
    '4,500',
    '450,500',
    '450,50',
  ]);
  const { host, close } = await draw('', {}),
    field = host.querySelector('input')!,
    type = (text: string, at: number) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.setSelectionRange(at, at);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
  await type('45000', 5);
  expect([field.value, field.selectionStart]).toEqual(['45,000', 6]);
  // A 1 behind the 4.
  await type('415,000', 2);
  expect([field.value, field.selectionStart]).toEqual(['415,000', 2]);
  await type('4155,000', 4);
  expect([field.value, field.selectionStart]).toEqual(['4,155,000', 5]);
  await close();
});
