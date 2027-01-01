/**
 * What may place orders for this person without asking them each time, because their wallet allowed it: this device, and the stops we set for them.
 * Every device gets a permission of its own, so a lost one can lose it from here.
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
  end(what: Given['what'], session?: string): Promise<Refused | null>;
}
type End = Extract<PersonOrder, { do: 'stop trading for me' }>;
const NO_WALLET = 'No wallet is connected in this browser, so its permissions can’t be read here.';
const NOT_PROVED = 'Your wallet isn’t connected to your account, so its permissions can’t be read here. Your next order connects it.';
const OF: Readonly<Record<Given['what'], Trader['id']>> = { trading: 'app', stops: 'stops' };
const deviceOf = (session: string): string => session.slice(0, session.lastIndexOf('.'));

export function createTraders(deps: { trading: Trading; mine: <T>(work: (get: Get) => Read<T>) => Live<T> }): {
  traders: Live<readonly Trader[]>;
  before(order: PersonOrder): Before | null;
  order(order: PersonOrder): Promise<Answer> | null;
} {
  const { trading } = deps,
    isEnd = (order: PersonOrder): order is End => order.do === 'stop trading for me',
    access = (): Access | null => {
      const now = trading.now.read();
      return 'value' in now ? now.value : null;
    };
  return {
    traders: deps.mine((get) => {
      const now = get(trading.now),
        up = get(trading.up);
      if (up.is === 'unknown') return { missing: 'unread', why: up.why };
      if (!('value' in now)) return LOADING;
      if (!now.value.wallet) return { missing: 'unread', why: NO_WALLET };
      if (!now.value.given) return LOADING;
      if (!now.value.elsewhere) return { missing: 'unread', why: NOT_PROVED };
      return {
        value: [
          ...now.value.given.map(({ what, until, here, uses }) => ({
            id: OF[what],
            device: null,
            signedIn: null,
            ends: until,
            here,
            uses,
          })),
          ...now.value.elsewhere.map(({ session, until, signedIn }) => ({
            id: session,
            device: deviceOf(session),
            signedIn,
            ends: until,
            here: false,
            uses: 0,
          })),
          ...(now.value.others ?? []).map(({ address, name, until }) => ({
            id: address,
            program: name,
            device: null,
            signedIn: null,
            ends: until,
            here: false,
            uses: 0,
          })),
        ],
        at: now.at,
        ...(now.is === 'old' || up.is === 'old' ? { late: true } : {}),
      };
    }),
    before(order) {
      if (!isEnd(order)) return null;
      const { given = null, elsewhere = null, others = null } = access() ?? {},
        one = given?.find(({ what }) => OF[what] === order.id),
        other = elsewhere?.some(({ session }) => session === order.id);
      if (others?.some(({ address }) => address === order.id))
        return {
          refused: null,
          takes: [
            'That program can no longer trade for you until you authorize it there again.',
            'Your open trades and orders stay at the exchange.',
          ],
        };
      // Not read is no "it is over": then the press asks, and says what it found.
      if (given && elsewhere && !one && !other) return { refused: 'It no longer has permission.', takes: [] };
      if (other || (order.id !== 'app' && order.id !== 'stops'))
        return {
          refused: null,
          takes: [
            'That device needs your wallet’s approval before its next order.',
            'Your open trades and orders stay at the exchange.',
          ],
        };
      if (order.id === 'app')
        return {
          refused: null,
          takes: [
            'Your next order needs your wallet’s approval again.',
            'Your open trades and orders stay at the exchange.',
          ],
        };
      return {
        refused: one?.uses ? inUse(one.uses) : null,
        takes: ['You must then set the stop loss on partial fills yourself.', 'Orders already at the exchange stay.'],
      };
    },
    order(order) {
      if (!isEnd(order)) return null;
      const { id } = order,
        [work, words] =
          id === 'stops'
            ? [trading.end('stops'), 'The permission for stop losses and take profits has ended.']
            : id === 'app'
              ? [trading.end('trading'), 'This device can no longer send orders.']
              : [trading.end('trading', id), `That ${id.startsWith('0x') ? 'program' : 'device'} can no longer send orders.`];
      return work.then((no): Answer => (no ? { result: 'refused', code: no.refused, words: no.words } : done(words)));
    },
  };
}
