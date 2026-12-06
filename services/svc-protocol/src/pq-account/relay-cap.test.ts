import { describe, expect, it } from 'vitest';
import { perPersonRelaySends, relayCapFromSetting, relaySendKey, dayOf } from './relay-cap.js';

/** The owner's daily cap on the post-quantum relayer's sends, and one person's share of it. */
describe('relay cap setting and share', () => {
  it('reads a whole number of at least 1, leaves blank unset, and refuses anything else at boot', () => {
    expect(relayCapFromSetting(undefined)).toBeNull();
    expect(relayCapFromSetting('  ')).toBeNull();
    expect(relayCapFromSetting('50')).toBe(50);
    for (const bad of ['0', '-1', '1.5', 'TEST:50', '12345678', 'lots'])
      expect(() => relayCapFromSetting(bad)).toThrow(/PROTOCOL_PQ_RELAY_SENDS_PER_DAY.*Refusing to boot/);
  });

  it('gives one person a tenth of the day, at least one, and below the whole when the cap allows', () => {
    expect(perPersonRelaySends(1)).toBe(1);
    expect(perPersonRelaySends(2)).toBe(1);
    expect(perPersonRelaySends(20)).toBe(2);
    expect(perPersonRelaySends(1000)).toBe(100);
  });

  it('keys a send by the person and the exact call, on its UTC day', () => {
    const call = { to: '0x00000000000000000000000000000000000f4c70', data: '0x1234' } as const;
    expect(relaySendKey('u1', call)).toBe(relaySendKey('u1', { ...call }));
    expect(relaySendKey('u1', call)).not.toBe(relaySendKey('u2', call));
    expect(relaySendKey('u1', call)).not.toBe(relaySendKey('u1', { ...call, data: '0x1235' }));
    expect(relaySendKey('u1', call)).toMatch(/^pq-relay:u1:0x[0-9a-f]{64}$/);
    expect(dayOf(new Date('2026-12-06T23:59:59.999Z'))).toBe('2026-12-06');
  });
});
