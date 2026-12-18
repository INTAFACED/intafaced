import { describe, expect, it } from 'vitest';
import { InstrumentError } from './instruments.js';
import { InstrumentService, assertAccessLogLimit } from './instrument-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';
import { P2P_COPY, resolveP2pCopy } from './user-copy.js';

describe('instruments.accessLog limit unset refuse', () => {
  it('accessLogFor reads the log by the limit it was given, capped at 500', async () => {
    expect(() => assertAccessLogLimit(undefined)).toThrow(InstrumentError);
    expect(() => assertAccessLogLimit(Number.NaN)).toThrow(InstrumentError);
    expect(() => assertAccessLogLimit(0)).toThrow(InstrumentError);
    try {
      assertAccessLogLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(InstrumentError);
      expect((e as InstrumentError).code).toBe('p2p.access_log_limit_unset');
      expect((e as InstrumentError).message).toBe(resolveP2pCopy(P2P_COPY.accessLogLimitUnset));
      expect((e as InstrumentError).message).not.toMatch(/100-row|default 100/i);
    }
    {
      const instruments = new InstrumentService({} as never);
      await expect(instruments.accessLogFor('owner')).rejects.toMatchObject({
        code: 'p2p.access_log_limit_unset',
      });
      expect(assertAccessLogLimit(100)).toBe(100);
    }
    expect(assertAccessLogLimit(100)).toBe(100);
    expect(assertAccessLogLimit(1)).toBe(1);
    expect(assertAccessLogLimit(500)).toBe(500);
    expect(assertAccessLogLimit(501)).toBe(500);
    const { sql, calls } = recordingSql();
    const instruments = new InstrumentService(sql);
    await expect(instruments.accessLogFor('owner')).rejects.toMatchObject({ code: 'p2p.access_log_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(instruments.accessLogFor('owner', 100)).resolves.toEqual([]);
    await instruments.accessLogFor('owner', 501);
    expect(limitsOf(calls)).toEqual([100, 500]);
  });
});
