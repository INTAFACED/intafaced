import { describe, expect, it, vi } from 'vitest';
import {
  MemoryNonceStore,
  assessRequestSignature,
  canonicalRequest,
  hashBody,
  signRequest,
  type RequestSignMaterial,
} from './api-key-request-sign.js';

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

  it('refuses a replay and accepts the first signed call', async () => {
    const store = new MemoryNonceStore(TEST_WINDOW_SECONDS);
    const signed = material();
    await expect(assess(true, signed, store)).resolves.toEqual({ ok: true });
    await expect(assess(true, signed, store)).resolves.toEqual({ ok: false, reason: 'replay' });
  });
});
