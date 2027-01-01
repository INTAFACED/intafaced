// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { FromWallet, WalletNow } from '../../../plug/from-wallet.ts';
import type { Fees, Money, Way } from '../../../plug/money.ts';
import type { More, MoreRoom } from '../../../plug/more.ts';
import type { FeesPart } from '../../../plug/rooms/fees.ts';
import type { Group } from '../../../plug/rooms/group.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { FromWallet as FromWalletPart, Leader, Moving, Rest, Trading } from './parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
  UNREAD = { is: 'unknown', why: 'It can’t be read right now.' } as const;
const FEES: Fees = {
  trading: [
    {
      name: 'Futures',
      markets: ['BTC-PERP'],
      now: { exchange: '0.00045', ours: '0.00025' },
      waits: { exchange: '0.00015', ours: '0.00025' },
    },
    { name: 'Selling a coin', markets: ['HYPE'], now: { exchange: '0.0007', ours: '0.001' }, waits: { exchange: '0.0004', ours: '0.001' } },
  ],
  postOnly: '0.0001',
  volume: null,
  next: null,
  agreed: null,
};
const way = (more: Partial<Way>): Way => partial<Way>({ asset: 'USDC', takes: 60, legs: 1, ...more });
const WAYS = [
  way({ id: 'in', from: 'wallet', to: 'trading', fee: '0', network: 'Arbitrum' }),
  way({ id: 'out', from: 'trading', to: 'wallet', fee: '1' }),
  way({ id: 'dark', from: 'trading', to: 'spending', fee: null }),
];
const head = (words: string): JSX.Element => <h2>{words}</h2>;
let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="at"></div>';
  root = createRoot(document.getElementById('at')!);
});
afterEach(() => act(() => root.unmount()));

interface World {
  fees?: Known<Fees>;
  ways?: Known<readonly Way[]>;
  swap?: Known<WalletNow> | null;
  part?: Known<string | null>;
  mine?: Group | null;
  rooms?: readonly string[];
}
async function page({ fees = known(FEES), ways = known(WAYS), swap = null, part = known('0.25'), mine = null, rooms = [] }: World = {}) {
  const engine: FeesPart = { leadersPart: still(part), mine: still(known(mine)) },
    plug = partial<Plug>({
      markets: still(known([])),
      money: partial<Money>({ fees: still(fees), ways: still(ways) }),
      more: partial<More>({ rooms: still(known(rooms.map((name) => partial<MoreRoom>({ name })))) }),
      ...(swap ? { fromWallet: partial<FromWallet>({ here: still(known(true)), now: still(swap) }) } : {}),
    }),
    now = { engine, head },
    all: ReactNode = [Trading, FromWalletPart, Leader, Moving, Rest].map((Part) => <Part key={Part.name} {...now} />);
  await act(async () => root.render(<HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug })}>{all}</HouseIs>));
  const text = (one: Element): string => one.textContent ?? '';
  return {
    rows: [...document.querySelectorAll('tbody tr:not(.fe-kind)')].map((row) => [...row.children].map(text)),
    lines: Object.fromEntries(
      [...document.querySelectorAll('dl > div')].map((one) => [text(one.querySelector('dt')!), text(one.querySelector('dd')!)]),
    ),
    all: text(document.body),
  };
}

// Catches: our part hidden in one sum, a waiting order of a coin with the lower price that only futures have, and a percentage that was rounded.
it('sets the exchange’s part and ours apart, for each kind of order', async () => {
  const { rows } = await page();
  expect(rows).toEqual([
    ['Fills at once', '0.045%', '0.025%', '0.07%', '$0.70'],
    ['Waits', '0.015%', '0.025%', '0.04%', '$0.40'],
    ['Post only', '0.015%', '0.015%', '0.03%', '$0.30'],
    ['Fills at once', '0.07%', '0.1%', '0.17%', '$1.70'],
    ['Waits', '0.04%', '0.1%', '0.14%', '$1.40'],
  ]);
});

// Catches: futures of two prices with a coin between them, so that somebody reads the wrong line as theirs.
it('keeps every kind of futures together', async () => {
  const gold = { ...FEES.trading[0]!, markets: ['GOLD-PERP'] },
    { all } = await page({ fees: known({ ...FEES, trading: [...FEES.trading, gold] }) });
  expect(all.lastIndexOf('Futures')).toBeLessThan(all.indexOf('Selling a coin'));
});

// Catches: a fee that nobody could read and that stands there as free.
it('says what can’t be read, and never that it is nothing', async () => {
  const { rows, lines, all } = await page({ fees: UNREAD, swap: UNREAD, part: UNREAD });
  expect(rows).toEqual([]);
  expect(all.split('It can’t be read right now.').length - 1).toBe(3);
  expect(all).not.toMatch(/\b0%/);
  expect(lines['Trading to spending60 s']).toBe('not known');
  expect(lines['Trading to your wallet60 s']).toBe('$1.00');
  expect(lines['Your wallet to trading60 s']).toBe('network’s');
});

// Catches: a price that was written into the page: the setting changes, and the page goes on saying the old one.
it('follows the price that the service says', async () => {
  const at = async (fee: string): Promise<string | undefined> =>
    Object.entries((await page({ swap: known(partial<WalletNow>({ fee })) })).lines).find(([name]) => name.startsWith('INTAFACED'))?.[1];
  expect(await at('0.0002')).toBe('0.02%');
  expect(await at('0.003')).toBe('0.3%');
});

it('shows no leader’s part where the owner set none, and what was agreed to whoever is in a group', async () => {
  expect((await page({ part: known(null) })).all).not.toContain('Trading group');
  const cost = { exchange: '0.00045', leader: '0.0000625', ours: '0.0001875', alone: '0.00025', most: '0.001' };
  const { lines } = await page({ mine: partial<Group>({ name: 'Night desk', cost }) });
  expect(lines).toMatchObject({ Leader: '0.00625%', INTAFACED: '0.01875%', Exchange: '0.045%' });
  expect(lines['Leader’s usual partOf INTAFACED’s fee on a member’s trade. Some leaders agreed another one.']).toBe('25%');
});

it('names only the parts of the app that run', async () => {
  const { all } = await page({ rooms: ['pay'] });
  expect(all).toContain('Paying a person');
  expect(all).not.toContain('savings');
});

// Catches: a visitor who is told only to sign in, and the one fee that is known taken for all there is.
it('says what leaving the exchange costs while somebody’s own ways can’t be read', async () => {
  const { lines } = await page({ fees: known({ ...FEES, leaving: '1' }), ways: UNREAD });
  expect(lines).toMatchObject({ 'Trading to your wallet': '$1.00', 'Every other way': 'Shown in your account' });
  expect((await page({ fees: known({ ...FEES, leaving: '1' }) })).lines).not.toHaveProperty('Every other way');
});
