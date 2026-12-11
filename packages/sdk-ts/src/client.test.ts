import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { bindOperations, PayClient, signaturesEqual, type PayOperations } from './index.js';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});





describe('request signing helper', () => {

  it('compares signatures in constant time and ignores a length mismatch', () => {
    const compare = vi.mocked(timingSafeEqual);
    compare.mockClear();
    expect(signaturesEqual('abcd', 'abcd')).toBe(true);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare).toHaveBeenLastCalledWith(Buffer.from('abcd', 'hex'), Buffer.from('abcd', 'hex'));
    expect(signaturesEqual('abcd', 'abce')).toBe(false);
    expect(compare).toHaveBeenCalledTimes(2);
    expect(signaturesEqual('abcd', 'ab')).toBe(false);
    expect(signaturesEqual('zz', 'zz')).toBe(false);
    expect(compare).toHaveBeenCalledTimes(2);
  });
});



describe('generated surface', () => {
  it('has no founder or operator paths', async () => {
    const forbidden = /founderAdmin|founder-admin|payHalts|operatorStatus/;
    const calls: string[] = [];
    const client = new PayClient({
      baseUrl: 'https://pay.example/api/pay/v1',
      apiKey: 'ifc_test_x',
      maxRetries: 0,
      transport: async (input) => {
        calls.push(new URL(input.url).pathname);
        return { status: 200, body: '{}' };
      },
    });
    const operations = bindOperations(client);
    const names = Object.keys(operations) as (keyof PayOperations)[];
    for (const name of names) await operations[name]({ params: { id: 'op-1' } }).catch(() => undefined);
    expect(calls, 'every generated operation reaches the client').toHaveLength(names.length);
    for (const name of names) expect(name).not.toMatch(forbidden);
    for (const path of calls) {
      expect(path).not.toMatch(forbidden);
      expect(path).not.toMatch(/\/operator(\/|$)/);
    }
    const root = dirname(fileURLToPath(import.meta.url));
    const spec = readFileSync(join(root, '..', 'openapi', 'payments.openapi.json'), 'utf8');
    expect(spec).not.toMatch(forbidden);
    expect(spec).not.toMatch(/\/operator(\/|")/);
  });
});
