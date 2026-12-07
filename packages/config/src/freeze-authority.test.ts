import { describe, expect, it } from 'vitest';
import { assertFreezeAuthority, inventFreezeOutsideLedger } from './freeze-authority.js';
import { enforcementOf } from './flags.js';

describe('assertFreezeAuthority', () => {
  it('refuses trade.spot — service-env is not a book freeze', () => {
    expect(enforcementOf('trade.spot').kind).toBe('service-env');
    const r = assertFreezeAuthority('trade.spot');
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('unreachable');
    expect(r.code).toBe('refuse.not_freeze_authority');
  });

  it('refuses unknown invent keys', () => {
    const r = assertFreezeAuthority('ops.inventFreeze');
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('unreachable');
    expect(r.code).toBe('refuse.unknown_flag');
  });
});

describe('inventFreezeOutsideLedger', () => {
  it('refuses free-prose freeze labels', () => {
    for (const label of ['trade freeze', 'pay freeze', 'freeze everything', 'module-kill']) {
      const r = inventFreezeOutsideLedger(label);
      expect(r.ok, label).toBe(false);
    }
  });
});
