// @vitest-environment happy-dom
/** The shop in rupiah in Indonesian: a shift from the opening to the close, in both languages with the same sums, and every sentence a cashier can meet. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rupiah, typedRupiah, wholeRupiah } from '../base/rupiah.ts';
import { bookFile } from '../live/rooms/shop/file.ts';
import type { Plug } from '../plug.ts';
import type { Book, DrawerDay, Guests, ShopDay, ShopPart, ShopSale } from '../plug/rooms/shop.ts';
import { YourShop } from '../ui/rooms/shop/phone.tsx';
import { receiptText } from '../ui/rooms/shop/receipt.tsx';
import { said } from './app/indonesian/index.ts';
import { choose } from './lang.ts';
import { AROUND, INDONESIAN, RUPIAH, SHARED } from './indonesian.ts';
import { wholeSentences } from './marked.testkit.ts';
import { SENTENCES } from './sentences.ts';
import { ENGLISH } from './speech.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ALL: Readonly<Record<string, string>> = { ...SHARED, ...AROUND, ...RUPIAH },
  NEXT = join(import.meta.dirname, '..'),
  gaps = (words: string): string[] => (words.match(/\{\w+\}/g) ?? []).sort(),
  partial = <T,>(some: Partial<T>): T => some as T;
beforeEach(() => localStorage.clear());
afterEach(() => {
  document.body.replaceChildren();
  choose('en');
});

it('fills in the same on both sides, with the same figures', () => {
  const figures = (words: string): string[] => (words.replaceAll('20.000', '20,000').match(/\d[\d,]*/g) ?? []).sort();
  for (const [english, indonesian] of Object.entries(ALL)) {
    expect(gaps(indonesian), english).toEqual(gaps(english));
    expect(figures(indonesian), english).toEqual(figures(english));
    expect(indonesian.trim(), english).not.toBe('');
  }
});
// Catches: a new sentence of the till that a cashier in Denpasar reads in English.
it('has Indonesian for every sentence that the shop in rupiah can say', () => {
  const shop = join(NEXT, 'ui/rooms/shop'),
    source = [
      ...readdirSync(shop)
        .filter((file) => /\.tsx?$/.test(file) && !/\.(test|feature)\./.test(file))
        .map((file) => join(shop, file)),
      ...[
        'live/rooms/shop/index.ts',
        'live/rooms/shop/file.ts',
        'ui/rooms/till-sound.tsx',
        'ui/glass/hold.tsx',
        'ui/rooms/test-money.tsx',
      ].map((file) => join(NEXT, file)),
    ]
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n'),
    /** Only whoever sells for dollars reads them. */
    dollars = new Set([
      ...Object.keys(SENTENCES.shop).filter((english) => !(english in SHARED)),
      'Your buyer scans one code. The dollars (USDC) land in your wallet.',
      'What for?',
      'Closed',
      'Your dollars',
      // Half of "Cash given back" in the file, which is said whole.
      'given back',
    ]),
    known = [...Object.values(SENTENCES).flatMap((place) => Object.keys(place)), ...Object.keys(RUPIAH)];
  expect(known.filter((english) => source.includes(`'${english}'`) && !(english in ALL) && !dollars.has(english))).toEqual([]);
  // Whatever its engine refuses with.
  const refusals = [...readFileSync(join(NEXT, 'live/rooms/shop/index.ts'), 'utf8').matchAll(/'([A-Z][^'\n]*\s[^'\n]*[.?])'/g)].map(
    ([, one]) => one!,
  );
  expect(refusals.length).toBeGreaterThan(30);
  expect(refusals.filter((one) => INDONESIAN.heard(one) === one && !dollars.has(one))).toEqual([]);
});
it('says what the shop’s service words itself, with its sums in Indonesian', () => {
  const service = (file: string): string => readFileSync(join(NEXT, '../../../../crates/svc-bank/src/automations/bank', file), 'utf8'),
    words = ['refund.rs', 'asks.rs', 'gives.rs', 'cash.rs', 'book.rs', 'staff.rs'].flatMap((file) =>
      [...service(file).matchAll(/"([A-Z][^"\n]* [^"\n]*\.)"/g)].map(([, one]) => one!),
    );
  expect(words.length).toBeGreaterThan(8);
  const left = words
    .map((one) => one.replace('{minutes}', '5').replace('{}', 'Rp 1,250,000'))
    .filter((one) => INDONESIAN.heard(one) === one);
  expect(left.filter((one) => !/cent|drawer first\.$|is open already|^This shift is over|^This PIN and link/.test(one))).toEqual([]);
  expect(INDONESIAN.heard('Only Rp 1,250,000 of this sale can still go back.')).toBe('Sisa yang bisa di-refund hanya Rp 1.250.000.');
});
it('a day on which more went back than came in is minus thousands, and no minus five', () => {
  const shown = INDONESIAN.rupiah(rupiah('-1250000'));
  expect(shown).toBe('Rp −1.250.000');
  expect(INDONESIAN.rupiah(rupiah('-5000'))).toBe('Rp −5.000');
});
it('what the shop says is never said a second time by the words around it', () => {
  expect(Object.values(ALL).filter((one) => said(one.replace(/\{\w+\}/g, 'Rp 45.000')) !== one.replace(/\{\w+\}/g, 'Rp 45.000'))).toEqual(
    [],
  );
});
// Catches: forty-five rupiah for forty-five thousand, or a thousand times as much.
it('reads a typed price as it is written there, and never guesses', () => {
  for (const typed of ['45000', '45.000', '45,000', '45rb', '45 rb', '45RB', '45 ribu', '45k', 'Rp 45.000', 'rp45rb', '45,0rb'])
    expect(wholeRupiah(typed), typed).toBe('45000');
  for (const [typed, is] of [
    ['1,5jt', '1500000'],
    ['1.5 juta', '1500000'],
    ['12,5rb', '12500'],
    ['0,5jt', '500000'],
    ['1.250.000', '1250000'],
    ['999999jt', '999999000000'],
  ] as const)
    expect(wholeRupiah(typed), typed).toBe(is);
  for (const typed of [
    '45,00',
    '45.0',
    '45.000,00',
    '1.500rb',
    '1,500jt',
    '45.00',
    '0',
    '0rb',
    '-45rb',
    '45rbu',
    '4 5',
    '1000000jt',
    '45000,50',
  ])
    expect(wholeRupiah(typed), typed).toBeNull();
});
it('shows what is typed with a dot between thousands, key by key', () => {
  const keys = (typed: string, own?: '.'): string => [...typed].reduce((was, key) => typedRupiah(was + key, was, own), '');
  for (const typed of ['45000', '45.000', '45,000', '45rb', '45k']) {
    expect(keys(typed, '.'), typed).toBe('45.000');
    expect(wholeRupiah(keys(typed)), typed).toBe('45000');
  }
  expect(keys('1250000', '.')).toBe('1.250.000');
  expect(typedRupiah('45.00', '45.000', '.')).toBe('4.500');
  expect(typedRupiah('45,000', '', '.')).toBe('45.000');
  expect(typedRupiah('45000', '')).toBe('45,000');
});

