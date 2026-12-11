import { checkAccess, type KycTier } from '@intafaced/config';
import type { Context } from '@intafaced/contracts';
import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import type { P2P_ELIGIBILITY_CHECK_IDS, P2P_ELIGIBILITY_STATES } from '@intafaced/contracts/p2p-procedures';

export type EligibilityCheckId = (typeof P2P_ELIGIBILITY_CHECK_IDS)[number];
export type EligibilityState = (typeof P2P_ELIGIBILITY_STATES)[number];

export interface EligibilityCheck {
  readonly id: EligibilityCheckId;
  readonly state: EligibilityState;
  readonly reason: string;
  readonly fix: string | null;
}

export type TakeGateCode = 'p2p.contact_required' | 'p2p.contact_unverifiable' | 'p2p.take_gate_unwired';

export class TakeGateError extends Error {
  constructor(
    message: string,
    readonly code: TakeGateCode,
  ) {
    super(message);
    this.name = 'TakeGateError';
  }
}

export interface ContactReader {
  emailConfirmed(ctx: Pick<Context, 'forwardedPrincipal'>): Promise<boolean>;
}

export function unwiredContactReader(): ContactReader {
  return {
    async emailConfirmed() {
      throw new TakeGateError('p2p.contact_unverifiable: IDENTITY_URL is unset', 'p2p.contact_unverifiable');
    },
  };
}

export function createIdentityContactReader(options: { identityUrl: string; fetcher?: typeof fetch; timeoutMs?: number }): ContactReader {
  const base = options.identityUrl.replace(/\/$/, '');
  return {
    async emailConfirmed(ctx) {
      const headers = forwardedPrincipalHeaders(ctx);
      if (Object.keys(headers).length === 0) {
        throw new TakeGateError('p2p.contact_unverifiable: no edge-signed principal on this request', 'p2p.contact_unverifiable');
      }
      let body: unknown;
      try {
        const response = await (options.fetcher ?? fetch)(trpcRecordRequest(IDENTITY_ME, base, undefined).url, {
          method: 'GET',
          redirect: 'error',
          headers,
          signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
        });
        if (!response.ok) throw new Error(`identity me answered ${response.status}`);
        body = await response.json();
      } catch (error) {
        throw new TakeGateError(
          `p2p.contact_unverifiable: ${error instanceof Error ? error.message : 'identity unreachable'}`,
          'p2p.contact_unverifiable',
        );
      }
      const me = trpcRecordReply(IDENTITY_ME, body);
      if (me?.emailVerified === undefined) {
        throw new TakeGateError('p2p.contact_unverifiable: identity me carried no emailVerified', 'p2p.contact_unverifiable');
      }
      return me.emailVerified;
    },
  };
}

export interface Eligibility {
  readonly checks: readonly EligibilityCheck[];
}

export interface TakeGate {
  eligibility(ctx: TakeGateContext): Promise<Eligibility>;
  assertCanTake(ctx: TakeGateContext): Promise<void>;
}

export type TakeGateContext = Pick<Context, 'forwardedPrincipal' | 'region'> & {
  readonly principal: { readonly userId: string; readonly tier: KycTier };
};

const KYC_FIX = '/verification';
const CONTACT_FIX = '/uc/account';

export function createTakeGate(deps: { contact: ContactReader }): TakeGate {
  async function contactCheck(ctx: TakeGateContext): Promise<EligibilityCheck> {
    try {
      return (await deps.contact.emailConfirmed(ctx))
        ? { id: 'contact', state: 'met', reason: 'contact.email_confirmed', fix: null }
        : { id: 'contact', state: 'not_met', reason: 'p2p.contact_required', fix: CONTACT_FIX };
    } catch (error) {
      if (error instanceof TakeGateError) return { id: 'contact', state: 'unknown', reason: error.code, fix: null };
      throw error;
    }
  }

  function matrixChecks(ctx: TakeGateContext): [EligibilityCheck, EligibilityCheck] {
    const decision = checkAccess({ module: 'p2p', plane: 'fiat', region: ctx.region, kycTier: ctx.principal.tier });
    if (decision.allowed) {
      return [
        { id: 'verification', state: 'met', reason: `tier.${ctx.principal.tier}`, fix: null },
        { id: 'jurisdiction', state: 'met', reason: 'region.allowed', fix: null },
      ];
    }
    if (decision.code === 'denied.kyc_required') {
      return [
        { id: 'verification', state: 'not_met', reason: 'denied.kyc_required', fix: KYC_FIX },
        { id: 'jurisdiction', state: 'met', reason: 'region.allowed', fix: null },
      ];
    }
    return [
      { id: 'verification', state: 'unknown', reason: decision.code, fix: null },
      { id: 'jurisdiction', state: 'not_met', reason: decision.code, fix: null },
    ];
  }

  async function eligibility(ctx: TakeGateContext): Promise<Eligibility> {
    const [verification, jurisdiction] = matrixChecks(ctx);
    const contact = await contactCheck(ctx);
    const deposit: EligibilityCheck = { id: 'deposit', state: 'met', reason: 'deposit.none_for_takers', fix: null };
    return { checks: [verification, contact, jurisdiction, deposit] };
  }

  return {
    eligibility,
    async assertCanTake(ctx) {
      const contact = await contactCheck(ctx);
      if (contact.state !== 'met') {
        if (contact.reason === 'p2p.contact_required') {
          throw new TakeGateError('p2p.contact_required: confirm your email address before taking an ad', 'p2p.contact_required');
        }
        throw new TakeGateError(
          `p2p.contact_unverifiable: identity could not say whether the email address is confirmed`,
          'p2p.contact_unverifiable',
        );
      }
    },
  };
}

export function unwiredTakeGate(): TakeGate {
  const refuse = (): never => {
    throw new TakeGateError('p2p.take_gate_unwired: no eligibility gate is installed', 'p2p.take_gate_unwired');
  };
  return { eligibility: refuse, assertCanTake: refuse };
}
