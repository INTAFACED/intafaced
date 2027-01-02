// @vitest-environment happy-dom
/** A card of the Money room says one amount for the same dollars: in its heading and in the lines under it. TEST amounts. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Holding, Known, Live, Plug } from '../../plug.ts';
import type { Money, Place } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Plan } from './money-form.tsx';
import { Picture } from './money-picture.tsx';

vi.mock('./money-routes.tsx', () => ({ Routes: () => null }));
vi.mock('./home.tsx', () => ({ Offers: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function told<T>(first: Known<T>) {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (all.add(f), () => void all.delete(f)),
    /** `quietly`: whoever watches hears nothing of it yet. */
    say(next: Known<T>, quietly = false) {
      now = next;
      if (!quietly) for (const f of [...all]) f();
    },
  } satisfies Live<T> & { say(next: Known<T>, quietly?: boolean): void };
}
const lies = (asset: string, value: string, where: Holding['where'] = 'wallet'): Holding =>
  ({ asset, name: asset, amount: value, price: '1', value, cents: value, change24h: null, where, day: null }) as never;
const place = (where: Place['where'], value: string, read: Place['read'] = 'known'): Place =>
  ({ where, value, read, keptBy: 'Only you', stuck: [], mayLeave: value }) as never;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });

async function room() {
  const last = [lies('USDC', '10000', 'trading'), lies('USDC', '1000')];
  const places = told<readonly Place[]>({ is: 'loading' });
  const holdings = told<readonly Holding[]>({ is: 'loading' });
  const seen = told<readonly Holding[]>({ is: 'old', value: last, at: 0 });
  const never: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
  const rest = Object.fromEntries(['account', 'positions', 'orders', 'markets', 'quotes', 'access'].map((name) => [name, never]));
  const plug = {
    ...rest,
    change: () => never,
    quote: () => never,
    worth: () => never,
    holdings,
    seen: { account: told({ is: 'loading' }), holdings: seen },
    money: { places, ways: told(known([])) } as Partial<Money>,
  } as Partial<Plug> as Plug;
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={{ plug, open: () => undefined } as Partial<House> as House}>
        <Picture plan={{ from: 'trading', to: 'wallet' } as Partial<Plan> as Plan} to={null} pour={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  const card = (name: string) => {
    const one = [...box.querySelectorAll('.vessel')].find((e) => e.getAttribute('aria-label') === name);
    const lines = [...(one?.querySelectorAll('.v-coin') ?? [])].map(
      (e) => `${e.querySelector('.name')?.textContent} ${[...e.querySelectorAll('.n')].at(-2)?.textContent}`,
    );
    return [one?.querySelector('.v-head strong')?.textContent, ...lines];
  };
  return { places, holdings, seen, last, card, end: () => act(async () => (root.unmount(), box.remove())) };
}

// Catches: "Your wallet $735.07" over "Dollars $1,000.00", as long as trading was silent: the lines were the last visit's, the heading was of now.
test('the lines of a card are of now as soon as its heading is, also while trading is silent', async () => {
  const { places, holdings, seen, last, card, end } = await room();
  // nothing was read: what they saw last stands, and no heading says another amount
  expect(card('Your wallet').slice(1)).toEqual(['Dollars $1,000.00']);
  await act(async () => {
    holdings.say(known([lies('USDC', '732.16'), lies('ETH', '2.91')]));
    seen.say({ is: 'old', value: last, at: 0 });
    places.say(known([place('trading', '0', 'unknown'), place('wallet', '735.07')]));
  });
  expect(card('Your wallet')).toEqual(['$735.07', 'Dollars $732.16', 'ETH $2.91']);
  // nor does an old amount stand under "Not read"
  expect(card('Trading')).toEqual(['Not read']);
  await end();
});
test('no line stays behind when its card is drawn anew', async () => {
  const { places, holdings, seen, card, end } = await room();
  const first = known([lies('USDC', '1000')]);
  await act(async () => {
    holdings.say(first);
    seen.say(first);
    places.say(known([place('wallet', '1000')]));
  });
  expect(card('Your wallet')).toEqual(['$1,000.00', 'Dollars $1,000.00']);
  const next = known([lies('USDC', '732.16')]);
  await act(async () => {
    holdings.say(next, true);
    seen.say(next, true);
    places.say(known([place('wallet', '732.16')]));
  });
  expect(card('Your wallet')).toEqual(['$732.16', 'Dollars $732.16']);
  await end();
});
