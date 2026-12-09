import { beforeEach, describe, expect, it } from 'vitest';
import { LedgerError, stampPostAttempts } from '@intafaced/ledger-client';
import { closeHoldFailureAction } from '../spot/close-position.js';

describe('aggregate haircut credit inside open', () => {
  beforeEach(() => {
    process.env.TRADE_FUTURES_ENABLED = 'true';
    process.env.TRADE_FUTURES_JOBS_ENABLED = 'true';
    process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
  });

  it('closeHoldFailureAction deletes only a LedgerError in the definite set', () => {
    // One attempt, refused by name, as the HTTP client throws it.
    const ownerSpace = new LedgerError('owner space', 'ledger.owner_identity_space');
    stampPostAttempts(ownerSpace, 1);
    expect(closeHoldFailureAction(ownerSpace)).toBe('delete_intent');
    expect(closeHoldFailureAction({ code: 'ledger.insufficient_funds' })).toBe('keep_recovery');
  });
});
