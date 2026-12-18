import { describe, expect, it } from 'vitest';
import { EVENT_CATALOG } from './catalog.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const uid = () => crypto.randomUUID();
const ts = () => new Date(TEST_NOW_MS).toISOString();

describe('P-trade-orders-23 p2p order notice events', () => {
  it('declares the seller reminder under the subject law, numbered from 1 per order (J-p2p-02 #2)', () => {
    expect(EVENT_CATALOG.p2pTradeReminderSent.subject).toBe('intafaced.p2p.trade_reminder.sent');
    const reminder = { tradeId: uid(), n: 1, buyerId: uid(), sellerId: uid(), remindedAt: ts() };
    expect(EVENT_CATALOG.p2pTradeReminderSent.schema.safeParse(reminder).success).toBe(true);
    expect(EVENT_CATALOG.p2pTradeReminderSent.schema.safeParse({ ...reminder, n: 0 }).success).toBe(false);
  });
});
