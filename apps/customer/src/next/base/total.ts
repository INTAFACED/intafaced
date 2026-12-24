import type { Account, Dec } from '../plug.ts';

/** What an account shows as its total. Null: the exchange gave no such figure, and what it gave is a part of it, so nobody may read it as the whole. */
export const totalOf = (a: Account): Dec | null => a.everything ?? (a.unread?.includes('equity') ? null : a.equity);
