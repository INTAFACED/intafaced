import type { AmountString } from './money.js';
import { InsufficientFundsError, LedgerError } from './types.js';

function wireAmount(value: unknown): AmountString | null {
  if (typeof value !== 'string') return null;
  if (value.trim() === '') return null;
  return value as AmountString;
}

export function rehydrateLedgerHttpError(path: string, status: number, detail: string): Error {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(detail) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  const code = typeof parsed?.code === 'string' ? parsed.code : null;
  const message = typeof parsed?.message === 'string' ? parsed.message : detail;
  const blob = `${code ?? ''} ${message} ${detail}`;

  const fundsText = /insufficient_funds|Insufficient \w+:/;
  const unnamedFunds = code === null && fundsText.test(blob);
  if (status === 400 && (code === 'ledger.insufficient_funds' || unnamedFunds)) {
    const fromMsg = message.match(/Insufficient (\S+): requested (\S+), available (\S+)/);
    const requested = wireAmount(fromMsg?.[2]) ?? wireAmount(parsed?.requested);
    const availableBalance = wireAmount(fromMsg?.[3]) ?? wireAmount(parsed?.availableBalance);
    if (requested !== null && availableBalance !== null) {
      const assetId = typeof parsed?.assetId === 'string' ? parsed.assetId : 'UNKNOWN';
      const accountId = typeof parsed?.accountId === 'string' ? parsed.accountId : 'unknown';
      return new InsufficientFundsError(accountId, fromMsg?.[1] ?? assetId, requested, availableBalance);
    }
  }

  if (code) return new LedgerError(message, code);

  return new Error(`svc-ledger ${path} failed (${status}): ${detail}`);
}
