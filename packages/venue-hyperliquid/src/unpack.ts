import { inflateRawSync } from 'node:zlib';

/**
 * External: Hyperliquid packs `fastAssetCtxs` messages and `l2` changes as base64 of raw DEFLATE (RFC 1951); the longest one seen, the first
 * marks message, is 196 KB of JSON (its websocket subscriptions page, read 22 Dec 2026).
 */
const LONGEST = 4 * 1024 * 1024;

export const unpack = (base64: string): string =>
  inflateRawSync(Buffer.from(base64, 'base64'), { maxOutputLength: LONGEST }).toString('utf8');
