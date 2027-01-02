// @vitest-environment happy-dom
import { act, type ComponentProps, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Plug } from '../../../plug.ts';
import type { CardPart, HeldCards, PocketCard, WalletCardView } from '../../../plug/rooms/card.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs } from '../../columns/kit.tsx';
import type { ScreenProps } from '../screen.ts';
import { AtShop } from '../pay/parts.tsx';
import { Card } from './laptop.tsx';
import { CardPhone } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(of: Partial<T>): T => of as T;
const everyday: PocketCard = {
  ...{ id: 'c-1', panTail: '4821', status: 'active', perAuthorizationLimit: '100', assetId: 'USDC', purpose: 'Everyday' },
  ...{ designId: null, replacesCardId: null, replacedByCardId: null },
};
const held: HeldCards = {
  ...{ owner: '0x1', chainId: 1, token: '0x2', guard: '0x3', time: '1', cards: [], leave: null },
  lent: [
    partial<HeldCards['lent'][number]>({
      id: '0xbeef',
      name: 'Kitchen',
      state: 'ready',
      of: 'ada',
      limit: '20',
      left: '12.75',
      purchases: [],
    }),
  ],
  asks: [
    partial<HeldCards['asks'][number]>({
      id: 'a-1',
      who: 'rio',
      amount: '50',
      payee: 'Warung',
      title: '',
      name: 'Trip',
      until: '2027-01-02T10:05:00Z',
    }),
  ],
};
const engine = partial<CardPart>({
  owner: { read: () => 'u-1', watch: () => () => undefined } as CardPart['owner'],
  list: async () => [everyday],
  report: async () => ({ available: '40', spending: '40', held: '0', limit: '100', why: '', notices: [] }),
  tillReady: async () => false,
  finish: async () => null,
  walletCard: partial<NonNullable<CardPart['walletCard']>>({ first: true }),
  moreCards: partial<NonNullable<CardPart['moreCards']>>({ read: async () => held, signed: () => false }),
});

// Catches: a payment that waits for their yes, or a card somebody gave them, that only stands behind "Wallet card" for whoever has a Spending card too.
it.each<[string, ComponentType<ScreenProps<CardPart>>]>([
  ['laptop', Card],
  ['phone', CardPhone],
])('beside a Spending card the first page has the question and the card shared with them: %s', async (_, Room) => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    plug = partial<Plug>({}),
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave: vi.fn(), open: vi.fn() });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <Room plug={plug} engine={engine} at="" to={vi.fn()} door={vi.fn()} />
      </HouseIs.Provider>,
    ),
  );
  await act(async () => undefined);
  expect(host.textContent).toContain('4821');
  expect(host.querySelector('[aria-label="Waiting for your answer"]')?.textContent).toContain('@rio asks for $50.00');
  expect(host.querySelector('[aria-label="Cards shared with you"]')?.textContent).toContain('Kitchen');
  await act(async () => root.unmount());
  host.remove();
});

// Catches: Card opening on an empty Spending with "Add money", after the person's dollars went home into their own wallet.
it.each<[string, ComponentType<ScreenProps<CardPart>>]>([
  ['laptop', Card],
  ['phone', CardPhone],
])('opens on the wallet card once nothing lies in Spending, and the old card is one press away: %s', async (_, Room) => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    plug = partial<Plug>({}),
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave: vi.fn(), open: vi.fn() }),
    to = vi.fn(),
    empty: CardPart = {
      ...engine,
      report: async () => ({ available: '0', spending: '0', held: '0', limit: '100', why: '', notices: [] }),
      walletCard: partial<NonNullable<CardPart['walletCard']>>({
        first: true,
        read: async () => partial<WalletCardView>({ cardId: '0xabcd', current: null, pending: false }),
      }),
    },
    show = async (at: string) => {
      await act(async () =>
        root.render(
          <HouseIs.Provider value={house}>
            <Room plug={plug} engine={empty} at={at} to={to} door={vi.fn()} />
          </HouseIs.Provider>,
        ),
      );
      await act(async () => undefined);
    };
  await show('');
  expect(host.textContent).toContain('Create wallet card');
  expect(host.textContent).not.toContain('Spending');
  expect(host.textContent).toContain('Other cards');
  const other = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('4821'))!;
  expect(other.textContent).toContain('Everyday');
  await act(async () => other.click());
  expect(to).toHaveBeenLastCalledWith('c-1');
  await show('c-1');
  expect(host.textContent).toContain('No money in Spending. Your wallet card pays from your wallet.');
  expect([...host.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Add money');
  await act(async () => root.unmount());
  host.remove();
});

// Catches: Pay offering the old card with $0.00 to somebody whose dollars lie in their own wallet, while Card opens on the wallet card.
it.each([
  ['0', null, 'Create a card to pay from your wallet.', false],
  ['0', { frozen: false }, 'Pay from your wallet.', false],
  ['40', null, '$40.00 available', true],
] as const)('Pay shows the card that the Card room opens on: $%s in Spending', async (spending, current, says, old) => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug: partial<Plug>({}), leave: vi.fn() }),
    card: CardPart = {
      ...engine,
      report: async () => ({ available: spending, spending, held: '0', limit: '100', why: '', notices: [] }),
      walletCard: partial<NonNullable<CardPart['walletCard']>>({
        first: true,
        read: async () => partial<WalletCardView>({ cardId: '0xabcd', current: current as WalletCardView['current'], pending: false }),
      }),
    };
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <AtShop engine={partial<PayPart>({ card })} />
      </HouseIs.Provider>,
    ),
  );
  for (let i = 0; i < 3; i++) await act(async () => undefined);
  expect(host.textContent).toContain(says);
  expect(host.textContent?.includes('4821')).toBe(old);
  await act(async () => root.unmount());
  host.remove();
});
