import { describe, expect, it } from 'vitest';
import {
  ADDRESS_WATCHES_NAMESPACE,
  protocolWatchRequestId,
  PROTOCOL_WATCH_MAX,
  TOKEN_WATCHLIST_NAMESPACE,
  tokenWatchlistValueSchema,
} from './protocol-watch-preferences.js';

const A = `0x${'a'.repeat(40)}`;
const B = `0x${'b'.repeat(40)}`;

describe('protocol watch preferences', () => {
  it('holds lower-case addresses once each, within the guard', () => {
    expect(tokenWatchlistValueSchema.safeParse([A, B]).success).toBe(true);
    expect(tokenWatchlistValueSchema.safeParse([A, A]).success).toBe(false);
    expect(tokenWatchlistValueSchema.safeParse([A.toUpperCase().replace('0X', '0x')]).success).toBe(false);
    expect(tokenWatchlistValueSchema.safeParse(['0x1234']).success).toBe(false);
    const many = Array.from({ length: PROTOCOL_WATCH_MAX + 1 }, (_, index) => `0x${index.toString(16).padStart(40, '0')}`);
    expect(tokenWatchlistValueSchema.safeParse(many).success).toBe(false);
  });
  it('names a write by its business key, the same for the same write', () => {
    const one = protocolWatchRequestId('User-1', TOKEN_WATCHLIST_NAMESPACE, 3, [A]);
    expect(one).toBe(protocolWatchRequestId('user-1', TOKEN_WATCHLIST_NAMESPACE, 3, [A]));
    expect(one).not.toBe(protocolWatchRequestId('user-1', TOKEN_WATCHLIST_NAMESPACE, 4, [A]));
    expect(one).not.toBe(protocolWatchRequestId('user-1', ADDRESS_WATCHES_NAMESPACE, 3, [A]));
    expect(one.length).toBeLessThan(200);
  });
});
