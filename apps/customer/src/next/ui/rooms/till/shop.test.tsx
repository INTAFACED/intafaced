// @vitest-environment happy-dom
/** The dollar till with cashiers, cash and days: the parts of the shop in rupiah, where every figure is dollars and every sentence has its Spanish. */
import { readFileSync } from 'node:fs';
import { receiptText } from '../shop/receipt.tsx';
import { SPANISH } from '../../../speech/spanish.ts';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import { HOLD } from '../../../base/use-hold.ts';
import { rememberLink } from '../../../get-paid/whose.ts';
import { keeper } from '../../../live/kept.ts';
import { bookFile } from '../../../live/rooms/shop/file.ts';
import type { Plug } from '../../../plug.ts';
import type { Came, Morning, Offer } from '../../../plug/rooms/get-paid.ts';
import type { Book, CashKept, DrawerDay, RefundAsk, ShopDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { choose } from '../../../speech/lang.ts';
import { bareDollars, leftInEnglish } from '../../../speech/marked.testkit.ts';
import { Till } from './laptop.tsx';

// Each Spanish sentence stands between ‹ and ›.
vi.mock('../../../speech/sentences.ts', async (real) => (await import('../../../speech/marked.testkit.ts')).marks(await real()));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T,
  live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 }),
  id = (n: number): string => `7b3f2222-30b9-4155-8813-${String(n).padStart(12, '0')}`,
  now = String(Date.now()),
  sale = (n: number, minor: string, more: Partial<ShopSale> = {}): ShopSale => ({
    id: id(n),
    minor,
    what: 'Flat white',
    code: 'ABC123123123',
    madeMs: now,
    arrivedMs: null,
    receipt: null,
    by: null,
    split: null,
    closed: false,
    refunded: '0',
    refunds: [],
    ...more,
  }),
  inCash = (n: number, minor: string, given: string, more: Partial<ShopSale> = {}): ShopSale =>
    sale(n, minor, { code: '', arrivedMs: now, cash: { given }, ...more }),
  paid = { arrivedMs: now, receipt: id(50) },
  day: ShopDay = {
    checked: true,
    nowMs: now,
    shop: { name: 'Corner', city: '', number: '' },
    me: null,
    staff: [{ id: id(40), name: 'Made' }],
    sales: [],
    drawer: { openedMs: now, openedBy: 'Made', last: id(1), countedMs: null },
  };
const drawer: DrawerDay = {
  openedMs: now,
  openedBy: 'Made',
  float: '10000',
  sales: '2',
  gross: '1755',
  back: '250',
  off: '-5',
  has: '11500',
  counts: [{ atMs: now, by: 'Made', counted: '11500', off: '-5', hands: [{ by: 'Made', minor: '5' }] }],
  since: [
    { by: 'Made', minor: '1755' },
    { by: null, minor: '-250' },
  ],
  last: id(9),
};
beforeEach(() => localStorage.clear());
afterEach(() => {
  document.body.replaceChildren();
  choose('en');
});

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
const OWNERS = '0x' + 'a1'.repeat(20);
async function draw(
  at: string,
  part: Partial<ShopPart>,
  knows = '',
  came: readonly Came[] = [],
  giveBack: TillPart['sales']['giveBack'] = vi.fn(),
  kept: Plug['kept'] = <T,>(name: string, first: T) => ({ ...live((name === 'till-shop' ? knows : first) as T), set: vi.fn() }),
) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn(),
    follow = vi.fn<(code: string) => void>(),
    none = { is: 'known', value: [] as readonly CashKept[], at: 0 } as const,
    shop = partial<ShopPart>({
      owner: { read: () => 'alex', watch: () => () => {} },
      kept: { read: () => none, watch: () => () => {} },
      day: async () => day,
      ...part,
    }),
    plug = partial<Plug>({ kept }),
    engine = partial<TillPart>({
      owner: shop.owner,
      shop,
      sales: partial<TillPart['sales']>({
        follow,
        giveBack,
        urlOf: ({ code }) => 'https://shop.test/pay/' + code,
        wallet: { read: () => OWNERS, watch: () => () => {} },
        sale: () =>
          live({
            offer: partial<Offer>({
              code: 'ABC123123123',
              title: 'Flat white',
              amount: '12.4',
              dueAt: '2027-01-02T10:05:00Z',
              kind: 'sale',
              paid: true,
            }),
            came: [...came],
          }),
        doing: live(null),
        morning: live(partial<Morning>({ buys: [], came: [...came], more: 0, since: '2020-01-01T00:00:00.000Z' })),
      }),
    });
  const go = (at: string) => act(async () => root.render(<Till plug={plug} at={at} engine={engine} to={to} door={() => {}} />));
  await go(at);
  const write = (text: string, nth = 0) =>
      act(async () => {
        const field = host.querySelectorAll('input')[nth]!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    button = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === words)!,
    press = (words: string) => act(async () => button(words).click());
  return { host, to, go, follow, write, press, button, text: () => host.textContent!, close: () => act(async () => root.unmount()) };
}

