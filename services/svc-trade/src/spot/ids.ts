import { createHash } from 'node:crypto';

function derive(namespace: string, name: string): string {
  const digest = createHash('sha256').update(namespace).update('\0').update(name).digest();

  const bytes = Uint8Array.prototype.slice.call(digest, 0, 16);
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;

  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function orderIdFor(userId: string, marketId: string, clientOrderId: string): string {
  return derive('intafaced.trade.order', `${userId}:${marketId}:${clientOrderId}`);
}

export function fillIdFor(marketId: string, sequence: number): string {
  return derive('intafaced.trade.fill', `${marketId}:${sequence}`);
}

export function fillLegIdFor(marketId: string, sequence: number, role: 'maker' | 'taker'): string {
  return derive('intafaced.trade.fill.leg', `${marketId}:${sequence}:${role}`);
}

export function mmSeedOrderIdFor(runId: string, marketId: string, side: 'buy' | 'sell', level: number): string {
  return derive('intafaced.trade.mm-seed', `${runId}:${marketId}:${side}:L${level}`);
}

export function otcSettleIdsFor(quoteId: string): {
  takerOrderId: string;
  makerOrderId: string;
  fillId: string;
} {
  return {
    takerOrderId: derive('intafaced.trade.otc.order', `${quoteId}:taker`),
    makerOrderId: derive('intafaced.trade.otc.order', `${quoteId}:maker`),
    fillId: derive('intafaced.trade.otc.fill', quoteId),
  };
}

export const HOUSE_MM_USER_UUID = 'a0000000-0000-4000-8000-000000000001';

export const HOUSE_BUYBACK_USER_UUID = 'a0000000-0000-4000-8000-000000000002';
