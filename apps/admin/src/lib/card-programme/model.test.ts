import { describe, expect, it } from 'vitest';
import { ACTIONS, readAction } from './model';

describe('card programme desk model (J-bank-26)', () => {
  it('posts only the listed steps, each to its svc-bank procedure', () => {
    expect(readAction({ action: 'ruleCreate', body: { ruleKey: 'k' } })).toEqual({ action: 'ruleCreate', body: { ruleKey: 'k' } });
    expect(ACTIONS.ruleCreate.path).toBe('ops.cardProgrammeRuleCreate');
    expect(readAction({ action: 'export' })).toEqual({ action: 'export', body: undefined });
    expect(ACTIONS.export.path).toBe('ops.cardProgrammeExport');
    expect(readAction({ action: 'configure', body: { key: 'fees', value: {} } })).toEqual({
      action: 'configure',
      body: { key: 'fees', value: {} },
    });
    expect(readAction({ action: 'cardAuthorize', body: {} })).toBeNull();
    expect(readAction({ action: 'toString', body: {} })).toBeNull();
    expect(readAction({ action: 'export', body: {} })).toBeNull();
    expect(readAction({ action: 'configure' })).toBeNull();
    expect(Object.values(ACTIONS).every((r) => r.path.startsWith('ops.cardProgramme'))).toBe(true);
  });

});
