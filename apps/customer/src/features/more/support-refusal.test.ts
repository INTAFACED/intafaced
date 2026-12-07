import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../shared/api';
import { plainSupportResult, supportRefusalKey } from './support-refusal';

const fail = (over: Partial<Extract<ApiResult<unknown>, { ok: false }>>): Extract<ApiResult<unknown>, { ok: false }> => ({
  ok: false,
  reason: 'error',
  message: '',
  ...over,
});

describe('which sentence answers a support refusal', () => {
  it('leaves an unconfirmed outcome exactly as it came, so "we do not know" is never rewritten as "it failed"', () => {
    for (const reason of ['uncertain', 'aborted', 'unreachable'] as const) {
      const failure = fail({ reason, message: 'support.already_rated' });
      expect(supportRefusalKey(failure)).toBeNull();
      expect(plainSupportResult(failure)).toBe(failure);
    }
  });
});