// ---------------------------------------------------------------- a shift
const at = String(new Date().setHours(9, 30, 0, 0)),
  id = (n: number): string => `7b3f2222-30b9-4155-8813-${String(n).padStart(12, '0')}`,
  sale = (n: number, some: Partial<ShopSale> = {}): ShopSale => ({
    id: id(n),
    minor: '45000',
    what: '',
    code: 'x'.repeat(70),
    madeMs: at,
    arrivedMs: null,
    receipt: null,
    by: null,
    split: null,
    closed: false,
    refunded: '0',
    refunds: [],
    ...some,
  }),
  drawer: DrawerDay = {
    openedMs: at,
    openedBy: 'Made',
    float: '200000',
    sales: '2',
    gross: '1250000',
    back: '45000',
    off: '-5000',
    has: '1400000',
    counts: [
      {
        atMs: at,
        by: 'Made',
        counted: '1400000',
        off: '-5000',
        hands: [
          { by: 'Made', minor: '1250000' },
          { by: null, minor: '-45000' },
        ],
      },
    ],
    since: [],
    last: id(1),
  },
  back = { id: id(90), sale: id(3), minor: '20000', state: 'done' as const, atMs: at },
  paid = sale(3, { arrivedMs: at, receipt: id(77), by: 'Made', refunded: '20000', refunds: [back] }),
  cashSale = sale(4, { arrivedMs: at, cash: { given: '50000' }, code: '' }),
  split = { id: id(50), minor: '1250000' },
  day: ShopDay = {
    checked: true,
    nowMs: at,
    shop: { name: 'Kopi Satu', city: 'Ubud', number: 'ID9000000000001' },
    me: null,
    staff: [{ id: id(20), name: 'Made' }],
    held: '1230000',
    sales: [
      paid,
      cashSale,
      sale(5),
      sale(6, { closed: true }),
      sale(7, { arrivedMs: at, receipt: id(78), refunds: [{ ...back, id: id(91), state: 'checking', atMs: null }] }),
      sale(17, {
        arrivedMs: at,
        receipt: id(79),
        refunds: [{ ...back, id: id(92), state: 'checking', atMs: null, onWayMs: String(Date.now()) }],
      }),
      sale(18, { arrivedMs: at, receipt: id(80), refunds: [{ ...back, id: id(93), state: 'checking', atMs: null, onWayMs: '1' }] }),
      sale(8, { split }),
      sale(9, { closed: true, cash: { given: '45000', why: 'The drawer isn’t open. Open it first.' } }),
      sale(10, { arrivedMs: at, cash: { given: '45000', waits: true } }),
    ],
    drawer: { openedMs: at, openedBy: null, last: id(1), countedMs: null },
  },
  cashier: ShopDay = { ...day, me: 'Made', link: id(20), staff: [], held: null },
  manager: ShopDay = { ...cashier, me: 'Ayu', manages: true, staff: day.staff },
  closedDay = { no: '3', closedMs: at, sales: '2', gross: '90000', fee: '0', back: '20000', guests: '4500', net: '65500', cash: drawer },
  book: Book = {
    open: { ...closedDay, no: null, closedMs: null },
    gaps: [],
    days: [{ ...closedDay, by: 'Ayu' }],
    held: '1230000',
    gave: [
      { id: id(94), atMs: at, minor: '20000', cash: true, what: '', by: 'Ayu', asked: 'Made' },
      { id: id(95), atMs: at, minor: '5000', cash: false, what: '', by: null, asked: null },
    ],
  },
  guests: Guests = {
    offer: { on: true, from: '14:00', to: '17:00', zone: '480', most: '1000000', spent: '4500' },
    guests: (['waiting', 'taken', 'none', 'owed'] as const).map((state, n) => ({
      receipt: id(60 + n),
      atMs: String(Date.now() - 1000),
      minor: '45000',
      cost: '4500',
      state,
      takenMs: at,
    })),
  },
  NAMES = ['Kopi Satu', 'Ubud', 'Made', 'Ayu', 'Bahasa Indonesia', 'English', 'QRIS', 'PIN', 'PDF'];
