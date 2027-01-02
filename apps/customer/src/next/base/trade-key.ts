import type { Opened } from '../plug/notes';

/** The name of a trade for its notes: the same while it is open and after it closed. What its notes say of it is in `trade-notes.ts`. */
export const tradeKey = ({ market, openedAt }: Opened): string => `${market}:${openedAt}`;
