import { describe, expect, it } from 'vitest';
import { parseFleetAction } from './model';

describe('the agent fleet desk route body (AG-registry-01, AG-control-02)', () => {
  it('takes an audit log read with nothing else', () => {
    expect(parseFleetAction({ action: 'audit' })).toEqual({ action: 'audit' });
  });

  it('still refuses a switch without its request id or reference', () => {
    expect(parseFleetAction({ action: 'restore', ref: 'own:x' })).toBeNull();
    expect(parseFleetAction({ action: 'restore', requestId: 'agents-fleet:restore:1' })).toBeNull();
  });
});
