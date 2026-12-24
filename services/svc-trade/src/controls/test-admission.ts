import { randomUUID } from 'node:crypto';
import type { CommittedOperationAdmission } from '@intafaced/contracts';
import { CopyService as ProductionCopyService } from '../copy/copy-service.js';
import { principalFor } from '../spot/testing.js';
import { canonicalPayload, type TradingAdmissionPort } from './trading-controls.js';
import { createHash } from 'node:crypto';

export function readyTestAdmission(): TradingAdmissionPort {
  const parents = new Map<string, { payload: unknown; admission: CommittedOperationAdmission; grantId: string }>();
  return {
    async admit(principal, { kind }, businessId, payload) {
      const admission: CommittedOperationAdmission = {
        operation: { service: 'svc-trade', kind, userId: principal.userId },
        businessId,
        payloadHash: 'sha256:' + createHash('sha256').update(canonicalPayload(payload)).digest('hex'),
        status: 'committed',
        admissionId: randomUUID(),
        admittedAt: new Date().toISOString(),
        identityVersion: '0',
        restrictionVersion: '0',
      };
      if (kind === 'strategy.start')
        parents.set(principal.userId + ':' + businessId, { payload, admission, grantId: admission.admissionId });
      return admission;
    },
    async admitStanding(userId, _instructionId, pass, businessId, payload) {
      return this.admit(principalFor(userId), pass, businessId, payload);
    },
    async original(userId, businessId) {
      return parents.get(userId + ':' + businessId) ?? null;
    },
    async resolve(userId, businessId) {
      return parents.get(userId + ':' + businessId) ?? null;
    },
  };
}

export class CopyService extends ProductionCopyService {
  constructor(...args: ConstructorParameters<typeof ProductionCopyService>) {
    const [ledger, options = {}] = args;
    super(ledger, {
      ...options,
      accountAdmission: options.accountAdmission ?? readyTestAdmission(),
    });
  }
}
