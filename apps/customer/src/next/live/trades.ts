import type { Live, Trade } from '../plug';
import { funding, readFills, whose } from './account';
import { ahead, all, live } from './store';
import { tradesOf, untoldOf, type Untold } from './trades-of';

/** Without the funding there is no result: while it can't be read, neither can these. */
export const trades: Live<readonly Trade[]> = ahead(live(whose, (get) => all([readFills(get), funding(get)], tradesOf)));
/** Those that ended in the same time and aren't in `trades`, because they began before it or nobody can say what they paid in funding. */
export const untold: Live<readonly Untold[]> = live(whose, (get) => all([readFills(get), funding(get)], untoldOf));