// Catches: cents that are read as dollars, change that is wrong, and cash added to what came into the wallet.
it('takes cash to the cent, and never adds it to what came', async () => {
  const takeCash = vi.fn<ShopPart['takeCash']>().mockResolvedValue(undefined),
    sales = [sale(2, '1999', paid), inCash(3, '1005', '2000'), sale(4, '700', { closed: true })],
    { text, write, press, button, close } = await draw('', { takeCash, day: async () => ({ ...day, sales }) });
  expect(text()).toContain('$19.99Phone and card · 1 sale');
  expect(text()).toContain('$10.05Cash · 1 sale');
  expect(text()).not.toContain('30.04');
  await write('4.5');
  await press('Paid in cash');
  await write('20');
  expect(text()).toContain('Change due$15.50');
  await press('Cash received');
  expect(takeCash.mock.calls[0]![0]).toMatchObject({ minor: '450', given: '2000' });
  await press('Back');
  // Above it the buyer needs part of the owner's address, which a cashier can't tell them.
  for (const [typed, shut] of [
    ['1000', false],
    ['1000.01', true],
  ] as const) {
    await write(typed);
    expect(text().includes('One code takes up to $1,000.00.')).toBe(shut);
    expect(button(`Show code for ${typed === '1000' ? '$1,000.00' : '$1,000.01'}`).disabled).toBe(shut);
  }
  await close();
});
// Catches: a cashier whose shift ran out, and who then takes the shop's money into a wallet of their own.
it('leaves the simple till to whoever has no shop, and never gives it to a cashier by itself', async () => {
  const nobody = async () => ({ ...day, shop: null, staff: [], drawer: null }),
    gone = async () => Promise.reject(new Error('The shop can’t be read right now.'));
  for (const [read, knows, simple] of [
    [nobody, '', true],
    [gone, '', true],
    [nobody, 'works', false],
    [gone, 'works', false],
    [gone, 'own', false],
    [async () => null, '', true],
  ] as const) {
    const page = await draw('', { day: read }, knows);
    expect(page.text().includes('Take a payment' + 'Your buyer scans'), `${knows} ${simple}`).toBe(simple);
    // They are led to a shop only where one can be opened.
    expect(!!page.button('Cashiers, cash and closing the day'), `${knows} ${simple}`).toBe(read === nobody && simple);
    if (read === nobody && knows === 'works') expect(page.text()).toContain('Your shift has ended');
    await page.close();
  }
});
// Catches: a sale made before the shop was opened that is nowhere any more, and a second "Today" with another sum on the page of a receipt.
it('keeps what was sold before the shop was opened where the owner finds it, and out of the shop’s day', async () => {
  const one = (n: number, title: string, amount: string, more: Partial<Came>): Came =>
      partial<Came>({
        id: id(n),
        for: title,
        kind: 'sale',
        code: `CODE${n}`,
        amount,
        left: amount,
        back: '0',
        backComing: '0',
        final: true,
        wallet: '0x42',
        at: new Date().toISOString(),
        ...more,
      }),
    came = [
      one(70, 'Flat white and cake', '12.4', { till: false }),
      one(71, 'Lunch', '9.8', { till: true }),
      one(72, 'A mug', '7', { till: false, web: true }),
    ],
    book: Book = {
      open: { no: null, closedMs: null, sales: '0', gross: '0', fee: '0', back: '0', net: '0', cash: null },
      gaps: [],
      days: [],
    },
    full = { ...day, sales: [sale(71, '980', paid)] };
  for (const at of ['', 'book', 'sale/CODE71']) {
    const page = await draw(at, { day: async () => full, book: async () => book }, 'own', came),
      list = page.host.querySelector('[aria-label="Before you opened the shop"]')!;
    expect(list.textContent, at).toMatch(/Before you opened the shop\$12\.401 sale.*Flat white and cake/);
    expect(list.textContent, at).not.toMatch(/Lunch|A mug/);
    expect(page.text(), at).not.toContain('$22.20');
    await act(async () => list.querySelector('button')!.click());
    expect(page.to).toHaveBeenCalledWith('sale/CODE70');
    await page.close();
  }
  // A cashier reads nothing of it, and a service that doesn't say where a sale was made isn't guessed for.
  for (const [is, all] of [
    [{ ...full, me: 'Made' }, came],
    [full, came.map((each) => ({ ...each, till: undefined }))],
  ] as const) {
    const page = await draw('', { day: async () => is }, '', all);
    expect(page.text()).not.toContain('Before you opened');
    await page.close();
  }
});
// Catches: "Today · 1 sale" beside the receipt of an earlier sale, on a page that was open when the shop was made, while the shop's book has none.
it('knows beside a receipt of a shop that was opened a moment ago', async () => {
  const came = partial<Came>({
    id: id(70),
    for: 'Flat white',
    kind: 'sale',
    code: 'CODE70',
    amount: '12.4',
    left: '12.4',
    back: '0',
    backComing: '0',
    final: true,
    wallet: '0x42',
    at: new Date().toISOString(),
    till: false,
  });
  let shop: ShopDay['shop'] = null;
  const read = async () => ({ ...day, shop, staff: [], drawer: null }),
    page = await draw('', { day: read }, '', [came], undefined, keeper({ read: () => 'alex', watch: () => () => {} }));
  expect(page.text()).toContain('Today$12.401 sale');
  shop = day.shop;
  await page.go('cashiers');
  await page.go('sale/CODE70');
  expect(page.text()).toContain('Before you opened the shop$12.401 sale');
  expect(page.text()).not.toContain('Today');
  await page.close();
});
// Catches: a code that somebody is paying, shown as open, and one that can still be undone, shown as final.
it('says what the network says of a code', async () => {
  for (const [more, says, not] of [
    [{}, 'Waiting for payment', 'received'],
    [
      { refusedUntilMs: String(new Date(2027, 0, 2, 4, 10).getTime()) },
      'Payment refused. Nobody can pay this code before 04:10. Cancel it and show a new one.',
      'Waiting for payment',
    ],
    [{ onWay: 'busy' }, 'Not paid yetSomebody is paying this right now.', 'Cancel this code'],
    [{ onWay: 'received' }, '$4.50 receivedFor a few more minutes the network could still undo it.', 'Waiting for payment'],
    // Given back at once: on the sale's own page the owner signs it, and it leaves once the sale is final.
    [{ onWay: 'received' }, 'Give money back', 'Cancel this code'],
    [paid, 'Give money back', 'could still undo'],
    [{ closed: true }, 'Nobody can pay this code any more.', 'Waiting'],
  ] as const) {
    const page = await draw(id(2), { day: async () => ({ ...day, sales: [sale(2, '450', more)] }) });
    expect(page.text()).toContain(says);
    expect(page.text()).not.toContain(not);
    // What a phone that touches or scans it opens: the one link of this sale.
    if (says === 'Waiting for payment') {
      const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      await page.press('Copy link');
      expect(copied).toHaveBeenCalledWith('https://shop.test/pay/ABC123123123#to=' + OWNERS);
    }
    await page.close();
  }
});
// Catches: "received" on a sale whose card owner is still being asked, and the Book counting it as money that came.
it('calls nothing paid that nobody has paid yet', async () => {
  const day2 = async () => ({ ...day, sales: [sale(2, '450', { onWay: 'busy' })] }),
    till = await draw('', { day: day2 });
  expect(till.text()).toContain('not confirmed yet');
  expect(till.text()).not.toContain('received');
  await till.close();
  // The sale itself says "received" from that moment on, and the list beside it has no other word.
  const there = await draw('', { day: async () => ({ ...day, sales: [sale(2, '450', { onWay: 'received' })] }) });
  expect(there.text()).toContain('received');
  expect(there.text()).not.toMatch(/just paid|not confirmed yet/);
  await there.close();
  const open = { no: null, closedMs: null, sales: '0', gross: '0', fee: '0', back: '0', net: '0' },
    book = await draw('book', { day: day2, book: async () => ({ open, gaps: [], going: '0', days: [] }) });
  expect(book.text()).toContain('Nothing has come in since.');
  expect(book.text()).not.toContain('received');
  await book.close();
});
// Catches: a shop's code that names no wallet, so that each buyer is stopped, and a cashier's that names their own.
it('names the owner’s wallet in a cashier’s codes too, from the link that the owner gave them', async () => {
  const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined),
    given = await draw('cashiers', {});
  await act(async () => [...given.host.querySelectorAll<HTMLButtonElement>('.till-staff button')][0]!.click());
  await given.press('Copy link');
  const work = copied.mock.calls.at(-1)![0];
  expect(work).toMatch(new RegExp(`/my/till/work-${id(40)}#to=${OWNERS}$`));
  await given.close();
  const theirs = '#to=0x' + 'b2'.repeat(20),
    shift = { day: async () => ({ ...day, me: 'Made', link: id(40), staff: [], sales: [sale(2, '450')] }) };
  for (const end of ['', theirs]) {
    rememberLink(id(40), end);
    const page = await draw(id(2), shift);
    await page.press('Copy link');
    expect(copied).toHaveBeenLastCalledWith('https://shop.test/pay/ABC123123123' + end);
    await page.close();
  }
  rememberLink(id(40), '');
});
it('closes the day against the drawer, to the cent', async () => {
  const sums = { no: null, closedMs: null, sales: '1', gross: '1999', fee: '0', back: '0', net: '1999', cash: drawer },
    closeDay = vi.fn<ShopPart['closeDay']>(async () => ({ open: sums, gaps: [], days: [] })),
    { text, write, press, close } = await draw('book', { closeDay, book: async () => ({ open: sums, gaps: [], days: [] }) });
  expect(text()).toContain('$19.99');
  expect(text()).toContain('Should be in the drawer$115.00');
  await write('115');
  expect(text()).toContain('Right to the cent');
  await write('114.95');
  expect(text()).toContain('$0.05 missing');
  await press('Close the day');
  expect(closeDay.mock.calls[0]![1]).toEqual({ counted: '11495', last: id(9) });
  await close();
});
it('writes the file in dollars and cents', () => {
  const line = { back: false, madeMs: now, bankMs: now, receipt: 'r', of: null, fee: '0', what: '', by: null, day: '1' },
    file = bookFile(
      [
        { ...line, minor: '1999' },
        { ...line, minor: '5', cash: true },
      ],
      'UTC',
      'usd',
    );
  expect(file).toContain('Net, USD');
  expect(file).toContain('19.99');
  expect(file).toContain('0.05');
  expect(file).not.toContain('Rp');
  expect(file).toContain('earlier sales are not in this file');
});
// Catches: a cashier who can only ask for a refund in dollars when the guest has long gone.
it('lets a cashier ask before the sale is final, and says when the refund leaves', async () => {
  const sold = sale(2, '4500', { onWay: 'received', by: 'Made' }),
    asked = { id: id(70), sale: id(2), minor: '4050', by: 'Made', atMs: now, no: false },
    at = (asks: RefundAsk[], more = {}) => ({ day: async () => ({ ...day, me: 'Made', staff: [], sales: [{ ...sold, ...more }], asks }) }),
    leaves = 'the refund leaves in a few minutes, once the payment is confirmed.',
    first = await draw(id(2), at([]));
  await first.press('Ask for a refund');
  expect(first.text()).toContain(`If the owner says yes, ${leaves}`);
  await first.close();
  const waits = await draw(id(2), at([asked]));
  expect(waits.text()).toContain('Refund of $40.50 asked for. Nothing has gone back yet.');
  expect(waits.text()).toContain(`If the owner says yes, ${leaves}`);
  await waits.close();
  const final = await draw(id(2), at([asked], paid));
  expect(final.text()).not.toContain(leaves);
  await final.close();
});
// Catches: a cashier who asks for money that is going back already, one who reads another sum than the owner signed, and one who waits for the guest's
// dollars while the guest has them.
it('tells the cashier of every refund where its dollars are, and lets nobody ask for the same ones twice', async () => {
  const asked = { id: id(70), sale: id(2), minor: '4050', by: 'Made', atMs: now, no: false, agreed: true },
    gone = (state: 'checking' | 'done') => [{ id: id(61), sale: id(2), minor: '3025', state, atMs: state === 'done' ? now : null }],
    waits = { onWay: 'received' as const, backAgreed: '3025' };
  for (const [more, asks, says, mayAsk] of [
    // The owner changed the sum, or began by themselves and nobody had asked.
    [waits, [asked], '$30.25 goes back to the guest. It leaves in a few minutes, once the payment is confirmed.', false],
    [waits, [], 'Until then the owner can still cancel it.', false],
    [
      { ...paid, backAgreed: '3025' },
      [asked],
      '$30.25 goes back to the guest. It’s sent from the owner’s app, which has to be open. The guest has it seconds later.',
      false,
    ],
    [
      { ...paid, refunds: gone('checking') },
      [],
      '$30.25 went back to the card or wallet that paid. For a few more minutes the network could still undo it.',
      true,
    ],
    [{ ...paid, refunded: '3025', refunds: gone('done') }, [], '$30.25 given back', true],
  ] as const) {
    const sold = sale(2, '4500', { by: 'Made', ...more, refunds: [...('refunds' in more ? more.refunds : [])] }),
      page = await draw(id(2), { day: async () => ({ ...day, me: 'Made', staff: [], sales: [sold], asks: [...asks] }) });
    expect(page.text()).toContain(says);
    expect(page.text(), says).not.toMatch(/No response yet|hasn’t left yet/);
    expect(!!page.button('Ask for a refund'), says).toBe(mayAsk);
    if (mayAsk) {
      await page.press('Ask for a refund');
      expect(page.text(), says).toContain('Ask for $14.75 back');
    }
    await page.close();
  }
});
// Catches: an owner who presses the lower of two buttons called the same, and gives $45.00 back where $40.50 was asked for.
it('has one way to give back while a cashier’s request is open, and the owner can change its sum there', async () => {
  const sold = sale(2, '4500', { ...paid, by: 'Made' }),
    asks = [{ id: id(70), sale: id(2), minor: '4050', by: 'Made', atMs: now, no: false }],
    ways = (page: Awaited<ReturnType<typeof draw>>) =>
      [...page.host.querySelectorAll('button')].filter((b) => b.textContent === 'Give money back');
  for (const [open, goes] of [
    [asks, 'sale/ABC123123123/4050'],
    [[], 'sale/ABC123123123'],
  ] as const) {
    const page = await draw(id(2), { day: async () => ({ ...day, sales: [sold], asks: [...open] }) });
    expect(ways(page)).toHaveLength(1);
    await page.press('Give money back');
    expect(page.to.mock.calls).toEqual([[goes]]);
    await page.close();
  }
  const came = partial<Came>({
      ...{ id: 'p1', kind: 'sale', amount: '45', left: '45', back: '0', backComing: '0', final: true, ownBack: true },
      at: new Date().toISOString(),
    }),
    giveBack = vi.fn<TillPart['sales']['giveBack']>(async () => ({ refused: 'get_paid.over', words: 'Too late.' })),
    page = await draw('sale/ABC123123123/4050', {}, '', [came], giveBack);
  await hold(page.host);
  await page.write('30.25');
  expect(page.text()).toContain('Hold to refund $30.25');
  await hold(page.host);
  expect(giveBack.mock.calls.map(([, amount]) => amount)).toEqual(['40.5', '30.25']);
  await page.close();
});
// Catches: an owner who says yes to $40.50 and, on the page that signs it, gives the whole $45.00 back.
it('puts the sum the cashier asked for on the owner’s refund button', async () => {
  const sold = sale(2, '4500', { onWay: 'received', by: 'Made' }),
    asks = [{ id: id(70), sale: id(2), minor: '4050', by: 'Made', atMs: now, no: false }],
    owner = await draw(id(2), { day: async () => ({ ...day, sales: [sold], asks }) });
  await owner.press('Give money back');
  expect(owner.to).toHaveBeenCalledWith('sale/ABC123123123/4050');
  await owner.close();
  const came = [
    partial<Came>({
      id: 'p1',
      kind: 'sale',
      amount: '45',
      left: '45',
      back: '0',
      backComing: '0',
      final: false,
      ownBack: true,
      at: new Date().toISOString(),
    }),
  ];
  for (const [at, says, not] of [
    ['/4050', 'Hold to refund $40.50', 'Hold to refund $45.00'],
    ['', 'Hold to refund $45.00', 'stays with you'],
    ['/4500', 'Hold to refund $45.00', 'stays with you'],
    // More than is left of the sale: nothing can be signed.
    ['/9900', 'At most $45.00 can go back.', 'Hold to refund $'],
  ] as const) {
    const page = await draw('sale/ABC123123123' + at, {}, '', came);
    expect(page.text(), at).toContain(says);
    expect(page.text(), at).not.toContain(not);
    await page.close();
  }
});
// Catches: a refund that both were told "leaves by itself", and that stays for good once the owner's page has loaded again.
it('sends what waits from every page of an opened shop', async () => {
  const one = (code: string, more: Partial<Came>) =>
      partial<Came>({
        id: code,
        code,
        kind: 'sale',
        amount: '45',
        left: '4.5',
        back: '0',
        backComing: '0',
        ownBack: true,
        at: new Date().toISOString(),
        ...more,
      }),
    came = [
      one('WAITS1231231', { final: false, waiting: [{ back: 'b1', amount: '40.5' }] }),
      one('MAYGO1231231', { final: true, toSend: partial<NonNullable<Came['toSend']>>({ back: 'b2', amount: '40.5', over: false }) }),
      one('DONE12312312', { final: true, back: '40.5' }),
    ];
  for (const at of ['', 'book', id(2)]) {
    const page = await draw(at, { day: async () => ({ ...day, sales: [sale(2, '4500', paid)] }) }, 'own', came);
    expect(page.follow.mock.calls.flat(), at).toEqual(['WAITS1231231', 'MAYGO1231231']);
    await page.close();
  }
});
// Catches: a day closed $8.90 too high, because a refund that wasn't finished yet stood nowhere.
it('says what is still going back, and closes no day before it is there', async () => {
  const sums = { no: null, closedMs: null, sales: '2', gross: '2150', fee: '0', back: '0', net: '2150' },
    going = [{ id: id(61), sale: id(2), minor: '890', state: 'checking' as const, atMs: null }],
    sales = [sale(2, '890', { ...paid, refunds: going }), sale(3, '1260', paid)],
    till = await draw('', { day: async () => ({ ...day, sales }) });
  expect(till.text()).toContain('$12.602 sales · $8.90 going back');
  await till.close();
  const book = await draw('book', { book: async () => ({ open: sums, gaps: [], going: '890', days: [] }) });
  expect(book.text()).toContain('A refund of $8.90 isn’t finished yet.');
  expect(book.button('Close the day').disabled).toBe(true);
  await book.close();
  const done = await draw('book', { book: async () => ({ open: sums, gaps: [], going: '0', days: [] }) });
  expect(done.button('Close the day').disabled).toBe(false);
  await done.close();
});
// Catches: $8.20 paid a moment ago that stands in no day, and a Book that says nothing of it or even that nothing came.
it('says in the Book what was received and is in no day yet', async () => {
  const none = { no: null, closedMs: null, sales: '0', gross: '0', fee: '0', back: '0', net: '0' },
    day1 = async () => ({ ...day, sales: [sale(2, '820', { onWay: 'received' }), sale(3, '450', { onWay: 'busy' })] }),
    open = { ...none, sales: '1', gross: '1260', net: '1260' },
    book = await draw('book', { day: day1, book: async () => ({ open, gaps: [], going: '0', days: [] }) });
  expect(book.text()).toContain('$8.20 received and not confirmed yet.');
  expect(book.button('Close the day').disabled).toBe(false);
  await book.close();
  const empty = await draw('book', { day: day1, book: async () => ({ open: none, gaps: [], going: '0', days: [] }) });
  expect(empty.text()).toContain('$8.20 received. It counts once it’s confirmed.');
  expect(empty.text()).not.toContain('Nothing has come in since.');
  await empty.close();
});
// Catches: an owner who is told that a manager gives back dollars that lie in the owner's own wallet (#23707).
it('promises no refunds by a manager where the owner hires one', async () => {
  const page = await draw('cashiers', { day: async () => day });
  await page.press('MadeLink');
  expect(page.text()).toContain('A manager also reads every sale, closes the day and removes cashiers.');
  expect(page.text()).not.toContain('gives back');
  await page.close();
});
// Catches: a sentence of the shop that a shop in Buenos Aires reads in English, and an amount that there would be pesos.
it('leaves nothing of the shop in English', async () => {
  choose('es');
  const sums = { no: null, closedMs: null, sales: '1', gross: '1999', fee: '0', back: '0', net: '1999', cash: drawer },
    none = { ...sums, sales: '0', gross: '0', net: '0', cash: null },
    gave = { id: id(61), atMs: now, minor: '40', cash: true, what: '', by: 'Ayu', asked: 'Made' },
    book: Book = {
      open: sums,
      gaps: [],
      days: [{ ...sums, no: '1', closedMs: now, by: 'Ayu' }],
      gave: [gave, { ...gave, id: id(62), by: null, asked: null }],
    },
    bill = { id: id(30), minor: '3000' },
    sales = [
      sale(2, '450'),
      sale(3, '450', { onWay: 'busy' }),
      sale(4, '450', { onWay: 'received' }),
      sale(5, '450', { ...paid, by: 'Made' }),
      sale(6, '450', { closed: true }),
      inCash(7, '1005', '2000', { refunded: '5', refunds: [{ id: id(60), sale: id(7), minor: '5', state: 'done', atMs: now }] }),
      inCash(8, '1005', '2000', { cash: { given: '2000', waits: true } }),
      inCash(9, '1005', '2000', { cash: { given: '2000', why: 'The drawer isn’t open. Open it first.' } }),
      sale(10, '1000', { ...paid, split: bill }),
      sale(11, '1000', { split: bill }),
      sale(12, '890', { ...paid, refunds: [{ id: id(62), sale: id(12), minor: '890', state: 'checking', atMs: null }] }),
    ],
    full = { ...day, sales },
    ask = { id: id(50), sale: id(3), minor: '200', by: 'Made', atMs: now, no: false },
    manager: ShopDay = { ...full, me: 'Ayu', manages: true, staff: [{ id: id(21), name: 'Made' }] },
    pages: [string, ShopDay | null, string?][] = [
      ['', full],
      ['', { ...full, me: 'Made' }],
      ['', { ...day, shop: null }],
      ['', { ...day, shop: null }, 'works'],
      ['name', { ...day, shop: null }],
      ['name', day],
      ['cashiers', day],
      ['cashiers', manager],
      ['cashiers', { ...manager, staff: [] }],
      ['cashiers', { ...day, staff: [{ id: id(21), name: 'Ayu', manages: true }], limits: null }],
      ['cashiers', { ...day, staff: [{ id: id(21), name: 'Ayu', manages: true }], limits: { one: '2000', day: '5000', used: '450' } }],
      [id(5), { ...manager, sales: [{ ...sales[3]!, upTo: '200' }] }],
      [id(3), { ...manager, asks: [ask, { ...ask, sale: id(5), no: true }] }],
      [id(5), { ...manager, asks: [{ ...ask, sale: id(5), no: true }] }],
      ['', manager],
      ['book', manager],
      ['book', day],
      ['book', day, 'going'],
      ['book', full],
      ['book', full, 'none'],
      [`split-${bill.id}-3000`, full],
      [`work-${id(40)}`, { ...day, shop: null }],
      ...sales.map(({ id: one }): [string, ShopDay] => [one, full]),
    ];
  for (const [at, is, knows] of pages) {
    const reads = knows === 'going' ? { ...book, going: '890' } : knows === 'none' ? { ...book, open: none } : book,
      page = await draw(at, { day: async () => is, book: async () => reads }, knows),
      left = () => leftInEnglish(page.host, ['Corner', 'Made', 'Ayu', 'Flat white', 'ABC123123123', 'PIN', 'Link']);
    expect(left(), `${at} ${knows ?? ''}`).toEqual([]);
    expect(bareDollars(page.host), at).toEqual([]);
    if (at === '' && is?.shop) {
      await page.write('12,30');
      for (const words of ['‹Pagó en efectivo›', '‹Terminar mi turno›']) {
        if (!page.button(words)) continue;
        await page.press(words);
        expect(left(), words).toEqual([]);
        expect(bareDollars(page.host), words).toEqual([]);
      }
    }
    await page.close();
  }
});

