import type { Live, Trade } from '../plug';
import { funding, readFills, whose } from './account';
import { all, derive, kept, live, map } from './store';
import { walked, type Untold } from './trades-of';

// Both lists are read together. Keep just this account's last pair of inputs, even when a poll only advances the time.
const counted = kept(
  ({ fills, payments }: { owner: string; fills: Parameters<typeof walked>[0]; payments: Parameters<typeof walked>[1] }) => {
    const { ended, untold } = walked(fills, payments);
    return { trades: ended.map(({ trade }) => trade), untold };
  },
);
const recent = derive((get) => {
  const owner = whose(get);
  return all([readFills(get), funding(get)], (fills, payments) => counted({ owner, fills, payments }));
});

/** Without the funding there is no result: while it can't be read, neither can these. */
export const trades: Live<readonly Trade[]> = live(whose, (get) => map(get(recent), (one) => one.trades));
/** Those that ended in the same time and aren't in `trades`, because they began before it or nobody can say what they paid in funding. */
export const untold: Live<readonly Untold[]> = live(whose, (get) => map(get(recent), (one) => one.untold));
