import { describe, expect, it } from 'vitest';
import { NotifyListLimitUnsetError, NOTIFY_LIST_LIMIT_UNSET, assertNotifyListLimit } from './notify-service.js';

describe('assertNotifyListLimit', () => {
  it('refuses blank / NaN / 0 — never invents 20', () => {
    expect(() => assertNotifyListLimit(undefined)).toThrow(NotifyListLimitUnsetError);
    expect(() => assertNotifyListLimit(null)).toThrow(NotifyListLimitUnsetError);
    expect(() => assertNotifyListLimit(Number.NaN)).toThrow(NotifyListLimitUnsetError);
    expect(() => assertNotifyListLimit(0)).toThrow(NotifyListLimitUnsetError);
    try {
      assertNotifyListLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(NotifyListLimitUnsetError);
      expect((e as NotifyListLimitUnsetError).code).toBe(NOTIFY_LIST_LIMIT_UNSET);
      expect((e as NotifyListLimitUnsetError).message).toBe(NOTIFY_LIST_LIMIT_UNSET);
      expect((e as NotifyListLimitUnsetError).message).not.toMatch(/20-row|default 20/i);
    }
  });

  it('owner-explicit 20 is allowed and caps at 100', () => {
    expect(assertNotifyListLimit(20)).toBe(20);
    expect(assertNotifyListLimit(1)).toBe(1);
    expect(assertNotifyListLimit(100)).toBe(100);
    expect(assertNotifyListLimit(101)).toBe(100);
  });
});
