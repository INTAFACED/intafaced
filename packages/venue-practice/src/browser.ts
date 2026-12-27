/**
 * The same practice exchange for one browser: play money against the real market's public order book, with nobody else in it. It has no copies of public
 * accounts, no ten minutes from the past and no server, and nothing that only runs on one (`browser.test.ts`).
 */
export type { ListedCoin } from './market.js';
export type { RealBook, RealHistory, RealPrices, RealTrade } from './engine.js';
export { BrowserStore, type AccountStore, type Keeps } from './browser-store.js';
export { PracticeVenue, type PracticeVenueOptions } from './venue.js';
export { BrowserDesk, type BrowserDeskOptions, type DeskAnswer, type DeskQuestion, type DeskTerms } from './browser-desk.js';
