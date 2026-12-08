import { describe, expect, it } from 'vitest';
import { plainFailure } from './refusal';
import './payments/refusals';

describe('plainFailure', () => {
  it('never shows an unknown code', () => {
    const out = plainFailure({ ok: false, reason: 'error', code: 'pay.something_new', message: 'pay.something_new: boom' });
    if (!out.ok) expect(out.message).not.toMatch(/pay\./);
  });
});
