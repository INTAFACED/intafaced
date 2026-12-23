import type { Live, Trade } from '../plug';
import { endings, funding, readFills, whose } from './account';
import { all, live } from './store';
import { tradesOf } from './trades-of';

/** Without the funding there is no result: while it can't be read, neither can these. */
export const trades: Live<readonly Trade[]> = live(whose, (get) =>
  all([readFills(get), funding(get)], (rows, paid) => tradesOf(rows, paid, endings(get))),
);