// Catches: on a phone in Spanish, the amount of a sale past the padding of its card (#23471). An open column grows with the longest line that may
// not wrap, and pushes the amount beside it out.
it('a long line in the day’s list is cut short before it pushes the amount out of the card', () => {
  const css = readFileSync(path.join(import.meta.dirname, 'till.css'), 'utf8'),
    list = css.split('\n.till-today {')[1]!.split('\n}')[0]!.split('& ul {')[1]!.split('}')[0]!;
  expect(list).toContain('grid-template-columns: minmax(0, 1fr);');
});
it('writes a dollar cash receipt in Spanish with US$ amounts and no bare dollars', () => {
  const sold = inCash(7, '1005', '2000', {
      by: 'Martín',
      refunded: '5',
      refunds: [{ id: id(60), sale: id(7), minor: '5', state: 'done', atMs: now }],
    }),
    text = receiptText(day.shop!, sold, {
      say: SPANISH.say,
      date: SPANISH.date,
      show: (minor) => SPANISH.money(`$${(Number(minor) / 100).toFixed(2)}`),
    });
  expect(text).toContain('COMPROBANTE DE PAGO');
  expect(text).toContain('Cajero: Martín');
  expect(text).toContain('Total: US$\u00a010,05');
  expect(text).toContain('Efectivo recibido: US$\u00a020,00');
  expect(text).toContain('Vuelto: US$\u00a09,95');
  expect(text).toContain('Devuelto: US$\u00a00,05');
  expect(text).toContain('Dinero simulado. No es un pago real.');
  expect(text.match(/(?<!US)\$/g)).toBeNull();
});
