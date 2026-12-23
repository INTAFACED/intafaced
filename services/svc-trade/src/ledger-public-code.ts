import { type LedgerError } from '@intafaced/ledger-client';

export const SETTLEMENT_PENDING = 'trade.settlement_pending';

const POSTING_FROZEN_MESSAGE = 'Ledger posting is paused platform-wide';

const OWN_WORDS: Partial<Record<string, { readonly message: string; readonly code: string }>> = {
  'ledger.frozen': { message: POSTING_FROZEN_MESSAGE, code: SETTLEMENT_PENDING },
};

export const publicLedgerMessage = (err: LedgerError): string => OWN_WORDS[err.code]?.message ?? err.message;

export const publicLedgerCode = (err: LedgerError): string => OWN_WORDS[err.code]?.code ?? err.code;
