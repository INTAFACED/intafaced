// @vitest-environment happy-dom
/** What a cashier is called stands on every page of both shops as the owner typed it, whatever the language: "Made" is an everyday Balinese name. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Plug } from '../../../plug.ts';
import type { BookDay, DrawerDay, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import type { Said } from '../../../speech/app/says.ts';
import { choose } from '../../../speech/lang.ts';
import { Speaks } from '../../../speech/speaks.tsx';
import { Pane } from '../../glass/pool.tsx';
import { YourShop } from './laptop.tsx';
import { InDollars } from './money.tsx';
import { ShopRoom } from './shop.tsx';

// Every element goes through the language of the whole app, as it does in the build.
const voice = vi.hoisted(() => ({ now: null as unknown }));
vi.mock('react/jsx-dev-runtime', async (real) => {
  const { Fragment, jsxDEV } = await real<{ Fragment: symbol; jsxDEV(...all: unknown[]): unknown }>(),
    { propsSaid } = await import('../../../speech/app/says.ts');
  return {
    Fragment,
    jsxDEV: (type: unknown, props: Record<string, unknown>, ...more: unknown[]) =>
      jsxDEV(type, voice.now ? propsSaid(type, props, voice.now as Said, Fragment) : props, ...more),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { said: spanish } = await import('../../../speech/app/spanish/said.ts'),
  { speakSpanish, speakEnglish } = await import('../../../speech/app/spanish/index.ts'),
  { said: indonesian, speakIndonesian } = await import('../../../speech/app/indonesian/index.ts');
// In a browser every node has the one setter that React writes a lone text through, and the app listens there. Here an element has one of its own.
const ofNode = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!,
  ofElement = Object.getOwnPropertyDescriptor(Element.prototype, 'textContent')!,
  whose = (one: unknown): PropertyDescriptor => (one instanceof Element ? ofElement : ofNode);
Reflect.deleteProperty(Element.prototype, 'textContent');
Object.defineProperty(Node.prototype, 'textContent', {
  ...ofNode,
  get(this: unknown) {
    return whose(this).get!.call(this) as unknown;
  },
  set(this: unknown, text: unknown) {
    whose(this).set!.call(this, text);
  },
});
/** As the app does it: each element, and what React writes straight into one. */
function speak(lang: 'es' | 'id'): void {
  voice.now = lang === 'es' ? spanish : indonesian;
  (lang === 'es' ? speakSpanish : speakIndonesian)();
  choose(lang);
}

const partial = <T,>(fields: Partial<T>): T => fields as T,
  id = (n: number): string => `7b3f2222-30b9-4155-8813-${String(n).padStart(12, '0')}`,
  now = String(Date.now());
