import type { Live } from '../plug.ts';

/** What it says may have changed since: it was read before this page was seen again, or the newest read failed. Nobody says from it that something isn't there. */
export const isOld = (live: Live<unknown> | undefined): boolean => live?.read().is === 'old';
