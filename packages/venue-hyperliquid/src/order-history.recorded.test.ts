import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from './core.js';
import { parseRecording } from './recorded.js';
import { HyperliquidTestnetUserVenue } from './venue.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

// The venue's `historicalOrders` answers one entry per status change of an order (an `open` entry, then its
// final one, under one `oid`). The history shows each order once, by its final entry. Read from J-derivatives-03's live
// recording, not a hand-written answer: its 32 entries are 16 orders, 10 open then canceled and 6 open then filled, and
// the venue's open orders at that moment are none.

const TRADER = '0x00000000000000000000000000000000000000ab';
const run = parseRecording(
  JSON.parse(fs.readFileSync(new URL('../recordings/frozen-2026-12-04-J-derivatives-03.json', import.meta.url), 'utf8')),
).calls;

/** Each request answered by its own body, with its last recorded answer. */
const byBody: FetchLike = async (_input, init) => {
  const body = JSON.stringify(JSON.parse(String(init?.body)));
  const call = run.findLast((c) => JSON.stringify(c.request).replaceAll('<trader>', TRADER) === body);
  if (!call) throw new Error(`no recorded answer for ${body}`);
  const text = JSON.stringify(call.answer).replaceAll('<trader>', TRADER);
  return { ok: true, status: 200, text: async () => text };
};

const account = { venueId: 'hyperliquid-testnet', owner: TRADER, subAccount: null };
const historyAnswer = run.find((c) => (c.request as { type?: string }).type === 'historicalOrders')!.answer as {
  status: string;
  order: { oid: number };
}[];
const openAnswer = run.findLast((c) => (c.request as { type?: string }).type === 'frontendOpenOrders')!.answer as unknown[];

describe('order history from the venue', () => {
  it('the recording holds two entries per order and nothing resting', () => {
    expect(historyAnswer).toHaveLength(32);
    expect(new Set(historyAnswer.map((e) => e.order.oid)).size).toBe(16);
    expect(openAnswer).toEqual([]);
  });

  for (const [name, reader] of [
    ['the browser reader', () => new HyperliquidWalletReads({ fetch: byBody, warn: () => {} })],
    ['the venue server', () => new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: byBody })],
  ] as const) {
    it(`${name} shows each order once, with its final state`, async () => {
      const rows = (await reader().orderHistory(account)).value;
      expect(rows).toHaveLength(16);
      const ids = rows.map((r) => r.order.venueOrderId);
      expect(new Set(ids).size).toBe(16);
      const count = (s: string) => rows.filter((r) => r.order.status === s).length;
      expect({ open: count('open'), filled: count('filled'), canceled: count('canceled') }).toEqual({ open: 0, filled: 6, canceled: 10 });
      // Each order's state is its final entry's: no history row is open while the venue lists nothing resting.
      for (const r of rows) {
        const final = historyAnswer.find((e) => String(e.order.oid) === r.order.venueOrderId && e.status !== 'open')!;
        expect(r.order.status, r.order.venueOrderId ?? '').toBe(final.status === 'canceled' ? 'canceled' : 'filled');
      }
      // Newest placed first, as before.
      const placed = rows.map((r) => r.placedAt.getTime());
      expect(placed).toEqual([...placed].sort((a, b) => b - a));
    });
  }
});
