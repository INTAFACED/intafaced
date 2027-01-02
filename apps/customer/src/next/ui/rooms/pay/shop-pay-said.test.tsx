// @vitest-environment happy-dom
/** Everything a guest reads at the till, in Spanish and in Indonesian: from the code to every end, and no sentence of it left in English. */
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Plug } from '../../../plug.ts';
import type { BankOrder, BankPart, TillShop } from '../../../plug/rooms/bank.ts';
import type { PayNow } from '../../../plug/pay.ts';
import type { PayPart, ShopCode } from '../../../plug/rooms/pay.ts';
import type { Said } from '../../../speech/app/says.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { keepsLeft } from './left-open.testkit.ts';

const now = vi.hoisted(() => ({ said: null as Said | null }));
vi.mock('react/jsx-dev-runtime', async (real) => {
  const { Fragment, jsxDEV } = await real<{ Fragment: symbol; jsxDEV(...all: unknown[]): unknown }>(),
    { propsSaid } = await import('../../../speech/app/says.ts');
  return {
    Fragment,
    jsxDEV: (type: unknown, props: Record<string, unknown>, ...more: unknown[]) =>
      jsxDEV(type, now.said ? propsSaid(type, props, now.said, Fragment) : props, ...more),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { ShopPay, scan } = await import('./shop-pay.tsx'),
  { saidBy } = await import('../../../speech/app/says.ts'),
  { ALL } = await import('../../../speech/app/spanish/all.ts'),
  { said: indonesian } = await import('../../../speech/app/indonesian/index.ts');
const partial = <T,>(some: Partial<T>): T => some as T;
const HOUR = 3_600_000;
const shop: TillShop = {
  ...{ payee: 'p', name: 'Kopi Satu', city: 'Jakarta', tail: '0001', minor: '45000', charge: null, asksTip: false, once: true },
  ...{ usual: null, taken: false, closed: false, paid: null },
};
const price =
  (more: object): BankPart['quote'] =>
  async (payee, minor) => ({
    ...{ payee, minor, currency: 'IDR', debit: '243', fee: '0' },
    preview: {
      ...{ atMs: '1', perDollar: '18522', dayLeft: '5000', nowLeft: '1000', ours: '0', straight: true },
      ...more,
    },
  });
async function reads(bank: Partial<BankPart>, id?: string, has: Partial<PayNow> = { most: '100' }): Promise<readonly string[]> {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    plug = partial<Plug>({
      account: still({ is: 'loading' }),
      positions: still({ is: 'loading' }),
      person: partial<NonNullable<Plug['person']>>({ standing: still({ is: 'unknown', why: '' }) }),
      pay: partial<NonNullable<Plug['pay']>>({ now: still({ is: 'known', at: 1, value: partial<PayNow>({ saved: '0', ...has }) }) }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug })}>
        <ShopPay
          engine={partial<PayPart>({
            leftOpen: keepsLeft(),
            bank: partial<BankPart>({ shopsOpen: async () => true, shopCodes: async () => [], shopOffers: async () => [], ...bank }),
            abroad: partial<PayPart['abroad']>({ codes: async () => [], lately: async () => ({ paid: [], lost: false }) }),
            scan: () => partial<ShopCode>({ scheme: 'QRIS', currency: 'IDR' }),
          })}
          id={id}
          to={() => undefined}
          bring={() => undefined}
          hold={({ off, go, words }) => (
            <button type="button" disabled={off} onClick={go}>
              {words}
            </button>
          )}
        />
      </HouseIs.Provider>,
    ),
  );
  await act(async () => undefined);
  const text: string[] = [],
    walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) text.push(walker.currentNode.textContent ?? '');
  await act(async () => root.unmount());
  host.remove();
  return text;
}
const ends: readonly (readonly [BankOrder['stage'], Partial<BankOrder>])[] = [
  ['waiting', {}],
  ['submitting', {}],
  ['waiting', { inDoubt: true }],
  ['submitting', { inDoubt: true }],
  ['review', {}],
  ['arrived', {}],
  ['returning', {}],
  ['returning', { backByMs: String(Date.now() + HOUR) }],
  ['returning', { backByMs: String(Date.now() - HOUR) }],
  ['returning', { backByMs: String(Date.now() + HOUR), arrivedMs: '1798776001000' }],
  ['returned', {}],
  ['returned', { arrivedMs: '1798776001000' }],
  ['arrived', { theirs: '0' }],
  ['arrived', { theirs: '4' }],
  ['arrived', { theirs: '4', ours: '2', straight: undefined }],
  ['arrived', { theirs: '4', ours: '2', straight: undefined, fromWallet: undefined }],
  ['arrived', { theirs: '4', backCents: '243' }],
  ['arrived', { theirs: '4', backCents: '81' }],
  ['returned', { theirs: '4' }],
  ['returned', { theirs: '4', arrivedMs: '1798776001000' }],
  ['kept', {}],
  ['cancelled', {}],
];
const order = ([stage, more]: (typeof ends)[number]): BankOrder => ({
  ...{ id: 'o', plan: 'o', payee: 'p', shop: shop.name, minor: '45000', currency: 'IDR', debit: '243', fee: '0', ours: '0' },
  ...{ cadence: 'once', times: '1', number: '1', dueMs: '1798776000000', fromWallet: true, straight: true, stage, ...more },
});
/** Every state of the screen, each as the texts that stand in it. */
async function everything(said: Said | null): Promise<(readonly string[])[]> {
  const all: (readonly string[])[] = [];
  now.said = said;
  try {
    scan(null);
    all.push(await reads({}));
    for (const [more, has] of [
      [{}, undefined],
      [{}, { most: '1' }],
      [{ theirs: '4' }, undefined],
      [{ theirs: '4', ours: '2' }, undefined],
      [{ notNow: true }, undefined],
      [{ notNow: true, why: 'rate' }, undefined],
      [{ notNow: true, why: 'guest' }, undefined],
    ] as const) {
      scan('a code');
      all.push(await reads({ shop: async () => shop, quote: price(more) }, undefined, has));
    }
    for (const one of [null, { ...shop, taken: true }, { ...shop, closed: true }, { ...shop, usual: '0002' }]) {
      scan('a code');
      all.push(await reads({ shop: async () => one }));
    }
    for (const end of ends) all.push(await reads({ orders: async () => [order(end)] }, 'o'));
  } finally {
    now.said = null;
    scan(null);
  }
  return all;
}
/** It is called the same in Indonesian. */
const JANUARY = /^\d+ Jan, [\d:]+$/;
/** The figures of a text, whichever sign stands between its thousands. */
const figures = (text: readonly string[]): string =>
  (text.join(' ').match(/\d[\d.,:]*\d|\d/g) ?? []).map((one) => one.replace(/[.,]/g, '')).join(' ');
// Catches: a guest who reads half a page in a language that isn't theirs, above all where their dollars are.
it.each([
  ['Spanish', saidBy(ALL), 'Tus dólares van directo al socio'],
  ['Indonesian', indonesian, 'Dolar Anda langsung ke mitra'],
] as const)('says all of it in %s, with the same figures', async (_, said, straight) => {
  const [english, all] = [await everything(null), await everything(said)],
    was = new Set(english.flat()),
    same = all
      .flat()
      .filter((text) => was.has(text) && /\p{L}{3}/u.test(text) && ![shop.name, shop.city].includes(text) && !JANUARY.test(text));
  expect([...new Set(same)]).toEqual([]);
  expect(all[1]!.join(' ')).toContain(straight);
  expect(all.map((text) => figures(text).split(' ').sort())).toEqual(english.map((text) => figures(text).split(' ').sort()));
});
