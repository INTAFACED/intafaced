import { timingSafeEqual } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as requestSign from './api-key-request-sign.js';
import { MemoryNonceStore, assessRequestSignature, canonicalRequest, hashBody, signRequest, signaturesEqual, type RequestSignMaterial } from './api-key-request-sign.js';

vi.mock('node:crypto', async (original) => {
  const crypto = await original<typeof import('node:crypto')>();
  return { ...crypto, timingSafeEqual: vi.fn(crypto.timingSafeEqual) };
});

const SECRET = 'ifs_test-signing-secret';
const KEY = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-10-16T01:00:00.000Z');
const TEST_WINDOW_SECONDS = 300;

function material(overrides: Partial<RequestSignMaterial> & { body?: string } = {}): RequestSignMaterial {
  const body = overrides.body ?? '{"amount":"1.10"}';
  const timestamp = overrides.timestamp ?? String(Math.floor(NOW.getTime() / 1000));
  const nonce = overrides.nonce ?? 'nonce-fresh-1';
  const path = overrides.path ?? '/api/pay/v1/payments';
  const method = overrides.method ?? 'POST';
  const bodyHash = overrides.bodyHash ?? hashBody(body);
  const signature = overrides.signature ?? signRequest(SECRET, canonicalRequest({ method, path, timestamp, nonce, bodyHash }));
  return { method, path, timestamp, nonce, bodyHash, signature };
}

function assess(
  requireSignature: boolean,
  mat: RequestSignMaterial | null,
  store: MemoryNonceStore,
  secret: string | null = SECRET,
  windowSeconds: number = TEST_WINDOW_SECONDS,
) {
  return assessRequestSignature({
    requireSignature,
    secret,
    material: mat,
    now: NOW,
    keyId: KEY,
    nonceStore: store,
    windowSeconds,
  });
}

describe('inbound API key request signature', () => {
  it('does not export a signing window constant that reads like a live owner value', () => {
    expect('REQUEST_SIGN_WINDOW_SECONDS' in requestSign).toBe(false);
    expect('REFERENCE_SIGN_WINDOW_SECONDS' in requestSign).toBe(false);
    expect(Object.keys(requestSign).filter((key) => /WINDOW_SECONDS/i.test(key))).toEqual([]);
  });

  it('accepts an unsigned call when the key has not opted in', async () => {
    await expect(assess(false, null, new MemoryNonceStore(TEST_WINDOW_SECONDS))).resolves.toEqual({ ok: true });
  });

  it('refuses an unsigned call when the key requires a signature', async () => {
    await expect(assess(true, null, new MemoryNonceStore(TEST_WINDOW_SECONDS))).resolves.toEqual({ ok: false, reason: 'unsigned' });
    await expect(assess(true, null, new MemoryNonceStore(TEST_WINDOW_SECONDS), null)).resolves.toEqual({ ok: false, reason: 'unsigned' });
  });

  it('refuses a stale timestamp', async () => {
    const stale = material({ timestamp: String(Math.floor(NOW.getTime() / 1000) - TEST_WINDOW_SECONDS - 1) });
    await expect(assess(true, stale, new MemoryNonceStore(TEST_WINDOW_SECONDS))).resolves.toEqual({ ok: false, reason: 'stale' });
  });

  it('honors the caller-supplied signing window and fails closed on a non-positive window', async () => {
    const shortWindow = 60;
    const atLimit = material({ timestamp: String(Math.floor(NOW.getTime() / 1000) - shortWindow), nonce: 'nonce-limit-01' });
    const outsideShort = material({ timestamp: String(Math.floor(NOW.getTime() / 1000) - shortWindow - 1), nonce: 'nonce-stale-01' });
    await expect(assess(true, atLimit, new MemoryNonceStore(shortWindow), SECRET, shortWindow)).resolves.toEqual({ ok: true });
    await expect(assess(true, outsideShort, new MemoryNonceStore(shortWindow), SECRET, shortWindow)).resolves.toEqual({
      ok: false,
      reason: 'stale',
    });
    const fresh = material({ nonce: 'nonce-zero-01' });
    await expect(assess(true, fresh, new MemoryNonceStore(shortWindow), SECRET, 0)).resolves.toEqual({ ok: false, reason: 'stale' });
  });

  it('refuses a tampered body', async () => {
    const signed = material();
    const tampered = { ...signed, bodyHash: hashBody('{"amount":"9.99"}') };
    await expect(assess(true, tampered, new MemoryNonceStore(TEST_WINDOW_SECONDS))).resolves.toEqual({ ok: false, reason: 'tampered' });
  });



  it('forgets nonces according to the caller-supplied window', () => {
    const shortWindow = 60;
    const store = new MemoryNonceStore(shortWindow);
    expect(store.consume(KEY, 'nonce-short-01', NOW)).toBe(true);
    expect(store.size(new Date(NOW.getTime() + shortWindow * 1000))).toBe(1);
    const later = new Date(NOW.getTime() + (shortWindow + 1) * 1000);
    expect(store.size(later)).toBe(0);
    expect(store.consume(KEY, 'nonce-short-01', later)).toBe(true);
  });


  it('compares signatures in constant time and does not throw on a short signature', async () => {
    const compare = vi.mocked(timingSafeEqual);
    compare.mockClear();
    const good = signRequest(SECRET, 'canonical');
    const flipped = `${good.slice(0, -1)}${good.endsWith('0') ? '1' : '0'}`;
    expect(signaturesEqual(good, signRequest(SECRET, 'canonical'))).toBe(true);
    expect(signaturesEqual(flipped, good)).toBe(false);
    expect(compare.mock.results.map((r) => r.value)).toEqual([true, false]);
    compare.mockClear();
    for (const short of ['ab', '', 'zz', `${good}00`]) expect(signaturesEqual(short, good), short).toBe(false);
    expect(compare).not.toHaveBeenCalled();
    const signed = material();
    await expect(assess(true, { ...signed, bodyHash: hashBody('{"amount":"9.99"}') }, new MemoryNonceStore())).resolves.toEqual({
      ok: false,
      reason: 'tampered',
    });
    expect(compare.mock.results.map((r) => r.value)).toEqual([false]);
  });

});
