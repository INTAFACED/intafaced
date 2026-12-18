import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../shared/api';
import { isPreEffectRefusal } from './security-guards';

const refused = (code: string, status: number, reason: Extract<ApiResult<never>, { ok: false }>['reason']) =>
  ({ ok: false, reason, message: 'Two-factor verification', code, status }) as const;

describe('isPreEffectRefusal', () => {
  it('reads the factor gate (403 auth.mfa_required, 412 identity.step_up_required, 412 identity.security_locked) as refused before any change, for every factor change', () => {
    for (const kind of ['options', 'register', 'remove', 'setup', 'confirm'] as const) {
      expect(isPreEffectRefusal(kind, refused('auth.mfa_required', 403, 'forbidden'))).toBe(true);
      expect(isPreEffectRefusal(kind, refused('identity.step_up_required', 412, 'error'))).toBe(true);
      expect(isPreEffectRefusal(kind, refused('identity.security_locked', 412, 'error'))).toBe(true);
    }
  });
});
