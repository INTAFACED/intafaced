import type { Who } from '../plug.ts';

/** They are signed in nowhere, and no account is open for them here either: what is about an account has the door in its place. */
export const isOutside = (who: Who | null | undefined): boolean => who?.as === 'visitor' && who.blocked !== null;

/** They are signed in nowhere, and the account they trade with here lives in this browser alone. */
export const tradesHere = (who: Who | null | undefined): boolean => who?.as === 'visitor' && who.blocked === null;
