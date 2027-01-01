import type { KycCapabilityState } from '@intafaced/contracts/identity-kyc-capabilities';
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { VenueIntent, VenueIntentKind } from '@intafaced/venue-contracts';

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

/**
 * What waits while somebody has their account frozen, for every kind of action there is. `money`: it takes money out of trading or to another account,
 * whoever owns that one: after a break-in nobody knows whose an address is. `gives`: it lets somebody else act. `orders`: only what opens something
 * (`addsExposure`). `terms`: how large a trade may get, what stands behind it and where its stop and target lie, which nobody needs to change to close one.
 * `behind`: only where it takes money away from a trade. `timer`: a clock that takes every order back, the stops too, waits; ending one goes on. A
 * sentence: it goes on, and why. A new kind has to be written down here before it can be prepared.
 */
export const WHILE_FROZEN: Readonly<
  Record<VenueIntentKind, 'money' | 'gives' | 'orders' | 'terms' | 'behind' | 'timer' | `goes on: ${string}`>
> = {
  withdraw: 'money',
  usd_send: 'money',
  sub_account_transfer: 'money',
  move_position: 'money',
  vault_transfer: 'money',
  staking_transfer: 'money',
  staking_delegate: 'money',
  borrow: 'money',
  approve_agent: 'gives',
  place_order: 'orders',
  place_orders: 'orders',
  replace_order: 'orders',
  amend_order: 'goes on: it only makes an order smaller, and never changes its price (`assertNoRaise`)',
  move_trigger: 'terms',
  update_leverage: 'terms',
  set_account_mode: 'terms',
  set_position_mode: 'terms',
  update_isolated_margin: 'behind',
  market_margin_transfer: 'behind',
  spot_perps_transfer: 'behind',
  cancel_order: 'goes on: it takes an order back, and no stop or target of an open trade (`assertExitsStay`)',
  cancel_orders: 'goes on: it takes orders back, and no stop or target of an open trade (`assertExitsStay`)',
  schedule_cancel: 'timer',
  revoke_agent: 'goes on: it ends what somebody else may do',
  create_sub_account: 'terms',
  repay: 'goes on: it makes a debt smaller, and what it frees stays in the account',
  approve_builder_fee: 'terms',
  set_referrer: 'terms',
  claim_rewards: 'goes on: it only brings money in',
};
export const movesMoneyAway = ({ kind }: Pick<VenueIntent, 'kind'>): boolean => WHILE_FROZEN[kind] === 'money';

/** Null: a freeze doesn't stop it, or it is an order or a permission and asked as one. */
export function heldInFreeze(intent: VenueIntent): 'money' | 'terms' | null {
  const is = WHILE_FROZEN[intent.kind];
  if (is === 'money' || is === 'terms') return is;
  const takes =
    (intent.kind === 'schedule_cancel' && !(intent.timeoutSec === 0 && intent.time === null)) ||
    (intent.kind === 'update_isolated_margin' && intent.direction !== 'add') ||
    (intent.kind === 'market_margin_transfer' && intent.direction !== 'into_market') ||
    (intent.kind === 'spot_perps_transfer' && intent.direction !== 'spot_to_perps');
  return takes ? 'terms' : null;
}
