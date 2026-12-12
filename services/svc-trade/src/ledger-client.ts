import { createHttpLedgerClient } from '@intafaced/ledger-client';
import type { TradeLedger } from './trade-ledger.js';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { installPreTradeCredit } from './futures/pretrade-credit.js';

installPreTradeCredit();

export const LEDGER_CALL_DEADLINE_MS = 25_000;

export type { TradeLedger } from './trade-ledger.js';
export { tradeLedgerOver } from './trade-ledger.js';

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): TradeLedger {
  const options = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-trade', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    timeoutMs: LEDGER_CALL_DEADLINE_MS,
    deadlineMs: LEDGER_CALL_DEADLINE_MS,
  };
  return createHttpLedgerClient(options);
}
