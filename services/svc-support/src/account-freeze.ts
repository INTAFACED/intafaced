import type { ServiceAuthMode, ServiceSigner, SupportTicket } from '@intafaced/contracts';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import {
  IDENTITY_SUPPORT_ACCOUNT_FREEZE,
  IDENTITY_SUPPORT_ACCOUNT_FREEZE_RECORDS,
  SUPPORT_ACCOUNT_FREEZE_UNAVAILABLE,
  type SupportAccountFreezeInput,
  type SupportAccountFreezeRecords,
  type SupportAccountFreezeResult,
} from '@intafaced/contracts/support-account-freeze';
import { SupportError } from './support-service.js';
import { identitySecretSet } from './identity-grounding-honesty.js';

export interface IdentityAccountFreeze {
  freeze(input: SupportAccountFreezeInput): Promise<SupportAccountFreezeResult | null>;
  records(input: { userId: string; ticketId: string }): Promise<SupportAccountFreezeRecords | null>;
}

type TicketReader = {
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
};

export class AccountFreezes {
  constructor(
    private readonly support: TicketReader,
    private readonly identity: IdentityAccountFreeze | null,
  ) {}

  async request(operatorId: string, input: { ticketId: string; reason: string }): Promise<SupportAccountFreezeResult> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId: input.ticketId, asOperator: true });
    if (ticket.status === 'closed') throw new SupportError('a closed request takes no freeze', 'support.ticket_closed');
    if (!this.identity) throw unavailable();
    const answer = await this.identity.freeze({ userId: ticket.userId, ticketId: ticket.id, operatorId, reason: input.reason });
    if (!answer || answer.userId.toLowerCase() !== ticket.userId.toLowerCase()) throw unavailable();
    return answer;
  }

  async records(operatorId: string, input: { ticketId: string }): Promise<SupportAccountFreezeRecords> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId: input.ticketId, asOperator: true });
    if (!this.identity) throw unavailable();
    const answer = await this.identity.records({ userId: ticket.userId, ticketId: ticket.id });
    if (!answer || answer.records.some((row) => row.ticketId !== ticket.id)) throw unavailable();
    return answer;
  }
}

function unavailable(): SupportError {
  return new SupportError(
    'the identity service gave no answer, so no freeze is recorded',
    SUPPORT_ACCOUNT_FREEZE_UNAVAILABLE,
    'svc-identity',
  );
}

export function createIdentityAccountFreezeClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): IdentityAccountFreeze | null {
  if (!baseUrl || !identitySecretSet(internalSecret)) return null;
  const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  const errorOf = (path: string, status: number) => new Error(`${path} refused (${status})`);
  const fetcher: typeof fetch = (target, init) => fetch(target, { ...init, signal: AbortSignal.timeout(5_000) });
  return {
    async freeze(input) {
      try {
        return await callHttpRecord(IDENTITY_SUPPORT_ACCOUNT_FREEZE, { baseUrl, input, sign, errorOf, fetcher });
      } catch {
        return null;
      }
    },
    async records(input) {
      try {
        return await callHttpRecord(IDENTITY_SUPPORT_ACCOUNT_FREEZE_RECORDS, { baseUrl, input, sign, errorOf, fetcher });
      } catch {
        return null;
      }
    },
  };
}
