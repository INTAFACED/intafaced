/** Help, and questions answered from the person's own account. */
import type { Known, Live, Plug } from '../../plug';
import type { Rest } from '../../plug/rest';
import * as account from '../account';
import { markets, quote } from '../market';
import { mayLeave, ownAccount, places } from '../money';
import { passing } from '../money/lists';
import { movesOf } from '../money/moves';
import { change } from '../money/then';
import { derive, live, map } from '../store';
import { untold } from '../trades';
import { feesOf } from './fees';
import { find } from './help';
import { isAbove, isBare, isUnderWay, isWeak, told, valueOf, type ToldReads } from './told';

const MOST = 6;
const ALWAYS = ['How do stops work?', 'What does a trade cost?', 'How do I take money out?', 'What is liquidation?'];

const paid = live(account.whose, (get) => map(account.readFills(get), feesOf));
const moves = live(account.whose, (get) => map(get(passing), (rows) => movesOf(rows, Date.now())));

/** Its sources are the reads every other screen has. */
export function createRest(trades: ToldReads['trades'], preview: Plug['preview']) {
  const { who, positions, orders, past, events } = account;
  const reach = Date.parse(account.since);
  return answersFrom({
    who,
    account: ownAccount,
    day: change('1D', 'place'),
    positions,
    orders,
    past,
    trades,
    untold,
    paid,
    events,
    moves,
    places,
    mayLeave,
    markets,
    quote,
    preview,
    reach,
    now: Date.now,
  });
}

export function answersFrom(reads: ToldReads): Pick<Rest, 'find' | 'told' | 'asks'> {
  return {
    find,
    told: (words) => told(reads, words),
    /** Only what is true and known now makes a question. What couldn't be read makes none. */
    asks: derive((get): Known<readonly string[]> => {
      const now = <T>(one: Live<T>): T | null => valueOf({ read: () => get(one) });
      const [who, open, account] = [now(reads.who), now(reads.positions) ?? [], now(reads.account)];
      if (who?.as !== 'person') return { is: 'known', value: ALWAYS, at: 0 };
      const theirs = [
        who.blocked !== null && 'Why can’t I trade?',
        open.some(isBare) ? 'Which have no stop?' : open.some(isWeak) && 'Are my positions protected?',
        now(reads.moves)?.some((one) => one.to.where === 'trading' && isUnderWay(one)) && 'Where is my deposit?',
        isAbove(account?.marginUsed) && 'Why can’t I withdraw?',
        now(reads.past)?.some((one) => one.ended === 'refused' || one.ended === 'failed') && 'Why was my order refused?',
        open.length > 0 && 'How far to liquidation?',
        (now(reads.paid)?.length ?? 0) > 0 && 'What did I pay in fees?',
      ].filter((one) => typeof one === 'string');
      const others = ALWAYS.filter((one) => !(open.length > 0 && one === 'What is liquidation?'));
      return { is: 'known', value: [...theirs, ...others].slice(0, MOST), at: 0 };
    }),
  };
}
