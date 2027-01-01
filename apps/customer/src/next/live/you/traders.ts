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
const NO_WALLET = 'No wallet is connected in this browser, so what it allowed can’t be seen here.';
const NOT_PROVED = 'Your wallet isn’t connected to your account now, so what it allowed can’t be seen here. The next order connects it.';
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
            'That program can’t trade for you any more, until you allow it again there.',
            'Your open trades stay, and so does everything that waits on the exchange.',
          ],
        };
      // Not read is no "it is over": then the press asks, and says what it found.
      if (given && elsewhere && !one && !other) return { refused: 'It has no permission any more.', takes: [] };
      if (other || (order.id !== 'app' && order.id !== 'stops'))
        return {
          refused: null,
          takes: [
            'That device has to ask your wallet again before its next order.',
            'Your open trades stay, and so does everything that waits on the exchange.',
          ],
        };
      if (order.id === 'app')
        return {
          refused: null,
          takes: [
            'The next order asks your wallet for the permission again.',
            'Your open trades stay, and so does everything that waits on the exchange.',
          ],
        };
      return {
        refused: one?.uses ? inUse(one.uses) : null,
        takes: ['An order that fills in parts then gets its stop loss only from you.', 'What waits on the exchange already stays.'],
      };
    },
    order(order) {
      if (!isEnd(order)) return null;
      const { id } = order,
        [work, words] =
          id === 'stops'
            ? [trading.end('stops'), 'The permission for stop losses and take profits has ended.']
            : id === 'app'
              ? [trading.end('trading'), 'This device can’t send orders any more.']
              : [trading.end('trading', id), `That ${id.startsWith('0x') ? 'program' : 'device'} can’t send orders any more.`];
      return work.then((no): Answer => (no ? { result: 'refused', code: no.refused, words: no.words } : done(words)));
    },
  };
}
