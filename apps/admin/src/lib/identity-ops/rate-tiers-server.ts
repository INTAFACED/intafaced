import 'server-only';
import {
  rateCostsOutputSchema,
  type RateCostsOutput,
  type RateTierDeskOutput,
  type RateTierSetInput,
} from '@intafaced/contracts/api-rate-limits';
import {
  IDENTITY_API_RATE_TIER_DESK_READ,
  IDENTITY_API_RATE_TIER_DESK_SET,
} from '@intafaced/contracts/identity-api-rate-tier-desk-procedures';
import { type FounderCallContext, type FounderCallResult, partFrom, type Part, type PartLabels, founderRecordCall } from '@/lib/desk';

/**
 * The founders' rate-limit view (DV-limits-01, J-developer-18 #1 #2): the tiers in force and their audit, svc-identity's
 * answer; and the cost per route, svc-edge's published table as that edge enforces it. Each part fails on its own.
 */
export interface RateTierView {
  readonly asOf: string;
  readonly tiers: Part<RateTierDeskOutput>;
  readonly costs: Part<RateCostsOutput>;
}

const LABELS: PartLabels = {
  service: 'svc-identity',
  forbiddenMessage:
    'Your console session cannot read the rate-limit tiers. The tiers need the support operator permission (support:ops) on a founder sign-in.',
};

const TIMEOUT_MS = 8_000;

/** svc-edge's published cost table: public, so it is read without the founder's token. */
export async function readRouteCosts(edgeUrl: string): Promise<Part<RateCostsOutput>> {
  const failed = (message: string): Part<RateCostsOutput> => ({ kind: 'failed', message, code: null, notBuilt: false, forbidden: false });
  let body: unknown;
  try {
    const res = await fetch(`${edgeUrl}/api/edge/rate-limits/costs`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return failed(`svc-edge answered ${res.status} for its cost table.`);
    body = await res.json();
  } catch {
    return failed('svc-edge did not answer.');
  }
  const parsed = rateCostsOutputSchema.safeParse(body);
  return parsed.success ? { kind: 'ok', data: parsed.data } : failed('svc-edge answered in a shape this console does not understand.');
}

export async function loadRateTiers(ctx: FounderCallContext, now: Date = new Date()): Promise<RateTierView> {
  const [tiers, costs] = await Promise.all([
    founderRecordCall(ctx, IDENTITY_API_RATE_TIER_DESK_READ, undefined),
    readRouteCosts(ctx.config.edgeUrl),
  ]);
  return { asOf: now.toISOString(), tiers: partFrom(tiers, (desk) => desk, LABELS), costs };
}

/** Set one tier as the signed-in founder: svc-identity records the founder from the verified session, never from this console. */
export function setRateTier(ctx: FounderCallContext, input: RateTierSetInput): Promise<FounderCallResult<RateTierDeskOutput>> {
  return founderRecordCall(ctx, IDENTITY_API_RATE_TIER_DESK_SET, input);
}
