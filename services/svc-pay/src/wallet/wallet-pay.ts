import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { PayError, type PayErrorCode } from '../payment-service.js';

export type AttemptOutcome = 'requested' | 'accepted' | 'refused';

export interface WalletAttempt {
  outcome: AttemptOutcome;
  railRef: string | null;
}

export interface WalletPublish {
  networkFee: (assetId: string, chain: string, address: string) => string | null;
  withdrawalCap: (userId: string, assetId: string) => string | null;
}

export interface ChainReader {
  confirm(txHash: string): Promise<'confirmed' | 'down'>;
}

export interface WalletDeps {
  publish: WalletPublish;
  openHolds: (userId: string, assetId: string) => Promise<Amount>;
}

export function railRetryWhileRequested(outcome: string | null | undefined): 'unknown' | 'ask' {
  return outcome === 'requested' ? 'unknown' : 'ask';
}

export async function supportLabel(attempts: readonly WalletAttempt[], chainReader: ChainReader): Promise<'irreversible' | 'unknown'> {
  const latest = attempts[attempts.length - 1];
  if (latest?.outcome !== 'accepted' || !latest.railRef?.trim()) return 'unknown';
  try {
    return (await chainReader.confirm(latest.railRef)) === 'confirmed' ? 'irreversible' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export function failClosedWalletPublish(): WalletPublish {
  return {
    networkFee: () => null,
    withdrawalCap: () => null,
  };
}

function refuse(message: string, code: PayErrorCode, detail?: Record<string, unknown>): never {
  throw new PayError(message, code, detail);
}

function publishedAmount(raw: string | null | undefined): Amount | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return parseAmount(trimmed);
}

export class WalletPay {
  constructor(private readonly deps: WalletDeps) {}

  async estimateFee(input: { assetId: string; chain: string; address: string }): Promise<{
    fee: string;
    assetId: string;
    address: string;
    sent: false;
  }> {
    const fee = publishedAmount(this.deps.publish.networkFee(input.assetId, input.chain, input.address));
    if (fee === null) refuse('The network fee for this asset and address is not set', 'pay.wallet_fee_unset');
    return { fee: formatAmount(fee), assetId: input.assetId, address: input.address, sent: false };
  }

  async remainingCap(userId: string, assetId: string): Promise<string> {
    const cap = publishedAmount(this.deps.publish.withdrawalCap(userId, assetId));
    if (cap === null) refuse('The withdrawal cap is not set', 'pay.wallet_cap_unset');
    const open = await this.deps.openHolds(userId, assetId);
    const remaining = cap > open ? cap - open : 0n;
    return formatAmount(remaining);
  }
}
