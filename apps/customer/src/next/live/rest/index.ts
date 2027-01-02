/** Help, and questions answered from the person's own account. */
import { wholeOf } from '../../base/aside';
import type { Known, Live, Plug } from '../../plug';
import type { Rest } from '../../plug/rest';
import * as account from '../account';
import { markets, quote } from '../market';
import { ownAccount } from '../money';
import { passing } from '../money/lists';
import { movesOf } from '../money/moves';
import { weekFees } from '../money/rooms';
import { change } from '../money/then';
import { derive, live, map } from '../store';
import { untold } from '../trades';
import { isWeak } from '../../base/cover';
import { isAbove, isBare, isUnderWay, valueOf, type ToldReads } from './reads';

const MOST = 6;
const ALWAYS = ['How does a stop loss work?', 'What does a trade cost?', 'How do I take money out?', 'What is liquidation?'];

const moves = live(account.whose, (get) => map(get(passing), (rows) => movesOf(rows, Date.now())));

/** What answers a question. Its file comes with the reader of sentences (`live/say/whole`), because the page stands without it. */
export type Answers = Pick<typeof import('../say/whole'), 'find' | 'told' | 'uncounted'>;
/** Those answers, or null while their file isn't here, and what a screen hears of it. */
export interface Coming {
  now(): Answers | null;
  answers: NonNullable<Rest['answers']>;
}

/** Its sources are the reads every other screen has. */
export function createRest(
  trades: ToldReads['trades'],
  preview: Plug['preview'],
  coming: Coming,
  payable: ToldReads['payable'],
  { places, mayLeave }: Pick<ToldReads, 'places' | 'mayLeave'>,
) {
  const { who, positions, orders, past, events } = account;
  const reach = Date.parse(account.since);
  const reads: ToldReads = {
    who,
    account: ownAccount,
    day: change('1D', 'place'),
    positions,
    orders,
    past,
    trades,
    untold,
    paid: weekFees,
    events,
    moves,
    places,
    mayLeave,
    ...(payable ? { payable } : {}),
    markets,
    quote,
    preview,
    reach,
    now: Date.now,
  };
  return { ...answersFrom(reads, coming.now), answers: coming.answers };
}

export function answersFrom(reads: ToldReads, by: Coming['now']): Pick<Rest, 'find' | 'told' | 'paid' | 'uncounted' | 'asks'> {
  return {
    find: (words) => by()?.find(words) ?? [],
    told: (words) => by()?.told(reads, words) ?? null,
    paid: reads.paid,
    uncounted: (words) => by()?.uncounted(reads, words) ?? null,
    /** Only what is true and known now makes a question. What couldn't be read makes none. */
    asks: derive((get): Known<readonly string[]> => {
      const now = <T>(one: Live<T>): T | null => valueOf({ read: () => get(one) });
      const [who, open, account] = [now(reads.who), now(reads.positions) ?? [], now(reads.account)];
      if (who?.as !== 'person') return { is: 'known', value: ALWAYS, at: 0 };
      const bare = open.filter(isBare);
      const bareAsk = 'Which have no stop loss?';
      const theirs = [
        who.blocked !== null && 'Why can’t I trade?',
        bare.length > 0 ? bareAsk : open.some(isWeak) && 'Are my positions protected?',
        now(reads.moves)?.some((one) => one.to.where === 'trading' && isUnderWay(one)) && 'Where is my deposit?',
        isAbove(account && wholeOf(account).marginUsed) && 'Why can’t I withdraw?',
        now(reads.past)?.some((one) => one.ended === 'refused' || one.ended === 'failed') && 'Why was my order refused?',
        open.length > 0 && 'How far to liquidation?',
        (now(reads.paid)?.length ?? 0) > 0 && 'What did I pay in fees?',
      ].filter((one) => typeof one === 'string');
      const others = ALWAYS.filter((one) => !(open.length > 0 && one === 'What is liquidation?'));
      return { is: 'known', value: [...theirs, ...others].slice(0, MOST), at: 0 };
    }),
  };
}
