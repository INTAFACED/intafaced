/**
 * What may place orders for this person without asking them each time, because their wallet allowed it: this device, and the stops we set for them.
 * Every device gets a permission of its own, and the service names only the one of the device that asks.
 * Neither can take money out. The exchange keeps both, so it is asked, and what it hasn't answered is never told as "nobody".
 */
import type { Known, Live, Refused } from '../../plug';
import type { Answer, Before, PersonOrder, Trader } from '../../plug/person';
import { inUse, type Access, type Given } from '../access';
import { LOADING, type Answer as Read, type Get, type Store } from '../store';
import { done } from './parts';

export interface Trading {
  readonly now: Store<Known<Access>>;
  /** Whether the exchange is reachable at all: without it `now` stays unanswered. */
  readonly up: Store<Known<unknown>>;
  end(what: Given['what']): Promise<Refused | null>;
}
type End = Extract<PersonOrder, { do: 'stop trading for me' }>;
const NO_WALLET = 'No wallet is connected in this browser, so what it allowed can’t be seen here.';
const OF: Readonly<Record<Given['what'], Trader['id']>> = { trading: 'app', stops: 'stops' };

export function createTraders(deps: { trading: Trading; mine: <T>(work: (get: Get) => Read<T>) => Live<T> }): {
  traders: Live<readonly Trader[]>;
  before(order: PersonOrder): Before | null;
  order(order: PersonOrder): Promise<Answer> | null;
} {
  const { trading } = deps,
    isEnd = (order: PersonOrder): order is End => order.do === 'stop trading for me',
    given = (): readonly Given[] | null => {
      const now = trading.now.read();
      return 'value' in now ? now.value.given : null;
    };
  return {
    traders: deps.mine((get) => {
      const now = get(trading.now),
        up = get(trading.up);
      if (up.is === 'unknown') return { missing: 'unread', why: up.why };
      if (!('value' in now)) return LOADING;
      if (!now.value.wallet) return { missing: 'unread', why: NO_WALLET };
      if (!now.value.given) return LOADING;
      return {
        value: now.value.given.map(({ what, until, here, uses }) => ({ id: OF[what], ends: until, here, uses })),
        at: now.at,
        ...(now.is === 'old' || up.is === 'old' ? { late: true } : {}),
      };
    }),
    before(order) {
      if (!isEnd(order)) return null;
      const all = given(),
        one = all?.find(({ what }) => OF[what] === order.id);
      // Not read is no "it is over": then the press asks, and says what it found.
      if (all && !one) return { refused: 'It has no permission any more.', takes: [] };
      if (order.id === 'app')
        return {
          refused: null,
          takes: [
            'The next order asks your wallet for the permission again.',
            'Your open trades stay, and so do the orders and stops that lie on the exchange.',
          ],
        };
      return {
        refused: one?.uses ? inUse(one.uses) : null,
        takes: ['An order that fills in parts then gets its stop only from you.', 'Stops that lie on the exchange stay.'],
      };
    },
    order(order) {
      if (!isEnd(order)) return null;
      return trading
        .end(order.id === 'app' ? 'trading' : 'stops')
        .then((no): Answer =>
          no
            ? { result: 'refused', code: no.refused, words: no.words }
            : done(order.id === 'app' ? 'This device can’t send orders any more.' : 'The stops’ permission has ended.'),
        );
    },
  };
}
