/** The market, and the day around one person, joined from the reads that are there already. */
import { pageAway } from '../../../data/page-away';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import type { Known } from '../../plug';
import type { MarketsPart } from '../../plug/markets';
import { dailyBars } from '../../base/worst-day';
import * as account from '../account';
import * as market from '../market';
import { holdings } from '../money';
import { everySold as sold, everyTrade as trades, everyUntold as untold } from '../money/rooms';
import { answered, owner, userId } from '../services';
import { derive, has, perKey, type Store } from '../store';
import { createAway } from './away';
import { createMarkets, type MarketPart, type MarketReads } from './index';
import { usualDays, usualSlices } from './pasts';
import { createTodo, type TodoReads } from './todo';
import { lastVisit } from './visit';

const rowsOf = <T>(one: Store<Known<readonly T[]>>): readonly T[] => {
  const now = one.read();
  return 'value' in now ? now.value : [];
};
const page = {
  hidden: pageAway,
  watch(onChange: () => void) {
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  },
};
/** They are signed in and have no account to look into yet. */
const bare = derive((get) => {
  const { address, unknown } = get(owner);
  return get(userId) !== null && address === null && !unknown;
});

export function createDay({
  lists,
  alerts,
  holds,
  waits,
  words,
}: Pick<MarketsPart, 'lists' | 'alerts'> & Pick<TodoReads, 'holds' | 'waits'> & Pick<MarketReads, 'words'>): {
  part: MarketPart & Pick<MarketsPart, 'away' | 'todo'>;
  start(): () => void;
} {
  const { positions, fills, past } = account;
  const { markets, quotes, prices } = market;
  const candles = (id: string) => market.candles(id, '1d');
  const year = perKey((id) =>
    derive((get) => {
      const past = answered(get(market.pastPrices(`${id} 1d`)));
      return has(past) ? { ...past, value: dailyBars(past.value) } : past;
    }),
  );
  const pasts = { days: usualDays, slices: usualSlices, candles, year };
  const part = createMarkets({
    markets,
    quotes,
    prices,
    ...pasts,
    whose: account.whose,
    positions,
    trades,
    untold,
    sold,
    words,
    now: Date.now,
  });
  const { away, start } = createAway({
    userId,
    assets: part.assets,
    quotes,
    alerts,
    theirs: () => [
      ...rowsOf(lists).flatMap((one) => one.markets),
      ...rowsOf(positions).map((one) => one.market),
      ...rowsOf(holdings).flatMap((one) => (PAR_ASSETS.has(one.asset) ? [] : [`${one.asset}-USDC`, one.asset])),
    ],
    now: Date.now,
    page,
    before: lastVisit,
    shelf: { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  });
  const todo = createTodo({
    userId,
    who: account.who,
    bare,
    account: account.account,
    holdings,
    positions,
    fills,
    past,
    alerts,
    holds,
    waits,
  });
  return { part: { ...part, away, todo }, start };
}
