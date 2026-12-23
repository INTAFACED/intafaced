import { KYC_TIERS, checkAccess, tierSatisfies, type KycTier, type ModuleId } from '@intafaced/config';
import type {
  KycGatedScreen,
  KycLadderFeature,
  KycLadderFeatureState,
  KycLevelRequirements,
  KycLevelsDescribeOutput,
  KycRequirementKey,
} from '@intafaced/contracts';
import { KYC_GATED_SCREENS, KYC_LADDER_FEATURES, kycRequirementKeySchema } from '@intafaced/contracts/identity-kyc-levels';

type Guard = { module: ModuleId; floor?: KycTier; perOffer?: true };

const KYC_FEATURE_GUARDS: Readonly<Record<KycLadderFeature, Guard>> = {
  deposit: { module: 'bank' },
  withdraw: { module: 'ledger' },
  trade: { module: 'trade', floor: 'basic' },
  card: { module: 'bank' },
  earn: { module: 'bank' },
  rewards: { module: 'campaigns', perOffer: true },
};

const KYC_SCREEN_GUARDS: Readonly<Record<KycGatedScreen, Guard>> = {
  deposit: { module: 'bank' },
  spaces: { module: 'bank' },
  person_to_person: { module: 'p2p' },
  value_change: { module: 'bank' },
  assistant_orders: { module: 'trade' },
};

export interface KycLadderSettings {
  readonly requirements: ReadonlyMap<KycTier, readonly KycRequirementKey[]>;
  readonly reviewHours: ReadonlyMap<KycTier, number>;
}

export const EMPTY_KYC_LADDER_SETTINGS: KycLadderSettings = { requirements: new Map(), reviewHours: new Map() };

const MAX_REVIEW_HOURS = 8760;

function tierOf(raw: string, setting: string): KycTier {
  const tier = raw.trim();
  if (!(KYC_TIERS as readonly string[]).includes(tier)) throw new Error(`${setting}: "${tier}" is not a verification level`);
  return tier as KycTier;
}

export function parseKycRequirementsByLevel(raw: string | undefined): ReadonlyMap<KycTier, readonly KycRequirementKey[]> {
  const setting = 'IDENTITY_KYC_REQUIREMENTS_BY_LEVEL';
  const out = new Map<KycTier, readonly KycRequirementKey[]>();
  if (raw === undefined || raw.trim() === '') return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${setting} must be a JSON object of level -> requirement keys`, { cause });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${setting} must be a JSON object`);
  for (const tier of KYC_TIERS)
    if ((raw.match(new RegExp(`"${tier}"\\s*:`, 'g')) ?? []).length > 1) throw new Error(`${setting}: ${tier} is set twice`);
  for (const [level, keys] of Object.entries(parsed)) {
    const tier = tierOf(level, setting);
    if (!Array.isArray(keys) || keys.length === 0) throw new Error(`${setting}: ${tier} must list at least one requirement`);
    const list: KycRequirementKey[] = [];
    for (const key of keys) {
      const ok = kycRequirementKeySchema.safeParse(key);
      if (!ok.success) throw new Error(`${setting}: ${tier} names an unknown requirement ${JSON.stringify(key)}`);
      if (list.includes(ok.data)) throw new Error(`${setting}: ${tier} names ${ok.data} twice`);
      list.push(ok.data);
    }
    out.set(tier, list);
  }
  return out;
}

export function parseKycReviewHoursByLevel(raw: string | undefined): ReadonlyMap<KycTier, number> {
  const setting = 'IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL';
  const out = new Map<KycTier, number>();
  if (raw === undefined || raw.trim() === '') return out;
  for (const part of raw.split(',')) {
    const [level, hours, extra] = part.split('=');
    if (level === undefined || hours === undefined || extra !== undefined) throw new Error(`${setting}: "${part}" is not level=hours`);
    const tier = tierOf(level, setting);
    if (out.has(tier)) throw new Error(`${setting}: ${tier} is set twice`);
    if (!/^\d+$/.test(hours.trim())) throw new Error(`${setting}: ${tier} must be whole hours`);
    const n = Number(hours.trim());
    if (n < 1 || n > MAX_REVIEW_HOURS) throw new Error(`${setting}: ${tier} must be 1 to ${MAX_REVIEW_HOURS} hours`);
    out.set(tier, n);
  }
  return out;
}

type GuardState = { state: 'allowed' } | { state: 'needs_level'; level: KycTier } | { state: 'blocked'; code: string };

function guardAt(guard: Guard, level: KycTier, region: string): GuardState {
  const decision = checkAccess({ module: guard.module, plane: 'fiat', region, kycTier: level });
  const floor = guard.floor ?? 'none';
  if (decision.allowed && tierSatisfies(level, floor)) return { state: 'allowed' };
  if (decision.allowed || decision.code === 'denied.kyc_required') {
    const required = decision.allowed ? floor : (decision.requiredTier ?? floor);
    return { state: 'needs_level', level: tierSatisfies(required, floor) ? required : floor };
  }
  return { state: 'blocked', code: decision.code };
}

function featureAt(feature: KycLadderFeature, level: KycTier, region: string): KycLadderFeatureState {
  const guard = KYC_FEATURE_GUARDS[feature];
  return { feature, ...guardAt(guard, level, region), perOffer: guard.perOffer === true };
}

function screenNeeds(screen: KycGatedScreen, region: string): KycTier | null {
  const now = guardAt(KYC_SCREEN_GUARDS[screen], 'none', region);
  return now.state === 'blocked' ? null : now.state === 'needs_level' ? now.level : 'none';
}

function requirementsFor(settings: KycLadderSettings, level: KycTier): KycLevelRequirements {
  const keys = settings.requirements.get(level);
  return keys ? { published: true, keys: [...keys] } : { published: false };
}

export function describeLevels(input: {
  held: KycTier;
  region: string;
  regionResolved: boolean;
  settings: KycLadderSettings;
}): KycLevelsDescribeOutput {
  return {
    held: input.held,
    region: input.region,
    regionResolved: input.regionResolved,
    levels: KYC_TIERS.map((level) => ({
      level,
      current: level === input.held,
      features: KYC_LADDER_FEATURES.map((feature) => featureAt(feature, level, input.region)),
      requirements: requirementsFor(input.settings, level),
      reviewHours: input.settings.reviewHours.get(level) ?? null,
    })),
    screens: KYC_GATED_SCREENS.map((screen) => ({ screen, needs: screenNeeds(screen, input.region) })),
  };
}
