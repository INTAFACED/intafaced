/**
 * RECORD THE FUNDING HISTORY — writes `src/fixtures/funding-btc-perp.json`, the answers the adapter's `fundingHistory`
 * test plays back (src/funding-history.recorded.test.ts). Never mainnet; every figure is TEST.
 *
 *   APP_ENV=test pnpm --filter @intafaced/venue-hyperliquid record:funding && pnpm exec prettier --write packages/venue-hyperliquid/src/fixtures/funding-btc-perp.json
 *
 * Every call goes to the live test network and is kept as the venue answered it (`source: testnet`): the listing the
 * adapter reads to find the perpetual, then the venue's `fundingHistory` on BTC over the day before the recording's
 * clock. No account is read. The spot listing is cut as `record-order` cuts it.
 */
import fs from 'node:fs';
import { HL_TESTNET_API_URL } from '../src/signing.js';
import { HyperliquidTestnetUserVenue } from '../src/venue.js';
import type { FetchLike } from '../src/core.js';
import { recordingFetch, type HlRecordedCall, type HlRecording } from '../src/recorded.js';
import { FUNDING_RECORDED_NOW_MS, FUNDING_RECORDED_SINCE_MS, FUNDING_RECORDED_SYMBOL } from '../src/funding-recorded.js';

const OUT = new URL('../src/fixtures/funding-btc-perp.json', import.meta.url);
const SPOT_PAIRS_KEPT = 8;

const live: FetchLike = (url, init) => globalThis.fetch(url, init);
const calls: HlRecordedCall[] = [];

/**
 * The spot listing cut to its first pairs. Each token's `tokenId` is dropped: the adapter never reads it, and a 32-hex
 * id reads to a secret scanner as a key.
 */
function trimSpot(answer: unknown): unknown {
  const spot = answer as { tokens: { index: number; tokenId?: string }[]; universe: { tokens: number[]; index: number }[] };
  const universe = [...spot.universe].sort((x, y) => x.index - y.index).slice(0, SPOT_PAIRS_KEPT);
  const keep = new Set(universe.flatMap((p) => p.tokens));
  const tokens = spot.tokens.filter((t) => keep.has(t.index)).map(({ tokenId: _tokenId, ...t }) => t);
  return { ...spot, universe, tokens };
}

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
  note: "TEST answers of the Hyperliquid test network for the funding history of one perpetual (packages/venue-hyperliquid/src/funding-recorded.ts), captured live by scripts/record-funding.ts. The spot listing is cut to its first pairs, without each token's tokenId (which the adapter does not read).",
  calls: calls.map((c) =>
    c.path === '/info' && (c.request as { type?: string }).type === 'spotMeta' ? { ...c, answer: trimSpot(c.answer) } : c,
  ),
};
fs.mkdirSync(new URL('.', OUT), { recursive: true });
fs.writeFileSync(OUT, `${JSON.stringify(recording, null, 1)}\n`);
process.stdout.write(
  `record-funding: ${calls.length} calls, ${read.value.length} funding rows written to src/fixtures/funding-btc-perp.json\n`,
);
