import { createHash } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { COPY_MIRROR_CLIENT_ORDER_ID_MAX } from './auto-mirror-place.js';

export function copyCloseKey(followId: string, leaderFillId: string, partialQty: Amount | null): string {
  const whole = `copy.close:${followId}:${leaderFillId}`;
  return partialQty === null ? whole : `${whole}:${formatAmount(partialQty)}`;
}

export function copyCloseAttemptKey(closeKey: string, attempt: number): string {
  return attempt <= 1 ? closeKey : `${closeKey}#${attempt}`;
}

export function copyCloseClientOrderId(closeKey: string): string {
  if (closeKey.length <= COPY_MIRROR_CLIENT_ORDER_ID_MAX) return closeKey;
  return createHash('sha256').update(closeKey).digest('hex').slice(0, COPY_MIRROR_CLIENT_ORDER_ID_MAX);
}

export type CopyCloseRecord = {
  readonly closeKey: string;
  readonly followId: string;
  readonly leaderFillId: string;
  readonly followerOrderId: string;
  readonly clientOrderId: string;
  readonly symbol: string;
  readonly marketId: string;
  readonly qty: Amount;
  readonly price: Amount;
};

export type CopyCloseLatest = {
  readonly record: CopyCloseRecord;
  readonly attempts: number;
  readonly settled: boolean;
};

export type CopyClosePlaceInput = {
  readonly closeKey: string;
  readonly followId: string;
  readonly followerId: string;
  readonly leaderFillId: string;
  readonly symbol: string;
  readonly baseAsset: string;
  readonly qty: Amount;
};

export type CopyClosePort = {
  latest(followId: string, closeKey: string): Promise<CopyCloseLatest | null>;
  resume(principal: Principal, record: CopyCloseRecord): Promise<{ orderId: string }>;
  place(principal: Principal, input: CopyClosePlaceInput): Promise<{ orderId: string }>;
};
