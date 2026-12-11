import { MODULES, type ModuleId, type Plane } from './modules.js';
import { isExplicitDevOrTest, isUserAssignedRegionCode } from './app-env.js';
import {
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_REFUSE_FIXTURE,
  SCREENING_REFUSE_UNCONFIGURED,
  SCREENING_REVIEWED_EMPTY,
  SANCTIONED_ROWS_SOURCE_SIGNED,
  SANCTIONED_ROWS_SOURCE_UNSIGNED,
  ScreeningMoneyPostureError,
  envScreeningList,
  evaluateScreeningMoneyPosture,
  isSubdivisionCode,
  regionCodeChain,
  screeningMoneyGrade,
  type BlockAuthority,
  type ScreenedRegion,
  type ScreeningDeclaration,
  type ScreeningList,
  type ScreeningMoneyGrade,
} from './screening.js';

export const KYC_TIERS = ['none', 'basic', 'full', 'institutional'] as const;
export type KycTier = (typeof KYC_TIERS)[number];

const TIER_ORDER: Readonly<Record<KycTier, number>> = { none: 0, basic: 1, full: 2, institutional: 3 };

export function tierSatisfies(held: KycTier, required: KycTier): boolean {
  return TIER_ORDER[held] >= TIER_ORDER[required];
}

export type RuleStatus =
  | 'open'
  | 'restricted'
  | 'blocked';

export interface JurisdictionRule {
  readonly status: RuleStatus;
  readonly minTier: KycTier;
  readonly limitMultiplier?: number;
  readonly notes?: string;
  readonly reviewedBy?: string;
  readonly reviewedAt?: string;
}

export type RegionCode = string;

export interface JurisdictionEntry {
  readonly region: RegionCode;
  readonly blocked?: boolean;
  readonly reason?: string;
  readonly modules?: Partial<Record<ModuleId, JurisdictionRule>>;
  readonly reviewedBy?: string;
  readonly reviewedAt?: string;
}

const OPEN_BASIC: JurisdictionRule = { status: 'open', minTier: 'basic' };
const OPEN_FULL: JurisdictionRule = { status: 'open', minTier: 'full' };
const BLOCKED: JurisdictionRule = { status: 'blocked', minTier: 'institutional' };

export const DEFAULT_MODULE_RULES: Readonly<Record<ModuleId, JurisdictionRule>> = {
  dex: { status: 'open', minTier: 'none' },
  edge: { status: 'open', minTier: 'none' },
  identity: { status: 'open', minTier: 'none' },
  ledger: OPEN_BASIC,
  token: OPEN_BASIC,
  matching: { status: 'open', minTier: 'none' },
  trade: OPEN_BASIC,
  execution: { status: 'open', minTier: 'none' },
  ws: { status: 'open', minTier: 'none' },
  pay: OPEN_FULL,
  p2p: OPEN_BASIC,
  blueprint: { status: 'open', minTier: 'none' },
  bank: OPEN_FULL,
  launch: OPEN_FULL,
  academy: { status: 'open', minTier: 'none' },
  market: OPEN_BASIC,
  'mining-pool': OPEN_BASIC,
  agents: { status: 'open', minTier: 'none' },
  'core-ops': { status: 'open', minTier: 'none' },
  support: { status: 'open', minTier: 'none' },
  tax: { status: 'open', minTier: 'none' },
  quant: { status: 'open', minTier: 'none' },
  campaigns: { status: 'open', minTier: 'none' },
  notify: { status: 'open', minTier: 'none' },
  chain: { status: 'open', minTier: 'none' },
  indexer: { status: 'open', minTier: 'none' },
  bridge: OPEN_FULL,
  protocol: { status: 'open', minTier: 'none' },
};

