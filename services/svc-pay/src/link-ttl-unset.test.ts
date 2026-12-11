import { describe, expect, it } from 'vitest';
import { payEnv } from './env.testkit.js';


describe('PAY_LINK_DEFAULT_TTL_DAYS unset refuse', () => {
  it('the boot settings refuse a blank default lifetime rather than defaulting it to 30', () => {
    for (const blank of [undefined, '', ' ', '0', '3651']) {
      expect(() => payEnv({ PAY_LINK_DEFAULT_TTL_DAYS: blank })).toThrow(/PAY_LINK_DEFAULT_TTL_DAYS/);
    }
    expect(payEnv({ PAY_LINK_DEFAULT_TTL_DAYS: '30' }).PAY_LINK_DEFAULT_TTL_DAYS).toBe(30);
    expect(payEnv({ PAY_LINK_DEFAULT_TTL_DAYS: '1' }).PAY_LINK_DEFAULT_TTL_DAYS).toBe(1);
  });


});

describe('PAY_LINK_MAX_TTL_DAYS unset refuse', () => {
  it('the boot settings refuse a blank maximum lifetime rather than defaulting it to 365', () => {
    for (const blank of [undefined, '', ' ', '0', '3651']) {
      expect(() => payEnv({ PAY_LINK_MAX_TTL_DAYS: blank })).toThrow(/PAY_LINK_MAX_TTL_DAYS/);
    }
    expect(payEnv({ PAY_LINK_MAX_TTL_DAYS: '365' }).PAY_LINK_MAX_TTL_DAYS).toBe(365);
    expect(payEnv({ PAY_LINK_MAX_TTL_DAYS: '3650' }).PAY_LINK_MAX_TTL_DAYS).toBe(3650);
  });


});
