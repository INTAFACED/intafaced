import fs from 'node:fs';
import { HL_TESTNET_API_URL } from '../src/signing.js';
import { HyperliquidTestnetUserVenue } from '../src/venue.js';
import type { FetchLike } from '../src/core.js';
import { onlyWhatTheRunReads, recordingFetch, type HlRecordedCall, type HlRecording } from '../src/recorded.js';
import { FUNDING_RECORDED_NOW_MS, FUNDING_RECORDED_SINCE_MS, FUNDING_RECORDED_SYMBOL } from '../src/funding-recorded.js';

const OUT = new URL('../src/fixtures/funding-btc-perp.json', import.meta.url);

const live: FetchLike = (url, init) => globalThis.fetch(url, init);
const calls: HlRecordedCall[] = [];

const venue = new HyperliquidTestnetUserVenue({
  appEnv: process.env.APP_ENV,
  baseUrl: HL_TESTNET_API_URL,
  fetch: recordingFetch(live, calls),
  clock: () => new Date(FUNDING_RECORDED_NOW_MS),
});
const read = await venue.fundingHistory(FUNDING_RECORDED_SYMBOL, new Date(FUNDING_RECORDED_SINCE_MS));
if (read.value.length === 0) throw new Error('record-funding: the venue answered no funding rows');
const recording: HlRecording = {
  label: 'TEST',
  note: 'TEST answers of the Hyperliquid test network for the funding history of one perpetual (packages/venue-hyperliquid/src/funding-recorded.ts), captured live by scripts/record-funding.ts. The listings are cut to the markets the run asked for and one spot market (recorded.ts onlyWhatTheRunReads).',
  calls: onlyWhatTheRunReads(calls, ['PURR/USDC']),
};
fs.mkdirSync(new URL('.', OUT), { recursive: true });
fs.writeFileSync(OUT, `${JSON.stringify(recording, null, 1)}\n`);
process.stdout.write(
  `record-funding: ${calls.length} calls, ${read.value.length} funding rows written to src/fixtures/funding-btc-perp.json\n`,
);
