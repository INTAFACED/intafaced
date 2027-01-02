// @vitest-environment happy-dom
/** A bill that is being paid while the bank says nothing, in each language of the app. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import type { Said } from '../../../speech/app/says.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { Invoice } from './invoice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const speaks = vi.hoisted(() => ({ said: null as Said | null }));
vi.mock('react/jsx-dev-runtime', async (real) => {
  const { Fragment, jsxDEV } = await real<{ Fragment: symbol; jsxDEV(...all: unknown[]): unknown }>();
  const { propsSaid } = await import('../../../speech/app/says.ts');
  return {
    Fragment,
    jsxDEV: (type: unknown, props: Record<string, unknown>, ...more: unknown[]) =>
      jsxDEV(type, speaks.said ? propsSaid(type, props, speaks.said, Fragment) : props, ...more),
  };
});
const { saidBy } = await import('../../../speech/app/says.ts'),
  { ALL } = await import('../../../speech/app/spanish/all.ts'),
  { said: INDONESIAN } = await import('../../../speech/app/indonesian/index.ts');

const partial = <T,>(some: Partial<T>): T => some as T;
const HOUR = 3_600_000;
const bill = (reference: string, hours: number, more: Partial<BankOrder> = {}): BankOrder => ({
  ...{ id: reference, plan: reference, payee: 'flat', number: '1', reference, minor: '16000', fee: '0', debit: '16000', currency: 'USD' },
  ...{ cadence: 'once', times: '1', stage: 'submitting', fromWallet: true },
  ...{ dueMs: String(Date.now() - hours * HOUR), heardMs: String(Date.now() - hours * HOUR) },
  ...more,
});
/** The page opened by its address. */
async function open(orders: BankOrder[] | null, home: Partial<BankHome> = {}) {
  const bank = partial<BankPart>({
      home: async () =>
        orders && {
          ...{ directory: [], invoices: [], receiving: null, unavailable: true, orders },
          payees: [{ id: 'flat', name: 'Test Apartment', country: 'US', tail: '0001', currency: 'USD' }],
          ...home,
        },
      savedPart: async () => null,
    }),
    plug = partial<House['plug']>({ account: still({ is: 'loading' }), positions: still({ is: 'loading' }) }),
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Invoice id="new" engine={partial<PayPart>({ bank })} back={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  const text = host.textContent,
    box = host.querySelector('textarea');
  act(() => root.unmount());
  host.remove();
  return { text, box };
}

// The page isn't in Indonesian, so whoever reads the app in it gets these sentences in English, whole.
const ENGLISH = {
  again: 'This invoice is being paid. Don’t pay it again.',
  paid: 'You paid on ',
  heard: 'Last answer from the bank: ',
  never: 'The bank hasn’t said anything about this payment yet.',
  none: 'New bills can’t be paid until the bank answers.',
  long: 'This is taking longer than usual. Your money isn’t lost: it arrives in their account, or it comes back to your wallet.',
  spending: 'This is taking longer than usual. If the bank says it wasn’t paid, the money comes back to Spending.',
  unread: 'Your bills can’t be read right now. If you already paid one, don’t pay it again.',
};
const SPANISH: typeof ENGLISH = {
  again: 'Esta factura se está pagando. No la pagues otra vez.',
  paid: 'Pagaste el ',
  heard: 'Última respuesta del banco: ',
  never: 'El banco aún no ha dicho nada sobre este pago.',
  none: 'No se pueden pagar facturas nuevas hasta que el banco responda.',
  long: 'Está tardando más de lo habitual. Tu dinero no se ha perdido: llega a su cuenta o vuelve a tu billetera.',
  spending: 'Está tardando más de lo habitual. Si el banco dice que no se pagó, el dinero vuelve a Gastos.',
  unread: 'Ahora no se pueden leer tus facturas. Si ya pagaste una, no la pagues otra vez.',
};
const all: [string, Said | null, typeof ENGLISH][] = [
  ['English', null, ENGLISH],
  ['Spanish', saidBy(ALL), SPANISH],
  ['Indonesian', INDONESIAN, ENGLISH],
];

// Catches: "Invoice payments are unavailable right now" and nothing else, to somebody whose bill is on its way, who then pays it a second time elsewhere.
it.each(all)('keeps every bill under way on the page while the bank is silent, in %s', async (_, said, words) => {
  speaks.said = said;
  const { text, box } = await open([bill('WATER-9', 1), bill('RENT-1', 1, { heardMs: undefined }), bill('OLD-2', 1, { stage: 'arrived' })]);
  for (const one of [words.again, words.paid, words.heard, words.never, words.none, 'WATER-9', 'RENT-1', '160.00'])
    expect(text).toContain(one);
  expect(text).not.toContain('OLD-2');
  expect(text).not.toContain(words.long);
  expect(box).toBeNull();
});

// Catches: hours of silence without a word about the money, and a promise about Spending that only the bank can keep.
it.each(all)('says after some hours what becomes of the money, in %s', async (_, said, words) => {
  speaks.said = said;
  const { fromWallet: _wallet, ...spending } = bill('GAS-3', 5, { stage: 'accepted' });
  const own = await open([bill('WATER-9', 5)]),
    theirs = await open([spending]);
  expect(own.text).toContain(words.long);
  expect(own.text).not.toContain(words.spending);
  expect(theirs.text).toContain(words.again);
  expect(theirs.text).toContain(words.spending);
  expect(theirs.text).not.toContain(words.long);
  // One that the wallet hasn't signed moved nothing, and one for a later day isn't being paid yet.
  expect((await open([bill('WATER-9', 5, { stage: 'waiting' })])).text).not.toContain(words.long);
  const { fromWallet: _own, ...later } = bill('LATER-4', -48, { stage: 'reserved' });
  expect((await open([later])).text).not.toContain('LATER-4');
});

// Catches: an empty page to somebody who has paid, where not even our own list can be read.
it.each(all)('warns where their bills can’t be read at all, in %s', async (_, said, words) => {
  speaks.said = said;
  expect((await open(null)).text).toContain(words.unread);
});