async function draw(where: string, part: Partial<ShopPart> = {}, signedIn = true) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn(),
    none = { is: 'known', value: [], at: 0 } as const,
    engine = partial<ShopPart>({
      owner: { read: () => (signedIn ? 'alex' : null), watch: () => () => {} },
      kept: { read: () => none, watch: () => () => {} },
      day: async () => day,
      book: async () => book,
      guests: async () => guests,
      ...part,
    });
  await act(async () => root.render(<YourShop plug={partial<Plug>({})} at={where} engine={engine} to={to} door={() => {}} />));
  await vi.waitFor(() => expect(host.textContent).not.toBe(''));
  await act(async () => undefined);
  return {
    host,
    to,
    write: (text: string, nth = 0) =>
      act(async () => {
        const field = host.querySelectorAll('input')[nth]!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    press: (words: string) =>
      act(async () => {
        const button = [...host.querySelectorAll('button')].find(
          (one) => one.textContent === words || one.textContent === INDONESIAN.heard(words),
        );
        if (!button) throw new Error(`No "${words}" in: ${host.textContent}`);
        button.click();
      }),
    close: () => act(async () => root.unmount()),
  };
}
/** What is read or read out and stands on no list. */
const KNOWN = Object.values(ALL)
  .sort((a, b) => b.length - a.length)
  .map((one) => new RegExp(`^${one.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}:?$`, 'u'));
function notIndonesian(host: HTMLElement): string[] {
  const words: string[] = [],
    walk = document.createTreeWalker(wholeSentences(host), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) words.push(walk.currentNode.textContent!);
  for (const one of host.querySelectorAll('[aria-label], [placeholder]'))
    for (const name of ['aria-label', 'placeholder']) words.push(one.getAttribute(name) ?? '');
  return words
    .flatMap((text) => (KNOWN.some((one) => one.test(text)) ? [] : text.replace(/^\. /, '').split(' · ')))
    .map((text) => text.trim())
    .filter((text) => {
      const bare = NAMES.reduce((rest, name) => rest.replaceAll(name, ''), text)
        .replace(/\bRp\b|…\w{6}|\d+ (?:Jan|Feb|Mar|Apr|Mei|Jun|Jul|Agu|Sep|Okt|Nov|Des)\b|[\da-f]{8}-[\da-f-]{27}|ID\d+/g, '')
        .replace(/[^\p{L}]/gu, '');
      // A sentence in front of another one that is told after it.
      return (
        bare &&
        !KNOWN.some((one) => one.test(text)) &&
        !text.startsWith('No. struk ') &&
        !text.split(/(?<=\.) /).every((part) => KNOWN.some((one) => one.test(part)))
      );
    });
}
const sums = (host: HTMLElement): string[] => (host.textContent!.match(/Rp [\d.,]*\d/g) ?? []).map((sum) => sum.replace(/[.,]/g, ''));
const nobody = async (): Promise<ShopDay> => ({ ...day, shop: null, sales: [], staff: [], held: null }),
  works = { day: async () => cashier };
const asked = { id: id(31), sale: id(3), minor: '40500', by: 'Made', atMs: at, no: false };
type Step = (page: Awaited<ReturnType<typeof draw>>) => Promise<void>;
it.each<[string, string, Partial<ShopPart>?, Step?]>([
  ['nobody signed in', ''],
  ['opening a shop', '', { day: nobody }],
  ['the till of the owner', ''],
  ['the till with a price', '', {}, (p) => p.write('1250000')],
  ['a price that is none', '', {}, (p) => p.write('45,5')],
  ['the till of a cashier', '', works],
  ['a cashier’s link', `work-${id(21)}`],
  [
    'a wrong PIN',
    `work-${id(21)}`,
    { enter: async () => Promise.reject(new Error('Too many wrong PINs. Try again in 5 min.')) },
    async (p) => {
      await p.write('123456');
      await p.press('Open the till');
      expect(p.host.querySelector('[role="alert"]')).not.toBeNull();
    },
  ],
  ['cashiers', 'cashiers'],
  ['one cashier', 'cashiers', {}, (p) => act(async () => p.host.querySelector<HTMLButtonElement>('.till-staff button')!.click())],
  [
    'somebody who manages',
    'cashiers',
    { day: async () => ({ ...day, staff: [{ id: id(20), name: 'Made', manages: true }] }) },
    (p) => act(async () => p.host.querySelector<HTMLButtonElement>('.till-staff button')!.click()),
  ],
  ['the till of a manager', '', { day: async () => manager }],
  ['a manager’s cashiers', 'cashiers', { day: async () => manager }],
  [
    'a manager who sends somebody home',
    'cashiers',
    { day: async () => manager },
    (p) => act(async () => p.host.querySelector<HTMLButtonElement>('.till-staff button')!.click()),
  ],
  ['a manager without cashiers', 'cashiers', { day: async () => ({ ...manager, staff: [] }) }],
  ['a manager who is asked', id(3), { day: async () => ({ ...manager, asks: [asked] }) }],
  ['a manager who has asked', id(3), { day: async () => ({ ...manager, asks: [{ ...asked, mine: true }] }) }],
  [
    'what a manager gave back',
    id(3),
    { day: async () => ({ ...day, sales: [{ ...paid, refunds: [{ ...back, by: 'Ayu', asked: 'Made' }] }] }) },
  ],
  ['a code that waits', id(5)],
  ['a code nobody can check', id(5), { day: async () => ({ ...day, checked: false }) }],
  ['a code that was cancelled', id(6)],
  ['a sale that was paid', id(3)],
  ['giving money back', id(3), {}, (p) => p.press('Give money back')],
  [
    'too much going back',
    id(3),
    {},
    async (p) => {
      await p.press('Give money back');
      await p.write('90000');
    },
  ],
  ['a cashier who typed too much', id(3), { day: async () => ({ ...cashier, sales: day.sales }) }, (p) => p.press('Ask for a refund')],
  ['a cashier who has asked', id(3), { day: async () => ({ ...cashier, sales: day.sales, asks: [asked] }) }],
  ['a cashier whose owner said yes', id(3), { day: async () => ({ ...cashier, sales: day.sales, asks: [{ ...asked, agreed: true }] }) }],
  ['a cashier who hears no', id(3), { day: async () => ({ ...cashier, sales: day.sales, asks: [{ ...asked, no: true }] }) }],
  ['an owner who is asked', id(3), { day: async () => ({ ...day, asks: [asked] }) }],
  ['a refund that nobody has answered', id(7)],
  ['a refund on its way', id(17)],
  ['a refund that takes long', id(18)],
  ['a sale in cash', id(4)],
  ['cash that isn’t in the book', id(9)],
  ['cash that waits on this phone', id(10)],
  ['a sale that is too old for the list', id(99)],
  ['a split bill', `split-${split.id}-${split.minor}`],
  ['a part that is too much', `split-${split.id}-${split.minor}`, {}, (p) => p.write('9000000')],
  [
    'taking cash',
    '',
    {},
    async (p) => {
      await p.write('45000');
      await p.press('Paid in cash');
      await p.write('100000');
    },
  ],
  [
    'too little cash',
    '',
    {},
    async (p) => {
      await p.write('45000');
      await p.press('Paid in cash');
      await p.write('40000');
    },
  ],
  [
    'opening the drawer',
    '',
    { day: async () => ({ ...day, drawer: null }) },
    async (p) => {
      await p.write('45000');
      await p.press('Paid in cash');
    },
  ],
  [
    'ending a shift that doesn’t fit',
    '',
    { ...works, count: async () => false },
    async (p) => {
      await p.press('End my shift');
      await p.write('1395000');
      await p.press('Count and end my shift');
    },
  ],
  ['the book', 'book', {}, (p) => p.write('1395000')],
  [
    'a book that isn’t explained',
    'book',
    {
      book: async () => ({
        ...book,
        gaps: [
          { receipt: id(1), ours: null, theirs: '45000' },
          { receipt: id(2), ours: '-45000', theirs: null },
          { receipt: id(3), ours: '45000', theirs: '40000' },
          { receipt: id(4), ours: '-45000', theirs: '-50000' },
        ],
      }),
    },
  ],
  ['a book without the partner', 'book', { book: async () => ({ ...book, gaps: null }) }],
  ['a book with a refund on its way', 'book', { book: async () => ({ ...book, going: '45000' }) }],
  ['new guests', 'guests'],
])('%s reads in Indonesian, with the same sums', async (what, where, part = {}, step = async () => {}) => {
  const seen: string[][] = [];
  for (const lang of ['en', 'id'] as const) {
    choose(lang);
    const page = await draw(where, part, what !== 'nobody signed in');
    await step(page);
    if (lang === 'id') {
      expect(notIndonesian(page.host)).toEqual([]);
      expect(page.host.textContent).not.toMatch(/Rp \d+,/);
    }
    seen.push(sums(page.host));
    await page.close();
  }
  expect(seen[1]).toEqual(seen[0]);
});

// Catches: the figure that loses its thousands because a dot stands before them, and a price that is gone with one tap on the language.
it('shows the whole sum in Indonesian, and keeps what was typed when the language changes', async () => {
  choose('en');
  const { host, write, press, close } = await draw('');
  await write('1250000');
  const field = (): string => host.querySelector('input')!.value;
  expect(field()).toBe('1,250,000');
  await press('Bahasa Indonesia');
  await vi.waitFor(() => expect(host.textContent).toContain('Tampilkan QRIS Rp 1.250.000'));
  expect(field()).toBe('1.250.000');
  await press('Bayar tunai');
  expect(host.querySelector('.till-ticket .rk-sum')!.textContent).toBe('Rp 1.250.000');
  await close();
});
it('gives the guest a receipt with the same sums, and nothing of the shop’s own note', () => {
  const words = ({ say, rupiah, date }: typeof ENGLISH) => ({
      say,
      date,
      show: (minor: string) => rupiah(`Rp ${Number(minor).toLocaleString('en')}`),
    }),
    inCash = { ...cashSale, what: 'Meja 4, masih utang', by: 'Made' },
    [en, indonesian] = [ENGLISH, INDONESIAN].map((one) => receiptText(day.shop!, inCash, words(one)));
  expect(en).toContain('Total: Rp 45,000\nCash received: Rp 50,000\nChange: Rp 5,000');
  expect(indonesian).toContain('Total: Rp 45.000\nTunai: Rp 50.000\nKembalian: Rp 5.000');
  expect(en! + indonesian).not.toContain('utang');
  expect(indonesian).toContain('Uang simulasi, bukan uang asli.');
});
it('the day as a file has Indonesian columns and the very same figures', () => {
  const line = {
      back: false,
      madeMs: at,
      bankMs: at,
      receipt: 'r1',
      of: null,
      minor: '45000',
      fee: '0',
      what: 'Kopi',
      by: null,
      day: null,
    },
    [en, indonesian] = [bookFile([line], 'UTC'), bookFile([line], 'UTC', undefined, (one) => INDONESIAN.heard(one))],
    left = (text: string): string => text.replace(/[^\d\n]/g, '');
  expect(left(indonesian!)).toBe(left(en!));
  expect(indonesian).toContain('Tanggal');
  expect(indonesian).not.toMatch(/Gross|Owner|still open|Cashier|Sale|partner/);
});
