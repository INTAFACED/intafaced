import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, type UserVenue } from '@intafaced/venue-contracts';
import { answerUserVenue, HL_TESTNET_WALLET_CHAIN_ID } from './http-server.js';
import { parseRecording, replayRecording } from './recorded.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

// A chart's Funding rate study on the perp desk reads the venue's `fundingHistory`, else the door answers 422
// `not_offered`. Read from the venue's own answer, captured live by scripts/record-funding.ts, never a hand-written one.

const recording = parseRecording(JSON.parse(fs.readFileSync(new URL('../recordings/funding-btc-perp.json', import.meta.url), 'utf8')));
const call = recording.calls.find((c) => (c.request as { type?: string }).type === 'fundingHistory')!;
/** The perpetual the recording read, and the start of the day it asked for (its request's `startTime`). */
const FUNDING_RECORDED_SYMBOL = 'BTC-PERP';
const FUNDING_RECORDED_SINCE_MS = (call.request as { startTime: number }).startTime;
const FUNDING_RECORDED_NOW_MS = FUNDING_RECORDED_SINCE_MS + 24 * 3_600_000;
const answer = call.answer as {
  fundingRate: string;
  premium: string;
  time: number;
}[];
const venue = (): UserVenue =>
  new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: replayRecording(recording), clock: () => new Date(FUNDING_RECORDED_NOW_MS) });

describe('the funding history from the venue (hl-recorded)', () => {
  it('the recording is the live test network answer: hourly rows over the day asked for', () => {
    expect(recording.calls.every((c) => c.source === 'testnet')).toBe(true);
    expect(answer.length).toBeGreaterThanOrEqual(24);
  });

  it('reads every row the venue published since the start, oldest first, with its rate and premium', async () => {
    const v = venue();
    expect(v.fundingHistory).toBeTypeOf('function');
    const rows = (await v.fundingHistory!(FUNDING_RECORDED_SYMBOL, new Date(FUNDING_RECORDED_SINCE_MS))).value;
    const expected = answer.filter((r) => r.time >= FUNDING_RECORDED_SINCE_MS).sort((x, y) => x.time - y.time);
    expect(rows).toHaveLength(expected.length);
    expect(
      rows.map((r) => [
        r.fundingAt.getTime(),
        formatAmount(r.rate),
        r.premium === null || r.premium === undefined ? null : formatAmount(r.premium),
      ]),
    ).toEqual(expected.map((r) => [r.time, formatAmount(parseAmount(r.fundingRate)), formatAmount(parseAmount(r.premium))]));
  });

  it('the venue server answers the read 200 with the rows, where it answered 422 not_offered', async () => {
    const [status, body] = await answerUserVenue(
      venue(),
      { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null },
      {
        method: 'POST',
        path: '/funding-history',
        rawBody: JSON.stringify(encodeVenueWire({ symbol: FUNDING_RECORDED_SYMBOL, since: new Date(FUNDING_RECORDED_SINCE_MS) })),
      },
    );
    expect(status).toBe(200);
    const value = decodeVenueWire<{ value: { fundingAt: Date }[] }>(body).value;
    expect(value.length).toBe(answer.filter((r) => r.time >= FUNDING_RECORDED_SINCE_MS).length);
  });

  it('a spot market pays no funding: refused not_offered, with no read of the venue', async () => {
    const v = venue();
    const spot = (await v.markets(null)).value.find((m) => m.kind === 'spot')!;
    expect(v.fundingHistory).toBeTypeOf('function');
    await expect(v.fundingHistory!(spot.symbol, new Date(FUNDING_RECORDED_SINCE_MS))).rejects.toMatchObject({
      refusal: { code: 'not_offered' },
    });
  });
});
