/** Orders that wait for the market, for every place that shows one. */
import type { MarketId } from '../plug.ts';
import type { Wait } from '../plug/waits.ts';

/** It happened and can be reviewed here. One written for another wallet can't: its order carries no name, so nothing would stop a second one. */
export const isReady = (w: Wait): boolean => w.state === 'ready' && !!w.draft?.wait;
/** Where its order goes. That can be another market than the one it watches. */
export const orderMarket = (w: Wait): MarketId => (w.draft && 'market' in w.draft && w.draft.market) || w.market;
export const upFirst = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1);
/** What a list draws again for: another order or another state of it, never another price. */
export const waitLines = (all: readonly Wait[]): string => JSON.stringify(all.map((w) => [w.id, w.state, w.words, w.act, isReady(w)]));
