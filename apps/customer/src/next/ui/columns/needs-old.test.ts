/** What needs somebody, on Home, while the account behind it can't be read (what a trade could cost is of before then). TEST figures. */
import { expect, it } from 'vitest';
import { still } from '../../base/still.ts';
import type { Danger, Known, Market, Order, Plug, Position } from '../../plug.ts';
import type { Move } from '../../plug/money.ts';
import { needs } from './trail.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const AT = new Date(2026, 11, 24, 14, 30).getTime();
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: AT });
const old = <T>(value: T): Known<T> => ({ is: 'old', value, at: AT });

const market = (base: string) => partial<Market>({ id: `${base}-PERP`, base, kind: 'perp', priceStep: () => '1' }),
  trade = (base: string) => partial<Position>({ market: `${base}-PERP`, side: 'long', size: '1', stop: null, guardsRead: 'known' }),
  bare = (base: string): Danger => ({
    kind: 'no stop',
    market: `${base}-PERP`,
    words: `${base} has no stop.`,
    title: `${base} has no stop`,
    cost: '2090.92',
    when: 'if it falls 50%',
    fix: { do: 'protect', market: `${base}-PERP`, stop: '45000', target: 'keep' },
  }),
  CODE = partial<Move>({
    id: 'm1',
    asset: 'USDC',
    amount: '25',
    needs: partial<NonNullable<Move['needs']>>({ what: 'code' }),
    endedAt: null,
  });

function plugOf(which: 'positions' | 'orders' | 'dangers' | null): Plug {
  const of = <T>(name: string, value: T) => still<T>(name === which ? old(value) : known(value));
  return partial<Plug>({
    markets: still(known([market('BTC'), market('ETH')])),
    positions: of<readonly Position[]>('positions', [trade('BTC'), trade('ETH')]),
    orders: of<readonly Order[]>('orders', []),
    dangers: of<readonly Danger[]>('dangers', [bare('BTC'), { ...bare('BTC'), kind: 'weekend' }, bare('ETH')]),
    holds: still(known([])),
    money: partial<NonNullable<Plug['money']>>({ moves: still(known([CODE])) }),
  });
}

// Catches: "BTC has no stop, could cost $2,090.92" with a ready order beside it, told as of now from what was read before the connection went.
it.each(['positions', 'orders', 'dangers'] as const)(
  'names each trade once, without a cost or a ready order, with %s of before',
  (which) => {
    const of = (all: readonly { id: string }[]) => all.filter((n) => !n.id.includes('m1'));
    const fresh = needs(plugOf(null)),
      then = needs(plugOf(which));
    expect(JSON.stringify(fresh)).toContain('2090.92');
    expect(of(then)).toMatchObject(
      ['BTC', 'ETH'].map((base) => ({
        market: `${base}-PERP`,
        words: `${base}: current risk can’t be confirmed`,
        says: expect.stringMatching(/^Last read .*at 14:30$/),
        cost: null,
        act: 'Look at it',
        page: { k: 'coin' },
      })),
    );
    expect(JSON.stringify(then)).not.toMatch(/2090|45000|no stop"/);
    // a transfer that waits for their code still does, whatever became of the trades
    expect(then.find((n) => n.id.includes('m1'))).toEqual(fresh.find((n) => n.id.includes('m1')));
    expect(then.find((n) => n.id.includes('m1'))).toBeDefined();
  },
);
