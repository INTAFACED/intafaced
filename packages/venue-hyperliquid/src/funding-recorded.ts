/**
 * The funding history recording's fixed terms (src/fixtures/funding-btc-perp.json, written by scripts/record-funding.ts):
 * the perpetual it reads, the clock it ran on and the start of the day it asked for. TEST.
 */
export const FUNDING_RECORDED_SYMBOL = 'BTC-PERP';
export const FUNDING_RECORDED_NOW_MS = 1796374800000;
export const FUNDING_RECORDED_SINCE_MS = FUNDING_RECORDED_NOW_MS - 24 * 3_600_000;
