import { describe, expect, it } from 'vitest';
import { takeFailureKind, takeRefusalIsDefinite } from './p2p-model';

describe('P2P take requirements', () => {
  it('a refused take for contact is its own kind, and proof nothing was placed', () => {
    expect(takeFailureKind({ reason: 'forbidden', code: 'p2p.contact_required', status: 403 })).toBe('contact');
    expect(takeRefusalIsDefinite({ reason: 'forbidden', code: 'p2p.contact_required', status: 403 })).toBe(true);
    // A precondition refusal is normally "may have happened"; these gate codes run before anything is reserved. The
    // client reads a 412 as reason "error".
    for (const code of ['p2p.contact_unverifiable', 'p2p.take_gate_unwired']) {
      expect(takeRefusalIsDefinite({ reason: 'error', code, status: 412 })).toBe(true);
      expect(takeFailureKind({ reason: 'error', code, status: 412 })).toBe('unchecked');
    }
  });
});
