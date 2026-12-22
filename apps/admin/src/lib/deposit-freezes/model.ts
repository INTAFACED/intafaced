import { depositFreezeAnswerSchema, depositUnfreezeAnswerSchema } from '@intafaced/contracts/pay-deposit-freezes';
import { DEPOSIT_ADDRESS, NETWORK_ID, REASON_MAX, REASON_MIN, UUID } from '@/lib/approval-fields';
import { isRecord } from '@intafaced/contracts/guards';

export interface DepositFreezeRequest {
  readonly userId: string;
  readonly networkId: string;
  readonly address: string;
  readonly reason: string;
}

export function readFreezeRequest(raw: unknown): DepositFreezeRequest | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== 'address,networkId,reason,userId') return null;
  if (typeof raw.userId !== 'string' || !UUID.test(raw.userId)) return null;
  if (typeof raw.networkId !== 'string' || !NETWORK_ID.test(raw.networkId)) return null;
  if (typeof raw.address !== 'string' || !DEPOSIT_ADDRESS.test(raw.address)) return null;
  if (typeof raw.reason !== 'string') return null;
  const reason = raw.reason.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return null;
  return { userId: raw.userId, networkId: raw.networkId, address: raw.address, reason };
}

export interface FreezeOutcome {
  readonly held: number;
  readonly creditedUntouched: number;
}

export function freezeDetail(address: string, outcome: FreezeOutcome): string {
  const held =
    outcome.held === 0
      ? 'No deposit to it was on its way, so nothing was held now; any that arrives is held until the freeze is lifted.'
      : `${outcome.held} deposit${outcome.held === 1 ? '' : 's'} on the way to it ${outcome.held === 1 ? 'is' : 'are'} on hold and not credited.`;
  const credited =
    outcome.creditedUntouched === 0
      ? ''
      : ` ${outcome.creditedUntouched} deposit${outcome.creditedUntouched === 1 ? ' was' : 's were'} already credited (or being credited) and stay${outcome.creditedUntouched === 1 ? 's' : ''} as ${outcome.creditedUntouched === 1 ? 'it is' : 'they are'}: to stop money already in the account, freeze the account under Account controls.`;
  return `svc-pay froze deposit address ${address}. ${held}${credited}`;
}

export function unfreezeDetail(address: string, released: number, credited: number): string {
  if (released === 0) return `svc-pay lifted the freeze on ${address}. No deposit was held by it.`;
  const waiting = released - credited;
  return `svc-pay lifted the freeze on ${address}. ${credited} held deposit${credited === 1 ? ' was' : 's were'} credited once${
    waiting > 0 ? `; ${waiting} still wait${waiting === 1 ? 's' : ''} for confirmations or a retry and will be credited once` : ''
  }.`;
}

export interface FreezeAnswer {
  readonly freezeId: string;
  readonly userId: string;
  readonly networkId: string;
  readonly address: string;
}

export function readFreezeAnswer(raw: unknown): (FreezeAnswer & FreezeOutcome) | null {
  const parsed = depositFreezeAnswerSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { freeze, held, creditedUntouched } = parsed.data;
  return { freezeId: freeze.id, userId: freeze.userId, networkId: freeze.networkId, address: freeze.address, held, creditedUntouched };
}

export function readUnfreezeAnswer(raw: unknown): (FreezeAnswer & { released: number; credited: number }) | null {
  const parsed = depositUnfreezeAnswerSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { freeze, released, credited } = parsed.data;
  return { freezeId: freeze.id, userId: freeze.userId, networkId: freeze.networkId, address: freeze.address, released, credited };
}
