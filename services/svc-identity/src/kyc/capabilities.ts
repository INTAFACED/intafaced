import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { KYC_TIERS, type KycTier } from '@intafaced/config';
import type { KycRejectReasons } from './cases.js';
import {
  KYC_CAPABILITIES,
  kycCapabilitySchema,
  type KycCapabilitiesOutput,
  type KycCapability,
  type KycCapabilityState,
} from '@intafaced/contracts/identity-kyc-capabilities';

export type KycCapabilityErrorCode = 'kyc.capability_inactive' | 'kyc.capability_state';

export class KycCapabilityError extends Error {
  constructor(
    message: string,
    readonly code: KycCapabilityErrorCode,
  ) {
    super(message);
    this.name = 'KycCapabilityError';
  }
}

export type KycCapabilityMap = ReadonlyMap<KycTier, readonly KycCapability[]>;

export function parseKycCapabilitiesByLevel(raw: string | undefined): KycCapabilityMap {
  const setting = 'IDENTITY_KYC_CAPABILITIES_BY_LEVEL';
  const out = new Map<KycTier, readonly KycCapability[]>();
  if (raw === undefined || raw.trim() === '') return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${setting} must be a JSON object of level -> capabilities`, { cause });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0)
    throw new Error(`${setting} must map at least one level`);
  const seen = new Set<KycCapability>();
  for (const [level, list] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(KYC_TIERS as readonly string[]).includes(level) || level === 'none')
      throw new Error(`${setting}: "${level}" is not a level that can be granted`);
    if (!Array.isArray(list) || list.length === 0) throw new Error(`${setting}: ${level} needs at least one capability`);
    const caps: KycCapability[] = [];
    for (const entry of list) {
      const cap = kycCapabilitySchema.safeParse(entry);
      if (!cap.success) throw new Error(`${setting}: ${JSON.stringify(entry)} is not a capability`);
      if (seen.has(cap.data)) throw new Error(`${setting}: ${cap.data} is mapped twice`);
      seen.add(cap.data);
      caps.push(cap.data);
    }
    out.set(level as KycTier, caps);
  }
  return out;
}

export function capabilitiesOfLevel(map: KycCapabilityMap, tier: KycTier): KycCapability[] {
  const rank = KYC_TIERS.indexOf(tier);
  return KYC_TIERS.filter((t, i) => i <= rank).flatMap((t) => map.get(t) ?? []);
}

function lowestLevelOf(map: KycCapabilityMap, capability: KycCapability): KycTier | null {
  return KYC_TIERS.find((t) => map.get(t)?.includes(capability)) ?? null;
}

interface CapabilityRow {
  capability: KycCapability;
  state: KycCapabilityState;
  case_id: string | null;
  version: number;
  reason_code: string | null;
  at: Date;
}

async function locked(tx: Queryable, userId: string, capabilities: readonly KycCapability[]): Promise<Map<KycCapability, CapabilityRow>> {
  if (capabilities.length === 0) return new Map();
  await tx`SELECT pg_advisory_xact_lock(hashtextextended('identity.kyc_capabilities:' || ${userId}, 0))`;
  const rows = await tx<CapabilityRow[]>`
    SELECT capability, state, case_id, version, reason_code, at FROM kyc_capabilities
    WHERE user_id = ${userId} AND capability IN ${tx(capabilities as KycCapability[])}`;
  return new Map(rows.map((r) => [r.capability, r]));
}

async function write(
  tx: Queryable,
  userId: string,
  capability: KycCapability,
  prior: CapabilityRow | undefined,
  next: { state: KycCapabilityState; caseId: string | null; by: string | null; reasonCode: string | null; at: Date },
): Promise<void> {
  const version = (prior?.version ?? 0) + 1;
  await tx`
    INSERT INTO kyc_capabilities (user_id, capability, state, case_id, decided_by, reason_code, version, at)
    VALUES (${userId}, ${capability}, ${next.state}, ${next.caseId}, ${next.by}, ${next.reasonCode}, ${version}, ${next.at})
    ON CONFLICT (user_id, capability) DO UPDATE SET state = EXCLUDED.state, case_id = EXCLUDED.case_id,
      decided_by = EXCLUDED.decided_by, reason_code = EXCLUDED.reason_code, version = EXCLUDED.version, at = EXCLUDED.at`;
  await tx`
    INSERT INTO kyc_capability_events (user_id, capability, version, state, case_id, decided_by, reason_code, at)
    VALUES (${userId}, ${capability}, ${version}, ${next.state}, ${next.caseId}, ${next.by}, ${next.reasonCode}, ${next.at})`;
}

export async function assertRequestable(sql: Queryable, map: KycCapabilityMap, userId: string, tier: KycTier): Promise<void> {
  const own = map.get(tier) ?? [];
  if (own.length === 0) return;
  const [blocked] = await sql<Array<{ capability: string }>>`
    SELECT capability FROM kyc_capabilities
    WHERE user_id = ${userId} AND state = 'inactive' AND capability IN ${sql(own as KycCapability[])} ORDER BY capability LIMIT 1`;
  if (blocked)
    throw new KycCapabilityError(
      `${blocked.capability} was switched off by compliance; a request for the level that grants it is refused`,
      'kyc.capability_inactive',
    );
}

export async function markRequested(
  tx: Queryable,
  map: KycCapabilityMap,
  record: { userId: string; tier: KycTier; heldTier: KycTier; caseId: string; at: Date; alsoHeld?: readonly KycCapability[] },
): Promise<void> {
  const held = new Set([...capabilitiesOfLevel(map, record.heldTier), ...(record.alsoHeld ?? [])]);
  const wanted = capabilitiesOfLevel(map, record.tier).filter((cap) => !held.has(cap));
  const rows = await locked(tx, record.userId, wanted);
  for (const cap of wanted) {
    const prior = rows.get(cap);
    if (prior?.state === 'inactive' || prior?.state === 'pending') continue;
    await write(tx, record.userId, cap, prior, { state: 'pending', caseId: record.caseId, by: null, reasonCode: null, at: record.at });
  }
}

export async function grantOnApproval(
  tx: Queryable,
  map: KycCapabilityMap,
  decision: { userId: string; tier: KycTier; caseId: string | null; by: string; at: Date },
): Promise<KycCapability[]> {
  const wanted = capabilitiesOfLevel(map, decision.tier);
  const rows = await locked(tx, decision.userId, wanted);
  const granted: KycCapability[] = [];
  for (const cap of wanted) {
    const prior = rows.get(cap);
    if (prior?.state === 'active' || prior?.state === 'inactive') continue;
    await write(tx, decision.userId, cap, prior, {
      state: 'active',
      caseId: decision.caseId,
      by: decision.by,
      reasonCode: null,
      at: decision.at,
    });
    granted.push(cap);
  }
  return granted;
}

export async function releaseOnReject(
  tx: Queryable,
  map: KycCapabilityMap,
  decision: { userId: string; tier: KycTier; caseId: string; by: string; at: Date },
): Promise<void> {
  const wanted = capabilitiesOfLevel(map, decision.tier);
  const rows = await locked(tx, decision.userId, wanted);
  for (const cap of wanted) {
    const prior = rows.get(cap);
    if (prior?.state !== 'pending' || prior.case_id !== decision.caseId) continue;
    await write(tx, decision.userId, cap, prior, {
      state: 'unrequested',
      caseId: decision.caseId,
      by: decision.by,
      reasonCode: null,
      at: decision.at,
    });
  }
}

export async function deactivateCapability(
  tx: Queryable,
  input: { userId: string; capability: KycCapability; reasonCode: string; by: string; at: Date },
): Promise<void> {
  const rows = await locked(tx, input.userId, [input.capability]);
  const prior = rows.get(input.capability);
  if (prior?.state === 'inactive') {
    if (prior.reason_code === input.reasonCode) return;
    throw new KycCapabilityError(`${input.capability} is already inactive with ${prior.reason_code}`, 'kyc.capability_state');
  }
  await write(tx, input.userId, input.capability, prior, {
    state: 'inactive',
    caseId: null,
    by: input.by,
    reasonCode: input.reasonCode,
    at: input.at,
  });
}

export async function assertDeactivatable(sql: Sql, userId: string, capability: KycCapability, reasonCode: string): Promise<void> {
  const [row] = await sql<Array<{ state: string; reason_code: string | null }>>`
    SELECT state, reason_code FROM kyc_capabilities WHERE user_id = ${userId} AND capability = ${capability}`;
  if (row?.state === 'inactive' && row.reason_code !== reasonCode)
    throw new KycCapabilityError(`${capability} is already inactive with ${row.reason_code}`, 'kyc.capability_state');
}

export interface KycCapabilityRowSnapshot {
  readonly capability: KycCapability;
  readonly state: KycCapabilityState;
  readonly reason_code: string | null;
  readonly at: Date;
}

export function evaluateKycCapabilityState(
  map: KycCapabilityMap,
  capability: KycCapability,
  {
    heldTier,
    alsoHeld = [],
    rowState,
  }: {
    readonly heldTier: KycTier;
    readonly alsoHeld?: readonly KycCapability[];
    readonly rowState: KycCapabilityState | null | undefined;
  },
): KycCapabilityState {
  if (rowState === 'inactive') return 'inactive';
  const held =
    capabilitiesOfLevel(map, heldTier).includes(capability) || (alsoHeld.includes(capability) && lowestLevelOf(map, capability) !== null);
  if (held) return 'active';
  if (rowState === 'pending') return 'pending';
  return 'unrequested';
}

export function evaluateKycCapabilities(
  map: KycCapabilityMap,
  rows: readonly KycCapabilityRowSnapshot[],
  input: {
    readonly heldTier: KycTier;
    readonly reasons: KycRejectReasons;
    readonly alsoHeld?: readonly KycCapability[];
  },
): KycCapabilitiesOutput {
  const byCap = new Map(rows.map((r) => [r.capability, r]));
  const alsoHeld = input.alsoHeld ?? [];
  return {
    mapped: map.size > 0,
    capabilities: KYC_CAPABILITIES.map((capability) => {
      const row = byCap.get(capability);
      const state = evaluateKycCapabilityState(map, capability, { heldTier: input.heldTier, alsoHeld, rowState: row?.state });
      const code = state === 'inactive' ? (row?.reason_code ?? null) : null;
      return {
        capability,
        state,
        grantedAt: lowestLevelOf(map, capability),
        reasonCode: code,
        reasonText: code ? (input.reasons.get(code)?.reason ?? null) : null,
        changedAt: row ? row.at.toISOString() : null,
      };
    }),
  };
}

export async function listCapabilities(
  sql: Sql,
  map: KycCapabilityMap,
  userId: string,
  heldTier: KycTier,
  reasons: KycRejectReasons,
  alsoHeld: readonly KycCapability[] = [],
): Promise<KycCapabilitiesOutput> {
  const rows = await sql<CapabilityRow[]>`
    SELECT capability, state, case_id, version, reason_code, at FROM kyc_capabilities WHERE user_id = ${userId}`;
  return evaluateKycCapabilities(map, rows, { heldTier, reasons, alsoHeld });
}
