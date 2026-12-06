import { describe, expect, it } from 'vitest';
import { formatAmount, LedgerError, stampPostAttempts } from '@intafaced/ledger-client';
import { closeHoldFailureAction, sumBuyFillNotional } from './close-position.js';

describe('S03 flatten hold', () => {
  it('two buy fills at different prices hold the sum of price times quantity', () => {
    const hold = sumBuyFillNotional([
      { price: '100', qty: '1' },
      { price: '120', qty: '1' },
    ]);
    expect(formatAmount(hold)).toBe('220');
    const firstPriceTimesTotalQty = sumBuyFillNotional([{ price: '100', qty: '2' }]);
    expect(formatAmount(hold)).not.toBe(formatAmount(firstPriceTimesTotalQty));
  });

  /** A refusal as the HTTP client throws it: stamped with how many attempts it made. */
  const refusal = (code: string, attempts = 1): LedgerError => {
    const err = new LedgerError(code, code);
    stampPostAttempts(err, attempts);
    return err;
  };

  it('an unknown ledger reply keeps the close row; a definite shortfall deletes the intent', () => {
    expect(closeHoldFailureAction(new Error('connect timeout'))).toBe('keep_recovery');
    expect(closeHoldFailureAction(refusal('ledger.insufficient_funds'))).toBe('delete_intent');
    expect(closeHoldFailureAction({ code: 'ledger.insufficient_funds' })).toBe('keep_recovery');
    // the same shortfall on the last of two attempts proves nothing about the first, nor does an uncounted one.
    expect(closeHoldFailureAction(refusal('ledger.insufficient_funds', 2))).toBe('keep_recovery');
    expect(closeHoldFailureAction(new LedgerError('short', 'ledger.insufficient_funds'))).toBe('keep_recovery');
  });

  it('a caller-binding refusal, raised before the key is read, stays in recovery, as does an unsent post', () => {
    // the door raises these before it looks the key up, so a post that booked and lost its reply can meet one
    // on retry; only the ledger engine's named refusals prove nothing booked (post-outcome.ts).
    expect(closeHoldFailureAction(refusal('ledger.caller_unbound'))).toBe('keep_recovery');
    expect(closeHoldFailureAction(refusal('ledger.caller_forbidden'))).toBe('keep_recovery');
    expect(closeHoldFailureAction(new LedgerError('lost reply', 'ledger.timeout'))).toBe('keep_recovery');
    const neverSent = Object.assign(new Error('never sent'), { cause: { code: 'ECONNREFUSED' } });
    stampPostAttempts(neverSent, 1);
    expect(closeHoldFailureAction(neverSent)).toBe('keep_recovery');
  });
});
