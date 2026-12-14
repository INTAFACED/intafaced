import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from './core.js';
import { parseRecording } from './recorded.js';
import { HyperliquidTestnetUserVenue } from './venue.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

const TRADER = '0x00000000000000000000000000000000000000ab';
const run = parseRecording(
  JSON.parse(fs.readFileSync(new URL('../recordings/frozen-2026-12-04-J-derivatives-03.json', import.meta.url), 'utf8')),
).calls;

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

describe('order history from the venue', () => {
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
      for (const r of rows) {
        const final = historyAnswer.find((e) => String(e.order.oid) === r.order.venueOrderId && e.status !== 'open')!;
        expect(r.order.status, r.order.venueOrderId ?? '').toBe(final.status === 'canceled' ? 'canceled' : 'filled');
      }
      const placed = rows.map((r) => r.placedAt.getTime());
      expect(placed).toEqual([...placed].sort((a, b) => b - a));
    });
  }
});
