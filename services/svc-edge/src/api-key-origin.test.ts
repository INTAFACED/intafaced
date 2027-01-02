import { describe, expect, it } from 'vitest';
import { assertApiKeyIp } from './api-key-ip.js';
import { apiKeyOriginAllowed, normalizeOriginHost } from './api-key-origin.js';

describe('apiKeyOriginAllowed', () => {
  it('keeps a bare IPv6 allowlist entry as that address', () => {
    expect(normalizeOriginHost('2001:db8::1')).toBe('2001:db8::1');
    expect(apiKeyOriginAllowed(['2001:db8::1'], 'https://2001')).toBe(false);
    expect(apiKeyOriginAllowed(['2001:db8::1'], 'https://shop.2001')).toBe(false);
    expect(apiKeyOriginAllowed(['2001:db8::1'], 'https://[2001:db8::1]')).toBe(true);
    expect(apiKeyOriginAllowed(['app.example.com'], 'https://app.example.com')).toBe(true);
    expect(apiKeyOriginAllowed(['app.example.com:443'], 'https://app.example.com')).toBe(true);
  });
});

it('canonicalizes equivalent IPv6 addresses and rejects malformed literals', () => {
  expect(apiKeyOriginAllowed(['2001:0DB8:0:0:0:0:0:1'], 'https://[2001:db8::1]:8443')).toBe(true);
  expect(apiKeyOriginAllowed(['[2001:db8::1]:443'], 'https://[2001:db8::1]')).toBe(true);
  expect(apiKeyOriginAllowed(['2001:db8::1'], 'https://[2001:db8::2]')).toBe(false);
  for (const malformed of ['[2001:db8::1]junk', '[2001:db8::1]:bad', '[2001:db8::1', '2001:bad::invalid']) {
    expect(normalizeOriginHost(malformed)).toBeNull();
    expect(apiKeyOriginAllowed([malformed], 'https://[2001:db8::1]')).toBe(false);
  }
});

// Catches: a site whose name only looks like the listed one using the key, or a call that doesn't say where it comes from.
it('takes the listed site and what lies under it, and no name that only looks like it', () => {
  const list = ['example.com'];
  for (const own of ['https://example.com', 'https://app.example.com']) expect(apiKeyOriginAllowed(list, own), own).toBe(true);
  for (const other of ['https://badexample.com', 'https://example.com.evil.net', 'https://example.co', 'null', '', undefined])
    expect(apiKeyOriginAllowed(list, other), String(other)).toBe(false);
});

// Catches: a key tied to an address that passes when the address isn't known.
it('takes a key tied to an address only from there, and not when the address is unknown', () => {
  expect(() => assertApiKeyIp(['203.0.113.7'], '203.0.113.7')).not.toThrow();
  for (const from of ['203.0.113.8', '', null, undefined, 'not an address'])
    expect(() => assertApiKeyIp(['203.0.113.7'], from), String(from)).toThrow('not allowed from this IP');
  expect(() => assertApiKeyIp(['not an address'], 'not an address'), 'a list nobody can match').toThrow('not allowed from this IP');
});
