import type {
  ServiceAuthMode,
  ServiceSigner,
  SupportTicket,
  SupportWithdrawalFreezeInput,
  SupportWithdrawalFreezeRecordsInput,
  SupportWithdrawalFreezeRecordsResult,
  SupportWithdrawalFreezeResult,
} from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import {
  SUPPORT_WITHDRAWAL_FREEZE_PATH,
  SUPPORT_WITHDRAWAL_FREEZE_RECORDS_PATH,
  supportWithdrawalFreezeRecordsResultSchema,
  supportWithdrawalFreezeResultSchema,
} from '@intafaced/contracts/support-withdrawal-freeze';
import { SupportError } from './support-service.js';
import { identitySecretSet } from './identity-grounding-honesty.js';

export const WITHDRAWAL_FREEZE_UNAVAILABLE = 'support.withdrawal_freeze_unavailable' as const;

export interface IdentityWithdrawalFreeze {
  freeze(input: SupportWithdrawalFreezeInput): Promise<SupportWithdrawalFreezeResult | null>;
  records(input: SupportWithdrawalFreezeRecordsInput): Promise<SupportWithdrawalFreezeRecordsResult | null>;
}

type TicketReader = {
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
};

export class WithdrawalFreezes {
  constructor(
    private readonly support: TicketReader,
    private readonly identity: IdentityWithdrawalFreeze | null,
  ) {}

  async request(operatorId: string, input: { ticketId: string; reason: string }): Promise<SupportWithdrawalFreezeResult> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId: input.ticketId, asOperator: true });
    if (ticket.status === 'closed') throw new SupportError('a closed request takes no freeze', 'support.ticket_closed');
    if (!this.identity) throw unavailable();
    const answer = await this.identity.freeze({ userId: ticket.userId, ticketId: ticket.id, operatorId, reason: input.reason });
    if (!answer || answer.lock.userId !== ticket.userId || !answer.lock.locked) throw unavailable();
    return answer;
  }

  async records(operatorId: string, input: { ticketId: string }): Promise<SupportWithdrawalFreezeRecordsResult> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId: input.ticketId, asOperator: true });
    if (!this.identity) throw unavailable();
    const answer = await this.identity.records({ userId: ticket.userId, ticketId: ticket.id });
    if (!answer || answer.records.some((row) => row.ticketId !== ticket.id)) throw unavailable();
    return answer;
  }
}

function unavailable(): SupportError {
  return new SupportError('the identity service gave no answer, so no freeze is recorded', WITHDRAWAL_FREEZE_UNAVAILABLE, 'svc-identity');
}

export function createIdentityWithdrawalFreezeClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): IdentityWithdrawalFreeze | null {
  if (!baseUrl || !identitySecretSet(internalSecret)) return null;
  const target = new URL(`${baseUrl.replace(/\/$/, '')}${SUPPORT_WITHDRAWAL_FREEZE_PATH}`);
  const recordsTarget = new URL(`${baseUrl.replace(/\/$/, '')}${SUPPORT_WITHDRAWAL_FREEZE_RECORDS_PATH}`);
  const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async freeze(input) {
      const body = JSON.stringify(input);
      try {
        const res = await fetch(target, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...sign(body, { method: 'POST', url: target, contentType: 'application/json' }),
          },
          body,
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) return null;
        const parsed = supportWithdrawalFreezeResultSchema.safeParse(await res.json());
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    async records(input) {
      const body = JSON.stringify(input);
      try {
        const res = await fetch(recordsTarget, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...sign(body, { method: 'POST', url: recordsTarget, contentType: 'application/json' }),
          },
          body,
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) return null;
        const parsed = supportWithdrawalFreezeRecordsResultSchema.safeParse(await res.json());
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
  };
}
