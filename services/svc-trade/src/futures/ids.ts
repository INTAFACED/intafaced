import { createHash } from 'node:crypto';

/** External: version nibble 8 = RFC 9562 custom (not random). */
function derive(namespace: string, name: string): string {
  const digest = createHash('sha256').update(namespace).update('').update(name).digest();
  const bytes = Uint8Array.prototype.slice.call(digest, 0, 16);
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function positionIdFor(userId: string, marketId: string, clientOpenId: string): string {
  return derive('intafaced.trade.position', `${userId}:${marketId}:${clientOpenId}`);
}

export function matchedOrderIdFor(userId: string, marketId: string, clientOrderId: string): string {
  return derive('intafaced.trade.futures-matched-order', `${userId}:${marketId}:${clientOrderId}`);
}

export function matchedSlotPositionIdFor(userId: string, marketId: string, side: 'long' | 'short', generation: number): string {
  return derive('intafaced.trade.futures-matched-slot', `${userId}:${marketId}:${side}:${generation}`);
}