type Of = { readonly at: string; readonly me?: string; readonly manages?: true; readonly open?: string };
/** Every page that names a cashier. */
const pages = (name: string): readonly Of[] => [
  { at: '' },
  { at: '', me: name },
  { at: id(1) },
  { at: id(2) },
  { at: id(3) },
  { at: 'cashiers' },
  { at: 'cashiers', open: name },
  { at: 'book' },
  { at: id(3), me: 'Ayu', manages: true },
  { at: 'cashiers', me: 'Ayu', manages: true, open: name },
  { at: 'book', me: 'Ayu', manages: true },
];
function engineOf(name: string, me: string | null, manages: boolean): ShopPart {
  const sale: ShopSale = {
      id: id(1),
      minor: '4500',
      what: 'Two coffees',
      code: '000201010212' + 'x'.repeat(60),
      madeMs: now,
      arrivedMs: now,
      receipt: null,
      by: name,
      split: null,
      closed: false,
      refunded: '5',
      refunds: [{ id: id(6), sale: id(1), minor: '5', state: 'done', atMs: now, by: name, asked: name }],
    },
    gave = { id: id(6), atMs: now, minor: '5', cash: true, what: '', by: name, asked: name },
    drawer: DrawerDay = {
      openedMs: now,
      openedBy: name,
      float: '20000',
      sales: '1',
      gross: '9000',
      back: '0',
      off: '-500',
      has: '28500',
      counts: [
        { atMs: now, by: name, counted: '28500', off: '-500', hands: [{ by: name, minor: '6500' }] },
        {
          atMs: now,
          by: name,
          counted: '28500',
          off: '-500',
          hands: [
            { by: name, minor: '6500' },
            { by: null, minor: '-1500' },
            { by: name, minor: '-1500' },
          ],
        },
      ],
      since: [{ by: name, minor: '-1500' }],
      last: id(9),
    },
    none = { is: 'known', value: [], at: 0 } as const,
    open: BookDay = { no: null, closedMs: null, sales: '1', gross: '9750', fee: '0', back: '0', net: '9750', cash: drawer };
  return partial<ShopPart>({
    owner: { read: () => 'alex', watch: () => () => {} },
    kept: { read: () => none, watch: () => () => {} },
    guests: async () => ({ offer: null, guests: [] }),
    book: async () => ({ open, gaps: [], days: [{ ...open, no: '1', closedMs: now, by: name }], gave: [gave] }),
    day: async () => ({
      checked: true,
      shop: { name: 'Kopi Satu', city: 'Ubud', number: 'ID9000000000001' },
      me,
      manages,
      staff: [{ id: id(5), name }],
      sales: [sale, { ...sale, id: id(2), cash: { given: '5000' } }, { ...sale, id: id(3) }],
      asks: [{ id: id(4), sale: id(3), minor: '1500', by: name, atMs: now, no: false }],
      drawer: { openedMs: now, openedBy: name, last: id(9), countedMs: null },
    }),
  });
}
const InUsd = (props: Parameters<typeof YourShop>[0]): JSX.Element => (
  <Speaks>
    <InDollars value>
      <ShopRoom {...props} pane={Pane} />
    </InDollars>
  </Speaks>
);
/** Each text of the page and each name that is read out. */
async function read(Room: typeof YourShop, name: string, { at, me, manages, open }: Of): Promise<readonly string[]> {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  await act(async () =>
    root.render(<Room plug={partial<Plug>({})} at={at} engine={engineOf(name, me ?? null, !!manages)} to={() => {}} door={() => {}} />),
  );
  // What loads with the language.
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector('.till button')).toBeTruthy();
  });
  if (open) await act(async () => host.querySelector<HTMLButtonElement>('.till-staff button')!.click());
  if (at === 'book')
    await act(async () => {
      const field = host.querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '100');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const all = [
    ...[...host.querySelectorAll('h2, p, li, dt, button, b, small')].map((one) => one.textContent!),
    ...[...host.querySelectorAll('[aria-label], [placeholder]')].map(
      (one) => `${one.getAttribute('aria-label') ?? ''} ${one.getAttribute('placeholder') ?? ''}`,
    ),
  ];
  await act(async () => root.unmount());
  host.remove();
  return all;
}
afterEach(() => {
  voice.now = null;
  speakEnglish();
  choose('en');
  document.body.replaceChildren();
});

/** A name that is a word in no language, so each page is said around it as it should be. */
const NOBODY = 'Zzyqo';
const SHOPS = [
  ['rupiah', YourShop],
  ['dollars', InUsd],
] as const;
// Catches: a cashier called Made who is "Creado" on a sale, and one called Close who is "Tutup".
it.each(SHOPS.flatMap(([shop, Room]) => (['es', 'id'] as const).map((lang) => [shop, lang, Room] as const)))(
  'the shop in %s keeps a cashier’s name in %s',
  async (_, lang, Room) => {
    speak(lang);
    for (const [nth, of] of pages(NOBODY).entries()) {
      const plain = await read(Room, NOBODY, of);
      expect(plain.join('\n'), JSON.stringify(of)).toContain(NOBODY);
      for (const name of ['Made', 'Open', 'Close', 'Sale', 'Made Cash'])
        expect(await read(Room, name, pages(name)[nth]!), `${name} ${JSON.stringify(of)}`).toEqual(
          plain.map((one) => one.replaceAll(NOBODY, name)),
        );
    }
  },
);
// Catches: the example in the empty field for a name, which was "Creado" too.
it('shows an example that is a name', async () => {
  speak('es');
  expect((await read(YourShop, NOBODY, { at: 'cashiers' })).map((one) => one.trim())).toContain('Made');
  expect((await read(InUsd, NOBODY, { at: 'cashiers' })).map((one) => one.trim())).toContain('Martín');
});
// Catches: "Desde 05:46: Made took Rp 6,500", half in Spanish because more than one had the drawer.
it('says whole who had the drawer, however many they were', async () => {
  speak('es');
  const book = (await read(YourShop, 'Made', { at: 'book' })).join('\n');
  expect(book).toMatch(/Desde las \d\d:\d\d: Made cobró Rp 6,500, devolviste Rp 1,500, Made devolvió Rp 1,500/);
  expect(book).not.toMatch(/took|gave back/);
});
