import { LedgerError, POST_ATTEMPTS_FIELD, stampPostAttempts } from '@intafaced/ledger-client';

export const POSTING_FROZEN = 'posting_frozen';
export const SETTLEMENT_PENDING = 'trade.settlement_pending';

export const POSTING_FROZEN_MESSAGE = 'Ledger posting is paused platform-wide';

const OWN_WORDS: Partial<Record<string, { readonly message: string; readonly beforeEngine: string; readonly otherwise: string }>> = {
  'ledger.frozen': { message: POSTING_FROZEN_MESSAGE, beforeEngine: POSTING_FROZEN, otherwise: SETTLEMENT_PENDING },
};

export class FrozenBeforeEngineError extends LedgerError {
  constructor(readonly original: LedgerError) {
    super(original.message, original.code);
    this.name = 'LedgerError';
    this.cause = original;
    const attempts: unknown = Reflect.get(original, POST_ATTEMPTS_FIELD);
    if (typeof attempts === 'number') stampPostAttempts(this, attempts);
  }
}

export function refusedBeforeEngine(err: unknown): unknown {
  if (!(err instanceof LedgerError) || err instanceof FrozenBeforeEngineError) return err;
  return OWN_WORDS[err.code] ? new FrozenBeforeEngineError(err) : err;
}

export function publicLedgerMessage(err: LedgerError): string {
  return OWN_WORDS[err.code]?.message ?? err.message;
}

export function publicLedgerCode(err: LedgerError): string {
  const own = OWN_WORDS[err.code];
  if (!own) return err.code;
  return err instanceof FrozenBeforeEngineError ? own.beforeEngine : own.otherwise;
}
