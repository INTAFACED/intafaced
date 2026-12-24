import type { Known, Live } from '../plug.ts';

/** A value that never changes, for what isn't there yet. It answers with the same object each time: a new one at every read would draw the page for ever. */
export const still = <T>(value: Known<T>): Live<T> => ({ read: () => value, watch: () => () => {} });
/** Not there yet. */
export const NOT_YET: Live<never> = still<never>({ is: 'loading' });
