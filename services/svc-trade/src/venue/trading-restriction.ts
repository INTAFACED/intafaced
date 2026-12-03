/**
 * Identity's trading restriction at the user-venue door (J-support-public-20 #7: "the app refuses the customer's new
 * orders"). The door relays the person's own signed venue order and asks no operation decision of identity, so it reads
 * the restriction itself, per order, through identity's record `IDENTITY_TRADING_RESTRICTION`, and keeps no copy. The
 * same answer says whether the person's email is proved (J-identity-01 #8), so the door makes both per-order checks with
 * one read of identity. A read that can't be made refuses the order too (fail closed). Cancels, withdrawals, grants and an amend (which
 * never raises an order, `assertNoRaise`) stay open, and so does an order that only reduces a position: they take risk
 * off, and a restricted person's own funds are never stranded on the venue by it.
 */
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { VenueIntent } from '@intafaced/venue-contracts';

/** Identity's per-order facts about one person, from one read. */
export interface IdentityOrderGates {
  /** True while identity refuses a new order for this person (`trade.account_restricted`). */
  readonly restricted: boolean;
  /** True while the person has an open self-freeze (`trade.account_frozen_self`), kept separate from `restricted`. */
  readonly selfFrozen: boolean;
  /** Whether the account's current email is proved; `missing` refuses a new order. */
  readonly emailProof: 'accepted' | 'missing';
  /** The person's live rank fee discount in bps from the same read, when identity answered it. */
  readonly rankFeeDiscountBps?: number;
}

export interface TradingRestrictionRead {
  /** The person's restriction and email proof now. Throws `TradingRestrictionUnavailable` when identity can't say. */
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
  readonly s2s?: { signer: ServiceSigner; mode: ServiceAuthMode };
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
      };
    },
  };
}

/** For tests: fixed sets of restricted, self-frozen and email-unproved people (everyone else is clear). */
export class MemoryTradingRestrictionRead implements TradingRestrictionRead {
  readonly restrictedUsers = new Set<string>();
  readonly selfFrozenUsers = new Set<string>();
  readonly unprovedUsers = new Set<string>();
  readonly rankFeeDiscountBps = new Map<string, number>();
  down = false;
  async read(userId: string): Promise<IdentityOrderGates> {
    if (this.down) throw new TradingRestrictionUnavailable('TEST: identity down');
    const discount = this.rankFeeDiscountBps.get(userId);
    return {
      restricted: this.restrictedUsers.has(userId),
      selfFrozen: this.selfFrozenUsers.has(userId),
      emailProof: this.unprovedUsers.has(userId) ? 'missing' : 'accepted',
      ...(discount !== undefined ? { rankFeeDiscountBps: discount } : {}),
    };
  }
}

/**
 * Whether an intent is a new order that adds exposure: a place, a batch or a replace, unless every order in it only
 * reduces a position. Everything else (a cancel, an amend that never raises, a withdrawal, a grant) takes risk off.
 */
export function addsExposure(intent: VenueIntent): boolean {
  if (intent.kind === 'place_order') return !intent.reduceOnly;
  if (intent.kind === 'replace_order') return !intent.order.reduceOnly;
  if (intent.kind === 'place_orders') return intent.orders.some((order) => !order.reduceOnly);
  return false;
}
