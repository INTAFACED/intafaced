import type { KycCapabilityState } from '@intafaced/contracts/identity-kyc-capabilities';
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { VenueIntent } from '@intafaced/venue-contracts';

export interface IdentityOrderGates {
  readonly restricted: boolean;
  readonly selfFrozen: boolean;
  readonly emailProof: 'accepted' | 'missing';
  readonly rankFeeDiscountBps?: number;
  /** Absent when an older identity service answered; callers must fall back to kyc.gates.read and never treat missing as active. */
  readonly tradeCrypto?: KycCapabilityState;
}

export interface TradingRestrictionRead {
  read(userId: string): Promise<IdentityOrderGates>;
}

export class TradingRestrictionUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TradingRestrictionUnavailable';
  }
}

const READ_MS = 3_000;

export function createIdentityTradingRestrictionRead(options: {
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  readonly fetchFn?: typeof globalThis.fetch;
}): TradingRestrictionRead {
  const sign = serviceCallSigner({
    service: 'svc-trade',
    audience: IDENTITY_TRADING_RESTRICTION.service,
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const fetcher: typeof fetch = (input, init) => fetchFn(input, { ...init, signal: AbortSignal.timeout(READ_MS) });
  return {
    async read(userId) {
      let reply;
      try {
        reply = await callHttpRecord(IDENTITY_TRADING_RESTRICTION, {
          baseUrl: options.baseUrl,
          input: undefined,
          params: { userId },
          sign,
          errorOf: (_path, status) => new TradingRestrictionUnavailable(`identity refused the trading restriction read (${status})`),
          fetcher,
        });
      } catch (err) {
        if (err instanceof TradingRestrictionUnavailable) throw err;
        throw new TradingRestrictionUnavailable('identity did not answer the trading restriction read');
      }
      if (reply.userId.toLowerCase() !== userId.toLowerCase())
        throw new TradingRestrictionUnavailable('identity answered the trading restriction read for another person');
      return {
        restricted: reply.restricted,
        selfFrozen: reply.selfFrozen,
        emailProof: reply.emailProof,
        ...(reply.rankFeeDiscountBps !== undefined ? { rankFeeDiscountBps: reply.rankFeeDiscountBps } : {}),
        ...(reply.tradeCrypto !== undefined ? { tradeCrypto: reply.tradeCrypto } : {}),
      };
    },
  };
}

export class MemoryTradingRestrictionRead implements TradingRestrictionRead {
  readonly restrictedUsers = new Set<string>();
  readonly selfFrozenUsers = new Set<string>();
  readonly unprovedUsers = new Set<string>();
  readonly rankFeeDiscountBps = new Map<string, number>();
  readonly tradeCryptoStates = new Map<string, KycCapabilityState>();
  down = false;
  async read(userId: string): Promise<IdentityOrderGates> {
    if (this.down) throw new TradingRestrictionUnavailable('TEST: identity down');
    const discount = this.rankFeeDiscountBps.get(userId);
    const tradeCrypto = this.tradeCryptoStates.get(userId);
    return {
      restricted: this.restrictedUsers.has(userId),
      selfFrozen: this.selfFrozenUsers.has(userId),
      emailProof: this.unprovedUsers.has(userId) ? 'missing' : 'accepted',
      ...(discount !== undefined ? { rankFeeDiscountBps: discount } : {}),
      ...(tradeCrypto !== undefined ? { tradeCrypto } : {}),
    };
  }
}

export function addsExposure(intent: VenueIntent): boolean {
  if (intent.kind === 'place_order') return !intent.reduceOnly;
  if (intent.kind === 'replace_order') return !intent.order.reduceOnly;
  if (intent.kind === 'place_orders') return intent.orders.some((order) => !order.reduceOnly);
  return false;
}