export const JURISDICTION_MATRIX: readonly JurisdictionEntry[] = [
  { region: '*' },

  {
    region: 'GB',
    modules: {
      trade: {
        status: 'restricted',
        minTier: 'full',
        limitMultiplier: 1,
        notes: 'Leveraged products restricted for retail — confirm scope with counsel.',
      },
    },
  },
  // The launch default for blocked places is Hyperliquid's own restricted list. Its terms
  // (https://app.hyperliquid.xyz/terms, "Last updated on June 15, 2026", read 9 Nov 2026), clause 1.6: "Restricted
  // Persons include: (a) persons or entities who reside in, are located in, are incorporated in, or have a registered
  // office in the United States of America or Ontario, Canada; (b) ... jurisdictions subject to applicable economic
  // and trade sanctions or export control laws and regulations (collectively, "Restricted Territories"); and (c)
  // citizens of Restricted Territories, regardless of their location."
  //
  // (a) is the two business blocks below, on the per-country switch, which takes ISO 3166-2 subdivision rows so a
  // region can be blocked without its country. (b) and (c) are the screening list (`SANCTIONED_LIST_ROWS`, or the
  // operator's `INTAFACED_SANCTIONS_REGIONS` override, screening.ts), never this file: residence there refuses through `checkAccess`,
  // citizenship through `checkCitizenship`. A business block never satisfies the screening guard.
  //
  // The US is not served at launch, on every module and plane (8 Nov 2026).
  {
    region: 'US',
    blocked: true,
    reason: 'The United States is not served at launch.',
  },
  {
    region: 'CA-ON',
    blocked: true,
    reason: 'Ontario, Canada is not served at launch.',
  },
];

const BY_REGION = new Map(JURISDICTION_MATRIX.map((e) => [e.region.toUpperCase(), e]));

export const BUSINESS_BLOCK_SOURCE = 'JURISDICTION_MATRIX';

/**
 * A region the BUSINESS refuses to serve. Deliberately not a `ScreenedRegion`.
 *
 * Two types rather than one flag on a shared type, because a shared type is
 * what let a matrix entry be counted as counsel's work. These cannot be
 * assigned into each other's collections, so re-merging them is a change
 * somebody has to write on purpose and defend in review — not a one-line
 * `filter().map()` that nobody reads again.
 */
export interface BusinessBlock {
  readonly region: RegionCode;
  readonly reason?: string;
  readonly source: string;
  readonly authority: 'business';
}

export function businessBlocksFrom(entries: readonly JurisdictionEntry[]): readonly BusinessBlock[] {
  return entries
    .filter((e) => e.blocked === true)
    .map((e) => ({ region: e.region.toUpperCase(), reason: e.reason, source: BUSINESS_BLOCK_SOURCE, authority: 'business' as const }));
}

export const SHIPPED_BUSINESS_BLOCKS: readonly BusinessBlock[] = businessBlocksFrom(JURISDICTION_MATRIX);

export const TEST_BUSINESS_BLOCKS_ENV = 'INTAFACED_TEST_BUSINESS_BLOCKS';
export const TEST_BUSINESS_BLOCK_REASON = 'TEST region, not served at launch';
export const TEST_BUSINESS_BLOCK_SOURCE = `TEST:${TEST_BUSINESS_BLOCKS_ENV}`;

export function testBusinessBlocksFromEnv(env: Record<string, string | undefined> = process.env): readonly BusinessBlock[] {
  const raw = env[TEST_BUSINESS_BLOCKS_ENV]?.trim() ?? '';
  if (raw === '' || !isExplicitDevOrTest(env.APP_ENV)) return [];
  return raw.split(',').map((item) => {
    const m = /^TEST:([A-Za-z]{2})$/.exec(item.trim());
    if (!m || !isUserAssignedRegionCode(m[1]!)) {
      throw new Error(`${TEST_BUSINESS_BLOCKS_ENV}: each entry must be TEST:<a user-assigned ISO code such as AA> (value not shown)`);
    }
    return {
      region: m[1]!.toUpperCase(),
      reason: TEST_BUSINESS_BLOCK_REASON,
      source: TEST_BUSINESS_BLOCK_SOURCE,
      authority: 'business' as const,
    };
  });
}

let activeBusinessCache: { raw: string | undefined; appEnv: string | undefined; blocks: readonly BusinessBlock[] } | null = null;

