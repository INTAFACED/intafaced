import { describe, expect, it } from 'vitest';
import {
  NotifyOperatorDeliveriesLimitUnsetError,
  NOTIFY_OPERATOR_DELIVERIES_LIMIT_UNSET,
  assertOperatorDeliveriesLimit,
} from './notify-service.js';

describe('assertOperatorDeliveriesLimit', () => {
  it('refuses blank / NaN / 0 — never invents 50', () => {
    expect(() => assertOperatorDeliveriesLimit(undefined)).toThrow(NotifyOperatorDeliveriesLimitUnsetError);
    expect(() => assertOperatorDeliveriesLimit(null)).toThrow(NotifyOperatorDeliveriesLimitUnsetError);
    expect(() => assertOperatorDeliveriesLimit(Number.NaN)).toThrow(NotifyOperatorDeliveriesLimitUnsetError);
    expect(() => assertOperatorDeliveriesLimit(0)).toThrow(NotifyOperatorDeliveriesLimitUnsetError);
    try {
      assertOperatorDeliveriesLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(NotifyOperatorDeliveriesLimitUnsetError);
      expect((e as NotifyOperatorDeliveriesLimitUnsetError).code).toBe(NOTIFY_OPERATOR_DELIVERIES_LIMIT_UNSET);
      expect((e as NotifyOperatorDeliveriesLimitUnsetError).message).toBe(NOTIFY_OPERATOR_DELIVERIES_LIMIT_UNSET);
      expect((e as NotifyOperatorDeliveriesLimitUnsetError).message).not.toMatch(/50-row|default 50/i);
    }
  });

  it('owner-explicit 50 is allowed and caps at 200', () => {
    expect(assertOperatorDeliveriesLimit(50)).toBe(50);
    expect(assertOperatorDeliveriesLimit(1)).toBe(1);
    expect(assertOperatorDeliveriesLimit(200)).toBe(200);
    expect(assertOperatorDeliveriesLimit(201)).toBe(200);
  });
});
