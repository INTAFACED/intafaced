import type { CampaignParticipant, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { campaignParticipantSchema, kycTierSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { LaunchError } from './errors.js';
import type { LaunchEvent } from './launch-service.js';

const KYC_TIERS = kycTierSchema.options;
type KycTier = (typeof KYC_TIERS)[number];

export interface EligibilityRule {
  minKycTier: KycTier;
  restrictedRegions: readonly string[];
}

function parseEligibilityRule(env: { TOKEN_LAUNCH_MIN_KYC_TIER?: string; TOKEN_LAUNCH_RESTRICTED_REGIONS?: string }): EligibilityRule {
  const tier = env.TOKEN_LAUNCH_MIN_KYC_TIER?.trim() ?? '';
  const regions = env.TOKEN_LAUNCH_RESTRICTED_REGIONS?.trim() ?? '';
  if (tier === '') throw new LaunchError('TOKEN_LAUNCH_MIN_KYC_TIER is not set', 'launch.min_kyc_tier_unset');
  if (!(KYC_TIERS as readonly string[]).includes(tier))
    throw new LaunchError('TOKEN_LAUNCH_MIN_KYC_TIER is not a tier', 'launch.min_kyc_tier_unset');
  if (regions === '') throw new LaunchError('TOKEN_LAUNCH_RESTRICTED_REGIONS is not set', 'launch.restricted_regions_unset');
  let restrictedRegions: string[] = [];
  if (regions !== 'none') {
    restrictedRegions = regions.split(',').map((r) => r.trim());
    if (restrictedRegions.some((r) => !/^[A-Z]{2}$/.test(r))) {
      throw new LaunchError('TOKEN_LAUNCH_RESTRICTED_REGIONS is not a list of two-letter regions', 'launch.restricted_regions_unset');
    }
  }
  return { minKycTier: tier as KycTier, restrictedRegions };
}

export type RequirementId = 'identity_verification' | 'region' | 'account_active' | 'main_account' | 'issuer_onboarded' | 'event_open';

export interface Requirement {
  id: RequirementId;
  met: boolean;
  required: string;
  actual: string;
}

export interface Eligibility {
  eventId: string;
  eligible: boolean;
  requirements: Requirement[];
}

function decideEligibility(
  rule: EligibilityRule,
  event: Pick<LaunchEvent, 'id' | 'status' | 'issuer'>,
  participant: CampaignParticipant,
  subAccount: boolean,
): Eligibility {
  const tierRank = (t: KycTier) => KYC_TIERS.indexOf(t);
  const restricted = rule.restrictedRegions.length > 0;
  const requirements: Requirement[] = [
    {
      id: 'identity_verification',
      met: tierRank(participant.kycTier) >= tierRank(rule.minKycTier),
      required: rule.minKycTier,
      actual: participant.kycTier,
    },
    {
      id: 'region',
      met: !restricted || (participant.region !== null && !rule.restrictedRegions.includes(participant.region)),
      required: restricted ? `not ${rule.restrictedRegions.join(', ')}` : 'any',
      actual: participant.region ?? 'unknown',
    },
    { id: 'account_active', met: participant.status === 'active', required: 'active', actual: participant.status },
    { id: 'main_account', met: !subAccount, required: 'main', actual: subAccount ? 'sub' : 'main' },
    { id: 'issuer_onboarded', met: event.issuer.state === 'onboarded', required: 'onboarded', actual: event.issuer.state },
    { id: 'event_open', met: event.status === 'open', required: 'open', actual: event.status },
  ];
  return { eventId: event.id, eligible: requirements.every((r) => r.met), requirements };
}

export interface ParticipantSource {
  read(userId: string): Promise<CampaignParticipant | null>;
}

export function unwiredParticipants(): ParticipantSource {
  return { read: async () => null };
}

export function createParticipantClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ParticipantSource {
  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-token', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async read(userId: string): Promise<CampaignParticipant | null> {
      const target = `${url}/internal/campaign-participant/${encodeURIComponent(userId)}`;
      let response: Response;
      try {
        response = await fetch(target, {
          method: 'GET',
          headers: {
            'content-type': 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        return null;
      }
      if (!response.ok) return null;
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return null;
      }
      const parsed = campaignParticipantSchema.safeParse(body);
      if (!parsed.success || parsed.data.userId.toLowerCase() !== userId.toLowerCase()) return null;
      return parsed.data;
    },
  };
}

export async function checkEligibility(
  env: { TOKEN_LAUNCH_MIN_KYC_TIER?: string; TOKEN_LAUNCH_RESTRICTED_REGIONS?: string },
  participants: ParticipantSource,
  event: Pick<LaunchEvent, 'id' | 'status' | 'issuer'>,
  principal: { userId: string; subAccount: boolean },
): Promise<Eligibility> {
  const rule = parseEligibilityRule(env);
  const participant = await participants.read(principal.userId);
  if (!participant) throw new LaunchError('The account could not be read from identity', 'launch.eligibility_unavailable');
  return decideEligibility(rule, event, participant, principal.subAccount);
}
