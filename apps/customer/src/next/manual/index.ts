/** All pages of the manual, in the order of the list. Loaded late: nobody downloads it with the desk. */
import type { Head } from '../base/manual.ts';
import type { Page } from './kinds.ts';
import leverage from './pages/leverage.ts';
import money from './pages/money.ts';
import stop from './pages/stop.ts';

export const PAGES: readonly Page[] = [leverage, stop, money];
export const pageOf = (id: string): Page | undefined => PAGES.find((one) => one.id === id);
export const HEADS: readonly Head[] = PAGES.map(({ id, title, opens, asked }) => ({ id, title, opens, asked }));
