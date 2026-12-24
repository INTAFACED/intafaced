import type { Live, Trade } from '../plug';
import { endings, funding, readFills, whose } from './account';
import { all, live, map } from './store';
import { tradesOf, untoldOf, type Untold } from './trades-of';

/** Without the funding there is no result: while it can't be read, neither can these. */
export const trades: Live<readonly Trade[]> = live(whose, (get) =>
  all([readFills(get), funding(get)], (rows, paid) => tradesOf(rows, paid, endings(get))),
);
/** Those that ended in the same time and aren't in `trades`, because they began before it. */
export const untold: Live<readonly Untold[]> = live(whose, (get) => map(readFills(get), untoldOf));