export function activeBusinessBlocks(env: Record<string, string | undefined> = process.env): readonly BusinessBlock[] {
  const raw = env[TEST_BUSINESS_BLOCKS_ENV];
  if (activeBusinessCache && activeBusinessCache.raw === raw && activeBusinessCache.appEnv === env.APP_ENV)
    return activeBusinessCache.blocks;
  const test = testBusinessBlocksFromEnv(env);
  const blocks = test.length === 0 ? SHIPPED_BUSINESS_BLOCKS : [...SHIPPED_BUSINESS_BLOCKS, ...test];
  activeBusinessCache = { raw, appEnv: env.APP_ENV, blocks };
  return blocks;
}

let businessLookupCache: { blocks: readonly BusinessBlock[]; byRegion: ReadonlyMap<string, BusinessBlock> } | null = null;

function canonicalRegion(region: RegionCode): string {
  return region.trim().toUpperCase();
}

function isUnresolvedRegionCode(code: string): boolean {
  return code === '' || code === UNRESOLVED_REGION;
}

export function businessBlockFor(
  region: RegionCode,
  business: readonly BusinessBlock[] = SHIPPED_BUSINESS_BLOCKS,
): BusinessBlock | undefined {
  const code = canonicalRegion(region);
  if (isUnresolvedRegionCode(code)) return undefined;
  if (!businessLookupCache || businessLookupCache.blocks !== business) {
    businessLookupCache = { blocks: business, byRegion: new Map(business.map((b) => [b.region, b])) };
  }
  const byRegion = businessLookupCache.byRegion;
  for (const c of regionCodeChain(code)) {
    const hit = byRegion.get(c);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Regions this file refuses for commercial or licensing reasons.
 *
 * Surfaced separately from `screeningStatus().blockedRegions` on purpose: an
 * operator counting "regions we block" must be able to see which of them are a
 * legal control and which are a business choice, because only one of those is
 * counsel's to change.
 */
export function businessBlockedRegions(business: readonly BusinessBlock[] = SHIPPED_BUSINESS_BLOCKS): readonly RegionCode[] {
  return business.map((b) => b.region);
}

export function activeScreeningList(env: Record<string, string | undefined> = process.env): ScreeningList {
  return envScreeningList(env);
}

let lookupCache: { list: ScreeningList; byRegion: ReadonlyMap<string, ScreenedRegion> } | null = null;

function screenedRegion(list: ScreeningList, region: RegionCode): ScreenedRegion | undefined {
  const code = canonicalRegion(region);
  if (isUnresolvedRegionCode(code)) return undefined;
  if (!lookupCache || lookupCache.list !== list) {
    lookupCache = { list, byRegion: new Map(list.regions.map((r) => [r.region, r])) };
  }
  const byRegion = lookupCache.byRegion;
  for (const c of regionCodeChain(code)) {
    const hit = byRegion.get(c);
    if (hit) return hit;
  }
  return undefined;
}

export function hasSubdivisionRows(
  country: RegionCode,
  screening: ScreeningList = activeScreeningList(),
  business: readonly BusinessBlock[] = activeBusinessBlocks(),
): boolean {
  const prefix = `${canonicalRegion(country)}-`;
  if (prefix.length !== 3) return false;
  return (
    business.some((b) => b.region.startsWith(prefix) && isSubdivisionCode(b.region)) ||
    screening.regions.some((r) => r.region.startsWith(prefix) && isSubdivisionCode(r.region))
  );
}

export interface ScreeningProvenance {
  readonly listConfigured: boolean;
  readonly declaration: ScreeningDeclaration;
  readonly blockedRegionCount: number;
  readonly source: string;
  readonly moneyGrade: ScreeningMoneyGrade;
  readonly readsAsScreenedClean: boolean;
}

function provenanceOf(list: ScreeningList): ScreeningProvenance {
  const moneyGrade = screeningMoneyGrade(list);
  return {
    listConfigured: list.configured,
    declaration: list.declaration,
    blockedRegionCount: list.regions.length,
    source: list.source,
    moneyGrade,
    readsAsScreenedClean: moneyGrade === 'counsel',
  };
}

export const UNRESOLVED_REGION = 'XX';

export const REGION_FAIL_CLOSED_ENV = 'INTAFACED_REGION_FAIL_CLOSED';

export const SCREENING_FAIL_CLOSED_ENV = 'INTAFACED_SCREENING_FAIL_CLOSED';

export function isRegionResolved(region: RegionCode): boolean {
  return !isUnresolvedRegionCode(canonicalRegion(region));
}

export function regionFailClosedFromEnv(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env[REGION_FAIL_CLOSED_ENV]?.trim().toLowerCase() ?? '';
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

export function screeningFailClosedIsExplicitlyOff(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env[SCREENING_FAIL_CLOSED_ENV]?.trim().toLowerCase() ?? '';
  return raw === '0' || raw === 'false' || raw === 'no' || raw === 'off';
}

export function screeningFailClosedFromEnv(env: Record<string, string | undefined> = process.env): boolean {
  if (!screeningFailClosedIsExplicitlyOff(env)) return true;
  return !isExplicitDevOrTest(env.APP_ENV);
}

export interface AccessQuery {
  readonly module: ModuleId;
  readonly region: RegionCode;
  readonly plane: Plane;
  readonly kycTier: KycTier;
  readonly screening?: ScreeningList;
  readonly business?: readonly BusinessBlock[];
  readonly regionFailClosed?: boolean;
  readonly screeningFailClosed?: boolean;
}

export interface AccessDecision {
  readonly allowed: boolean;
  readonly code:
    | 'allowed'
    | 'allowed.permissionless'
    | 'denied.region_blocked'
    | 'denied.region_unknown'
    | 'denied.screening_unconfigured'
    | 'denied.screening_fixture'
    | 'denied.module_blocked'
    | 'denied.kyc_required'
    | 'denied.plane_unsupported';
  readonly requiredTier?: KycTier;
  readonly status: RuleStatus;
  readonly limitMultiplier: number;
  readonly reason: string;
  readonly screening: ScreeningProvenance;
  readonly regionResolved: boolean;
  readonly blockedBy?: BlockAuthority;
}

export function ruleFor(module: ModuleId, region: RegionCode): JurisdictionRule {
  const code = canonicalRegion(region);
  if (isUnresolvedRegionCode(code)) return BLOCKED;
  for (const c of regionCodeChain(code)) {
    const rule = BY_REGION.get(c)?.modules?.[module];
    if (rule) return rule;
  }
  return DEFAULT_MODULE_RULES[module];
}

export type EffectiveRuleSource = 'region-block' | 'override' | 'default' | 'unresolved';

export function effectiveRuleFor(
  module: ModuleId,
  region: RegionCode,
  business: readonly BusinessBlock[] = SHIPPED_BUSINESS_BLOCKS,
): { readonly rule: JurisdictionRule; readonly source: EffectiveRuleSource } {
  const block = businessBlockFor(region, business);
  if (block) return { rule: { ...BLOCKED, notes: block.reason ?? `Not served in ${block.region}` }, source: 'region-block' };
  const code = canonicalRegion(region);
  if (isUnresolvedRegionCode(code)) return { rule: ruleFor(module, region), source: 'unresolved' };
  const explicit = regionCodeChain(code).some((c) => BY_REGION.get(c)?.modules?.[module] !== undefined);
  return { rule: ruleFor(module, region), source: explicit ? 'override' : 'default' };
}

export function isRegionBlocked(
  region: RegionCode,
  screening: ScreeningList = activeScreeningList(),
  business: readonly BusinessBlock[] = activeBusinessBlocks(),
): boolean {
  if (businessBlockFor(region, business) !== undefined) return true;
  return screenedRegion(screening, region) !== undefined;
}

export function unreviewedRegions(): RegionCode[] {
  return JURISDICTION_MATRIX.filter((e) => !e.reviewedBy || !e.reviewedAt).map((e) => e.region);
}

export function checkAccess(q: AccessQuery): AccessDecision {
  const mod = MODULES[q.module];
  const screening = q.screening ?? activeScreeningList();
  const provenance = provenanceOf(screening);
  const regionResolved = isRegionResolved(q.region);
  const failClosed = q.regionFailClosed ?? regionFailClosedFromEnv();
  const screeningFailClosed = q.screeningFailClosed ?? screeningFailClosedFromEnv();

  if (!mod.planes.includes(q.plane)) {
    return {
      allowed: false,
      code: 'denied.plane_unsupported',
      status: 'blocked',
      limitMultiplier: 0,
      reason: `${q.module} does not operate on the ${q.plane} plane`,
      screening: provenance,
      regionResolved,
    };
  }

  if (screeningFailClosed && provenance.moneyGrade === 'unconfigured') {
    return {
      allowed: false,
      code: SCREENING_REFUSE_UNCONFIGURED,
      status: 'blocked',
      limitMultiplier: 0,
      reason:
        `Sanctions screening list is unset — nothing was consulted. ` +
        `Hosted access refuses under ${SCREENING_FAIL_CLOSED_ENV}. ` +
        `Counsel/Nitro must supply ${SANCTIONS_REGIONS_ENV} (or attributed ` +
        `"${SCREENING_REVIEWED_EMPTY}"); agents must not invent list content.`,
      screening: provenance,
      regionResolved,
    };
  }

  if (screeningFailClosed && provenance.moneyGrade === 'fixture') {
    return {
      allowed: false,
      code: SCREENING_REFUSE_FIXTURE,
      status: 'blocked',
      limitMultiplier: 0,
      reason:
        `Sanctions screening list is a placeholder/test fixture — not counsel. ` +
        `Must not be read as screened clean. Hosted access refuses under ${SCREENING_FAIL_CLOSED_ENV}. ` +
        `Replace fixture provenance with a governance record; agents must not invent country codes.`,
      screening: provenance,
      regionResolved,
    };
  }

  if (!regionResolved && failClosed) {
    return {
      allowed: false,
      code: 'denied.region_unknown',
      status: 'blocked',
      limitMultiplier: 0,
      reason:
        `Caller region is unresolved (${UNRESOLVED_REGION}). ` +
        `Hosted access refuses under ${REGION_FAIL_CLOSED_ENV}. ` +
        `Set a real DEFAULT_REGION or close §13 socket.geo-region-resolution; ` +
        `do not treat ${UNRESOLVED_REGION} as a restrictive jurisdiction — it is not.`,
      screening: provenance,
      regionResolved,
    };
  }

  const rule = regionResolved ? ruleFor(q.module, q.region) : DEFAULT_MODULE_RULES[q.module];

  const screened = screenedRegion(screening, q.region);
  const businessBlock = businessBlockFor(q.region, q.business ?? activeBusinessBlocks());
  const regionBlocked = businessBlock !== undefined || screened !== undefined;
  const blockedBy: BlockAuthority | undefined = screened ? 'screening' : businessBlock ? 'business' : undefined;
  const regionBlockReason = screened?.reason ?? businessBlock?.reason;

  const permissionless = q.plane === 'protocol' && !mod.custodial;
  if (permissionless) {
    if (regionBlocked) {
      return {
        allowed: false,
        code: 'denied.region_blocked',
        status: 'blocked',
        limitMultiplier: 0,
        reason: regionBlockReason ?? `Hosted access unavailable in ${q.region}`,
        screening: provenance,
        regionResolved,
        blockedBy,
      };
    }
    return {
      allowed: true,
      code: 'allowed.permissionless',
      status: 'open',
      limitMultiplier: rule.limitMultiplier ?? 1,
      reason: 'Non-custodial: no identity requirement (§22)',
      screening: provenance,
      regionResolved,
    };
  }

  if (regionBlocked) {
    return {
      allowed: false,
      code: 'denied.region_blocked',
      status: 'blocked',
      limitMultiplier: 0,
      reason: regionBlockReason ?? `Not served in ${q.region}`,
      screening: provenance,
      regionResolved,
      blockedBy,
    };
  }

  if (rule.status === 'blocked') {
    return {
      allowed: false,
      code: 'denied.module_blocked',
      status: 'blocked',
      limitMultiplier: 0,
      reason: rule.notes ?? `${q.module} is not offered in ${q.region}`,
      screening: provenance,
      regionResolved,
    };
  }

  if (!tierSatisfies(q.kycTier, rule.minTier)) {
    return {
      allowed: false,
      code: 'denied.kyc_required',
      requiredTier: rule.minTier,
      status: rule.status,
      limitMultiplier: 0,
      reason: `Verification tier "${rule.minTier}" required for ${q.module} in ${q.region}`,
      screening: provenance,
      regionResolved,
    };
  }

  return {
    allowed: true,
    code: 'allowed',
    status: rule.status,
    limitMultiplier: rule.limitMultiplier ?? 1,
    reason: rule.notes ?? 'Permitted',
    screening: provenance,
    regionResolved,
  };
}

export interface CitizenshipQuery {
  readonly citizenship: RegionCode;
  readonly screening?: ScreeningList;
  readonly screeningFailClosed?: boolean;
}

export interface CitizenshipDecision {
  readonly allowed: boolean;
  readonly code: 'allowed' | 'denied.region_blocked' | 'denied.screening_unconfigured' | 'denied.screening_fixture';
  readonly reason: string;
  readonly screening: ScreeningProvenance;
  readonly blockedBy?: 'screening';
}

export function checkCitizenship(q: CitizenshipQuery): CitizenshipDecision {
  const screening = q.screening ?? activeScreeningList();
  const provenance = provenanceOf(screening);
  const failClosed = q.screeningFailClosed ?? screeningFailClosedFromEnv();
  if (failClosed && provenance.moneyGrade === 'unconfigured') {
    return {
      allowed: false,
      code: SCREENING_REFUSE_UNCONFIGURED,
      reason: `Sanctions screening list is unset — citizenship was not screened. Supply ${SANCTIONS_REGIONS_ENV}.`,
      screening: provenance,
    };
  }
  if (failClosed && provenance.moneyGrade === 'fixture') {
    return {
      allowed: false,
      code: SCREENING_REFUSE_FIXTURE,
      reason: 'Sanctions screening list is a placeholder/test fixture — citizenship must not be read as screened clean.',
      screening: provenance,
    };
  }
  const hit = screenedRegion(screening, q.citizenship);
  if (hit) {
    return { allowed: false, code: 'denied.region_blocked', reason: hit.reason, screening: provenance, blockedBy: 'screening' };
  }
  return { allowed: true, code: 'allowed', reason: 'Citizenship is not on the screening list', screening: provenance };
}

export class UnreviewedJurisdictionError extends Error {
  constructor(readonly regions: readonly string[]) {
    super(
      `Launch markets missing counsel review in JURISDICTION_MATRIX: ${regions.join(', ')}. ` +
        `Add reviewedBy + reviewedAt before enabling these markets.`,
    );
    this.name = 'UnreviewedJurisdictionError';
  }
}

export function assertReviewed(launchMarkets: readonly RegionCode[]): void {
  const unreviewed = launchMarkets.filter((r) => {
    const entry = BY_REGION.get(r.toUpperCase());
    return !entry?.reviewedBy || !entry?.reviewedAt;
  });
  if (unreviewed.length > 0) throw new UnreviewedJurisdictionError(unreviewed);
}

export function regionsWithEntries(): RegionCode[] {
  return JURISDICTION_MATRIX.map((e) => e.region).filter((r) => r !== '*');
}

export interface ScreeningStatus {
  readonly configured: boolean;
  readonly declaration: ScreeningDeclaration;
  readonly blockedRegions: readonly RegionCode[];
  readonly businessBlockedRegions: readonly RegionCode[];
  readonly source: string;
  readonly sourceSet: boolean;
  readonly moneyGrade: ScreeningMoneyGrade;
  readonly readsAsScreenedClean: boolean;
  readonly summary: string;
}

/**
 * The state of the screening control, for logs, `/ready` payloads, and the
 * admin console.
 *
 * Exists because "how many regions are we blocking" and "are we blocking
 * anything on purpose" are different questions, and the answer to both used to
 * be an indistinguishable zero.
 *
 * `business` is a parameter so the rule can be tested against a matrix that
 * actually has a `blocked: true` entry in it; production callers pass neither.
 */
export function screeningStatus(
  screening: ScreeningList = activeScreeningList(),
  business: readonly BusinessBlock[] = SHIPPED_BUSINESS_BLOCKS,
): ScreeningStatus {
  const blockedRegions = screening.regions.map((r) => r.region);
  const businessBlockedRegions = business.map((b) => b.region);

  const businessNote =
    businessBlockedRegions.length === 0
      ? ''
      : ` (${businessBlockedRegions.length} region(s) [${businessBlockedRegions.join(', ')}] are blocked by ` +
        `${BUSINESS_BLOCK_SOURCE} for commercial/licensing reasons — that is business configuration, not screening.)`;

  const moneyGrade = screeningMoneyGrade(screening);
  const fromRows = screening.source === SANCTIONED_ROWS_SOURCE_SIGNED || screening.source === SANCTIONED_ROWS_SOURCE_UNSIGNED;
  const sourceSet = screening.declaration !== 'unset' && !fromRows && screening.source !== `env:${SANCTIONS_REGIONS_ENV}`;
  const sourceNote = sourceSet ? `source set in ${SANCTIONS_SOURCE_ENV}` : `no source set in ${SANCTIONS_SOURCE_ENV}`;
  const valuesNote = 'Region codes and the source are not logged.';
  const rowsAdded = fromRows ? 0 : screening.regions.filter((r) => r.source === SANCTIONED_ROWS_SOURCE_UNSIGNED).length;
  const fromEnv = blockedRegions.length - rowsAdded;
  const rowsNote = rowsAdded === 0 ? '' : ` Plus ${rowsAdded} from the config rows (SANCTIONED_LIST_ROWS, UNSIGNED: dev/test only).`;
  const summary =
    moneyGrade === 'fixture'
      ? `sanctions screening: FIXTURE / TEST LIST — not counsel. Must not be read as screened clean. ` +
        `${fromEnv} region(s) on the list from ${SANCTIONS_REGIONS_ENV}, ${sourceNote}.${rowsNote} ${valuesNote}` +
        businessNote
      : fromRows
        ? `sanctions screening: ${blockedRegions.length} region(s) blocked from the config rows (SANCTIONED_LIST_ROWS, ` +
          `${screening.source === SANCTIONED_ROWS_SOURCE_SIGNED ? 'signed' : 'UNSIGNED: dev/test only'}).` +
          businessNote
        : screening.declaration === 'listed'
          ? `sanctions screening: ${fromEnv} region(s) blocked from ${SANCTIONS_REGIONS_ENV}, ${sourceNote}.${rowsNote} ${valuesNote}` +
            businessNote
          : screening.declaration === 'reviewed-empty'
            ? `sanctions screening: REVIEWED, DELIBERATELY EMPTY — 0 regions screened out, on the authority of ` +
              `the record named in ${SANCTIONS_SOURCE_ENV}. This is a recorded decision, not an unset default. ${valuesNote}` +
              businessNote
            : `sanctions screening: NOT CONFIGURED — 0 regions blocked because no list was consulted. ` +
              `This is not "everywhere is clear"; nothing has been screened. Supply ${SANCTIONS_REGIONS_ENV}.` +
              businessNote;

  return {
    configured: screening.configured,
    declaration: screening.declaration,
    blockedRegions,
    businessBlockedRegions,
    source: screening.source,
    sourceSet,
    moneyGrade,
    readsAsScreenedClean: moneyGrade === 'counsel',
    summary,
  };
}

export class UnscreenedJurisdictionError extends Error {
  readonly code = SCREENING_REFUSE_UNCONFIGURED;
  constructor(
    readonly appEnv: string,
    readonly businessBlockedRegions: readonly RegionCode[] = [],
  ) {
    super(
      `SANCTIONS SCREENING IS NOT CONFIGURED (§24 Lane A) and APP_ENV=${appEnv} (${SCREENING_REFUSE_UNCONFIGURED}). Refusing to start.\n\n` +
        `The screening MECHANISM works; it has no list to screen against, so every region resolves to ` +
        `allowed and no call site, log line or dashboard can tell that apart from a region that was ` +
        `checked and cleared. Serving traffic in that state means telling users they were screened when ` +
        `they were not.\n\n` +
        (businessBlockedRegions.length === 0
          ? ''
          : `NOTE — ${BUSINESS_BLOCK_SOURCE} does block ${businessBlockedRegions.length} region(s) ` +
            `[${businessBlockedRegions.join(', ')}], and those refusals are live. They do NOT satisfy this ` +
            `guard and they are not meant to: a matrix entry is business configuration edited in ordinary ` +
            `PRs — a licence we lack, a market we have not opened, a placeholder — and letting one vouch ` +
            `for a sanctions list would mean a commercial decision could arm a legal control nobody had ` +
            `supplied. Sanctions content has a different owner and comes in below.\n\n`) +
        `The owner's list (SANCTIONED_LIST_ROWS, screening.ts) is UNSIGNED, so it screens dev and test only ` +
        `(OWNER 258 (1)): "Until a list exists, the live app lets nobody in." It counts here once the owner ` +
        `signs every row. Agents never fill a signature.\n\n` +
        `UNTIL THEN THERE ARE EXACTLY TWO WAYS TO SATISFY THIS, and both are a deliberate, attributable act:\n\n` +
        `  1. Supply the list:\n` +
        `       ${SANCTIONS_REGIONS_ENV}="AA:reason,BB:reason"   (ISO 3166-1 alpha-2 or ISO 3166-2, comma separated)\n` +
        `       ${SANCTIONS_SOURCE_ENV}="<governance record>"\n\n` +
        `  2. Record that it was reviewed and is deliberately empty:\n` +
        `       ${SANCTIONS_REGIONS_ENV}="${SCREENING_REVIEWED_EMPTY}"\n` +
        `       ${SANCTIONS_SOURCE_ENV}="<governance record>"      (REQUIRED for this one)\n\n` +
        `     Option 2 is a real answer, not a bypass — "we looked, and no region is screened out" is a ` +
        `legitimate conclusion and the platform must be able to record it. It demands attribution ` +
        `precisely because it has no content: without a named record it would be indistinguishable from ` +
        `somebody silencing this message.\n\n` +
        `WHAT GOES IN THE LIST IS A COMPLIANCE DECISION, NOT AN ENGINEERING ONE. It needs counsel for ` +
        `the jurisdictions served. Do not guess it: too few entries is a sanctions breach, too many is ` +
        `unlawful discrimination. And do not answer it by adding \`blocked: true\` to the matrix — that ` +
        `is the wrong authority and will not clear this. See packages/config/src/screening.ts.\n\n` +
        `Development and test are deliberately unaffected — APP_ENV=dev boots on the unsigned rows.`,
    );
    this.name = 'UnscreenedJurisdictionError';
  }
}

/**
 * APP_ENVs where an unconfigured blocklist is a boot failure.
 *
 * `staging` is included on purpose: it is a production-like posture that can be
 * reachable by real users, and an environment that lets the empty state through
 * is where the empty state gets normalised before it reaches prod. `dev` and
 * `test` stay frictionless — nobody should need a sanctions list to run a unit
 * test or open the app locally. This list is descriptive, not exhaustive:
 * every raw APP_ENV other than exactly `dev` or `test` is enforced, including
 * absent, blank and unknown names.
 */
export const SCREENING_ENFORCED_ENVS = ['staging', 'prod'] as const;

export function assertScreeningConfigured(
  env: Record<string, string | undefined> = process.env,
  business: readonly BusinessBlock[] = SHIPPED_BUSINESS_BLOCKS,
): ScreeningStatus {
  const list = activeScreeningList(env);
  const status = screeningStatus(list, business);
  const appEnv = env.APP_ENV ?? 'unset';
  const enforced = !isExplicitDevOrTest(env.APP_ENV);
  if (enforced && list.declaration === 'unset') {
    throw new UnscreenedJurisdictionError(appEnv, status.businessBlockedRegions);
  }
  const posture = evaluateScreeningMoneyPosture(list, enforced ? 'prod' : appEnv);
  if (!posture.allowed) {
    throw new ScreeningMoneyPostureError(appEnv, posture.code, posture.grade);
  }
  return status;
}
