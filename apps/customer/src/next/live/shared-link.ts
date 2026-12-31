/** What a page knows of a shared trade before its reader is here (`shared.ts`): the link it was opened with, and a link that says all of a trade itself. */
import { packIdea } from '../../features/trade/take/idea';
import { dropSharedTrade, sharedTradeCode, sharedTradePath, subscribeSharedTrade } from '../../shared/shared-trade';
import type { Known, Refused } from '../plug';
import type { Shared } from '../plug/shared';
import type { Later } from './later';
import { derive, perKey, type Store } from './store';

const code: Store<string | null> = { read: sharedTradeCode, watch: subscribeSharedTrade };
export const link: Pick<Shared, 'came' | 'forget' | 'plain'> = {
  came: derive((get): Known<string | null> => ({ is: 'known', value: get(code), at: 0 })),
  forget: dropSharedTrade,
  plain(of) {
    const code = packIdea(of);
    return code === null ? null : `${location.origin}${sharedTradePath(code).replace(/^[^#]*/, '/home')}`;
  },
};

const no = (words: string): Refused => ({ refused: 'next.shared_unread', words });
export const READING = no('Reading this trade from the exchange’s record.');
const LOST = no('A part of the app didn’t load, so there is nothing to review. Reload the page and try again.');

/** The same contract while the reader's file is still on the way. Watching a trade or a link brings it. */
export function sharedLater(shared: Later<Shared>): Shared {
  const trades = perKey((of) => shared.live((now) => now.trade(of)));
  const links = perKey((key) => shared.live((now) => now.link(JSON.parse(key) as Parameters<Shared['link']>[0])));
  return {
    ...link,
    trade: trades,
    link: ({ market, side, openedAt, closedAt }) => links(JSON.stringify({ market, side, openedAt, closedAt })),
    draft(of, how) {
      const now = shared.here();
      if (now) return now.draft(of, how);
      void shared.get().catch(() => undefined);
      return READING;
    },
    async take(of, how) {
      const now = shared.here() ?? (await shared.get().catch(() => null));
      return now ? now.take(of, how) : LOST;
    },
  };
}
