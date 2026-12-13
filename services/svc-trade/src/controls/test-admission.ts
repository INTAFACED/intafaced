import { randomUUID } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import type { CommittedOperationAdmission } from '@intafaced/contracts';
import { TradeService as ProductionTradeService } from '../spot/trade-service.js';
import {
  PositionService as ProductionPositionService,
  type OpenPositionInput,
  type SetLeverageInput,
} from '../futures/position-service.js';
import { CopyService as ProductionCopyService } from '../copy/copy-service.js';
import { OtcDeskService as ProductionOtcDeskService } from '../otc/otc-service.js';
import { StubEmailProof, principalFor } from '../spot/testing.js';
import { layered } from '../layered.js';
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
const bySql = new WeakMap<object, TradingAdmissionPort>();
function readyForSql(sql: object): TradingAdmissionPort {
  let port = bySql.get(sql);
  if (!port) {
    port = readyTestAdmission();
    bySql.set(sql, port);
  }
  return port;
}
export function layeredTradeService(
  ...layers: ReadonlyArray<(c: typeof ProductionTradeService) => typeof ProductionTradeService>
): typeof ProductionTradeService {
  return class TradeService extends layered(ProductionTradeService, ...layers) {
    constructor(...args: ConstructorParameters<typeof ProductionTradeService>) {
      const [sql, ledger, matching, perks, bus, options = {}] = args;
      super(sql, ledger, matching, perks, bus, {
        ...options,
        accountAdmission: options.accountAdmission ?? readyForSql(sql),
        emailProof: options.emailProof ?? new StubEmailProof(),
        allowUnpublishedPairRules: options.allowUnpublishedPairRules ?? true,
      });
    }
  };
}
export const TradeService = layeredTradeService();
export type TradeService = ProductionTradeService;

export function layeredPositionService(
  ...layers: ReadonlyArray<(c: typeof ProductionPositionService) => typeof ProductionPositionService>
): typeof ProductionPositionService {
  return class PositionService extends layered(ProductionPositionService, ...layers) {
    constructor(...args: ConstructorParameters<typeof ProductionPositionService>) {
      const [sql, ledger, deps] = args;
      super(sql, ledger, {
        ...deps,
        accountAdmission: deps.accountAdmission ?? readyForSql(sql),
        emailProof: deps.emailProof ?? new StubEmailProof(),
      });
    }
    override open(input: OpenPositionInput, principal?: Principal, context?: { readonly region?: string | null }) {
      return super.open(input, principal ?? principalFor(input.userId), context);
    }
    override setLeverage(input: SetLeverageInput, principal?: Principal) {
      return super.setLeverage(input, principal ?? principalFor(input.userId));
    }
  };
}
export const PositionService = layeredPositionService();
export type PositionService = ProductionPositionService;

export class CopyService extends ProductionCopyService {
  constructor(...args: ConstructorParameters<typeof ProductionCopyService>) {
    const [ledger, options = {}] = args;
    super(ledger, {
      ...options,
      accountAdmission: options.accountAdmission ?? readyTestAdmission(),
    });
  }
}
export class OtcDeskService extends ProductionOtcDeskService {
  constructor(...args: ConstructorParameters<typeof ProductionOtcDeskService>) {
    const [ledger, stakes, options = {}] = args;
    super(ledger, stakes, {
      ...options,
      accountAdmission: options.accountAdmission ?? readyTestAdmission(),
      emailProof: options.emailProof ?? new StubEmailProof(),
    });
  }
}
