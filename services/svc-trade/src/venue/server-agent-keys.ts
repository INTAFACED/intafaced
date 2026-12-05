import type { Sql } from 'postgres';
import { z } from 'zod';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { UserVenue, UserVenueAccount, UserVenueAgent } from '@intafaced/venue-contracts';
import { UserVenueDoorError, type PreparedAnswer, type UserVenueDoor } from './user-venue-door.js';

/**
 * LIFECYCLE OF SERVER-HELD TRADING AGENT KEYS ON THE PERSON'S MAIN VENUE ACCOUNT.
 *
 * Five trading features share this model (recurring buys, grid bots, auto top-up, engine protections, and spot
 * conditionals + venue TWAPs). No private key is ever stored: each key derives from `TRADE_AGENT_KEY_SEED`, the user id,
 * the venue owner address and a monotonic `generation` (0, 1, 2, ...).
 *
 * Invariants:
 *   1. Every `approve_agent` carries a non-null `validUntil` within the venue's 180-day limit (`SERVER_AGENT_TTL_MS`).
 *   2. Inside the renewal window (`SERVER_AGENT_RENEW_BEFORE_MS` before `validUntil`), the active key keeps signing so
 *      live features do not break, while a `pending_renewal` generation (`generation + 1`) is prepared for the wallet.
 *      Once the venue lists the renewal key, it promotes to `active` and the superseded key becomes `stopped`.
 *   3. Turning off the last live use of a key, explicit revoke, or an account freeze moves all `active` and
 *      `pending_renewal` keys to `stopped` at once: our server refuses to sign any new opening/trading action with a
 *      stopped key, and offers `revoke_agent` to the wallet while the venue still lists the address.
 *   4. Turning the feature on again allocates `generation + 1`, producing a brand-new address: an approved address is
 *      never approved again (`trade.venue_session_key_reused`).
 */

export type ServerAgentKeyKind = 'recurring-buys' | 'grid-bots' | 'auto-top-up' | 'protections' | 'spot-orders';
export type ServerAgentKeyStatus = 'active' | 'pending_renewal' | 'stopped';

export interface ServerAgentKeyScope {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly kind: ServerAgentKeyKind;
}

const SERVER_AGENT_NAMES: Readonly<Record<ServerAgentKeyKind, string>> = {
  'recurring-buys': 'recurring-buys',
  'grid-bots': 'grid-bots',
  'auto-top-up': 'auto-top-up',
  protections: 'protections',
  'spot-orders': 'spot-orders',
};

const SERVER_AGENT_PREFIXES: Readonly<Record<ServerAgentKeyKind, string>> = {
  'recurring-buys': 'intafaced recurring buy key',
  'grid-bots': 'intafaced grid bot key',
  'auto-top-up': 'intafaced auto top-up key',
  protections: 'intafaced protection key',
  'spot-orders': 'intafaced spot order key',
};

const APPROVAL_KEY_PREFIX: Readonly<Record<ServerAgentKeyKind, string>> = {
  'recurring-buys': 'recurring-agent',
  'grid-bots': 'grid-agent',
  'auto-top-up': 'auto-top-up-agent',
  protections: 'protection-agent',
  'spot-orders': 'spot-agent',
};

const REVOKE_KEY_PREFIX: Readonly<Record<ServerAgentKeyKind, string>> = {
  'recurring-buys': 'recurring-agent-revoke',
  'grid-bots': 'grid-agent-revoke',
  'auto-top-up': 'auto-top-up-agent-revoke',
  protections: 'protection-agent-revoke',
  'spot-orders': 'spot-agent-revoke',
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** Default validity for server-held trading agent approvals: 90 days (well inside the venue's 180-day limit). */
export const SERVER_AGENT_TTL_MS = 90 * DAY_MS;
/** Safety buffer below the venue's maximum so clock skew or prepare-to-submit delay never exceeds 180 days. */
const VENUE_MAX_SAFETY_MS = 60 * 60 * 1000;
/** Venue hard ceiling when a descriptor does not state a shorter one (Hyperliquid & TEST simulator: 180 days). */
const VENUE_AGENT_MAX_DEFAULT_MS = 180 * DAY_MS;
/** How far before `validUntil` the customer is asked to renew onto a new key generation. */
export const SERVER_AGENT_RENEW_BEFORE_MS = 14 * DAY_MS;

export type NextMode = 'strict' | 'ifConnected' | 'none';

const WALLET_NOT_CONNECTED: ReadonlySet<string> = new Set(['trade.wallet_connection_none', 'trade.wallet_connection_expired']);

/** An approval end date strictly inside the venue's limit (180 days max, 90 days default). */
export function agentValidUntil(now: Date, venueMaxMs?: number): Date {
  const ceiling = venueMaxMs !== undefined && Number.isSafeInteger(venueMaxMs) && venueMaxMs > 0 ? venueMaxMs : VENUE_AGENT_MAX_DEFAULT_MS;
  const maxAllowed = Math.max(60_000, ceiling - VENUE_MAX_SAFETY_MS);
  return new Date(now.getTime() + Math.min(SERVER_AGENT_TTL_MS, maxAllowed));
}

function deriveServerAgentKey(input: {
  readonly seed: string;
  readonly kind: ServerAgentKeyKind;
  readonly userId: string;
  readonly owner: string;
  readonly generation: number;
}): PrivateKeyAccount {
  if (input.seed.trim() === '') throw new Error('server agent key seed is blank');
  const base = `${SERVER_AGENT_PREFIXES[input.kind]}\u0000${input.seed}\u0000${input.userId}\u0000${input.owner.toLowerCase()}`;
  const material = input.generation === 0 ? base : `${base}\u0000${input.generation}`;
  return privateKeyToAccount(keccak256(toHex(material)));
}

export function serverAgentApprovalKey(kind: ServerAgentKeyKind, owner: string, agentAddress: string): string {
  return `${APPROVAL_KEY_PREFIX[kind]}:${owner.toLowerCase()}:${agentAddress.toLowerCase()}`;
}

function serverAgentRevokeKey(kind: ServerAgentKeyKind, owner: string, agentAddress: string): string {
  return `${REVOKE_KEY_PREFIX[kind]}:${owner.toLowerCase()}:${agentAddress.toLowerCase()}`;
}

export interface ServerAgentKey {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly kind: ServerAgentKeyKind;
  readonly generation: number;
  readonly agentAddress: string;
  readonly validUntil: Date;
  readonly status: ServerAgentKeyStatus;
  readonly stoppedReason: string | null;
  readonly stoppedAt: Date | null;
  readonly createdAt: Date;
}

export interface ServerAgentKeyStore {
  list(scope: ServerAgentKeyScope): Promise<readonly ServerAgentKey[]>;
  listForUser(userId: string, kind: ServerAgentKeyKind): Promise<readonly ServerAgentKey[]>;
  insertOnce(row: ServerAgentKey): Promise<ServerAgentKey>;
  /** Promotes `generation` from `pending_renewal` to `active` and stops any earlier `active` generation as `'renewed'`. */
  promoteRenewal(scope: ServerAgentKeyScope, generation: number, at: Date): Promise<void>;
  /** Moves every `active` and `pending_renewal` row for `scope` to `stopped`. */
  stopAll(scope: ServerAgentKeyScope, reason: string, at: Date): Promise<readonly ServerAgentKey[]>;
  /** Stops a single generation (e.g., an expired active key). */
  stopOne(scope: ServerAgentKeyScope, target: { readonly generation: number; readonly reason: string; readonly at: Date }): Promise<void>;
}

export class InMemoryServerAgentKeyStore implements ServerAgentKeyStore {
  private readonly rows = new Map<string, ServerAgentKey>();

  private keyOf(r: Pick<ServerAgentKey, 'userId' | 'venueId' | 'owner' | 'kind' | 'generation'>) {
    return `${r.userId}\u0000${r.venueId}\u0000${r.owner.toLowerCase()}\u0000${r.kind}\u0000${r.generation}`;
  }

  async list(scope: ServerAgentKeyScope) {
    const o = scope.owner.toLowerCase();
    return [...this.rows.values()]
      .filter((r) => r.userId === scope.userId && r.venueId === scope.venueId && r.owner === o && r.kind === scope.kind)
      .sort((a, b) => a.generation - b.generation);
  }

  async listForUser(userId: string, kind: ServerAgentKeyKind) {
    return [...this.rows.values()].filter((r) => r.userId === userId && r.kind === kind).sort((a, b) => a.generation - b.generation);
  }

  async insertOnce(row: ServerAgentKey) {
    const normalized: ServerAgentKey = { ...row, owner: row.owner.toLowerCase(), agentAddress: row.agentAddress.toLowerCase() };
    const k = this.keyOf(normalized);
    const had = this.rows.get(k);
    if (had) return had;
    if (normalized.status === 'active' || normalized.status === 'pending_renewal') {
      const sameStatus = [...this.rows.values()].find(
        (r) =>
          r.userId === normalized.userId &&
          r.venueId === normalized.venueId &&
          r.owner === normalized.owner &&
          r.kind === normalized.kind &&
          r.status === normalized.status,
      );
      if (sameStatus) return sameStatus;
    }
    this.rows.set(k, normalized);
    return normalized;
  }

  async promoteRenewal(scope: ServerAgentKeyScope, generation: number, at: Date) {
    const o = scope.owner.toLowerCase();
    const target = this.rows.get(this.keyOf({ ...scope, owner: o, generation }));
    if (!target || target.status !== 'pending_renewal') return;
    for (const r of this.rows.values()) {
      if (r.userId === scope.userId && r.venueId === scope.venueId && r.owner === o && r.kind === scope.kind && r.status === 'active') {
        this.rows.set(this.keyOf(r), { ...r, status: 'stopped', stoppedReason: 'renewed', stoppedAt: at });
      }
    }
    this.rows.set(this.keyOf(target), { ...target, status: 'active' });
  }

  async stopAll(scope: ServerAgentKeyScope, reason: string, at: Date) {
    const o = scope.owner.toLowerCase();
    const stopped: ServerAgentKey[] = [];
    for (const r of this.rows.values()) {
      if (r.userId === scope.userId && r.venueId === scope.venueId && r.owner === o && r.kind === scope.kind && r.status !== 'stopped') {
        const next: ServerAgentKey = { ...r, status: 'stopped', stoppedReason: reason, stoppedAt: at };
        this.rows.set(this.keyOf(r), next);
        stopped.push(next);
      }
    }
    return stopped.sort((a, b) => a.generation - b.generation);
  }

  async stopOne(scope: ServerAgentKeyScope, target: { readonly generation: number; readonly reason: string; readonly at: Date }) {
    const o = scope.owner.toLowerCase();
    const k = this.keyOf({ ...scope, owner: o, generation: target.generation });
    const r = this.rows.get(k);
    if (r && r.status !== 'stopped') {
      this.rows.set(k, { ...r, status: 'stopped', stoppedReason: target.reason, stoppedAt: target.at });
    }
  }
}

const when = z.union([z.date(), z.string()]).transform((d) => (d instanceof Date ? d : new Date(d)));
const KeyRow = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  kind: z.enum(['recurring-buys', 'grid-bots', 'auto-top-up', 'protections', 'spot-orders']),
  generation: z.number().int(),
  agent_address: z.string(),
  valid_until: when,
  status: z.enum(['active', 'pending_renewal', 'stopped']),
  stopped_reason: z.string().nullable(),
  stopped_at: when.nullable(),
  created_at: when,
});
type KeyRow = z.infer<typeof KeyRow>;

function fromRow(r: KeyRow): ServerAgentKey {
  return {
    userId: r.user_id,
    venueId: r.venue_id,
    owner: r.owner,
    kind: r.kind,
    generation: r.generation,
    agentAddress: r.agent_address,
    validUntil: r.valid_until,
    status: r.status,
    stoppedReason: r.stopped_reason,
    stoppedAt: r.stopped_at,
    createdAt: r.created_at,
  };
}

export class SqlServerAgentKeyStore implements ServerAgentKeyStore {
  constructor(private readonly sql: Sql) {}

  async list(scope: ServerAgentKeyScope) {
    const rows = KeyRow.array().parse(
      await this.sql`
        SELECT user_id, venue_id, owner, kind, generation, agent_address, valid_until, status, stopped_reason, stopped_at, created_at
        FROM trade.server_venue_agent_keys
        WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${scope.owner.toLowerCase()} AND kind = ${scope.kind}
        ORDER BY generation ASC`,
    );
    return rows.map(fromRow);
  }

  async listForUser(userId: string, kind: ServerAgentKeyKind) {
    const rows = KeyRow.array().parse(
      await this.sql`
        SELECT user_id, venue_id, owner, kind, generation, agent_address, valid_until, status, stopped_reason, stopped_at, created_at
        FROM trade.server_venue_agent_keys
        WHERE user_id = ${userId} AND kind = ${kind}
        ORDER BY generation ASC`,
    );
    return rows.map(fromRow);
  }

  async insertOnce(row: ServerAgentKey) {
    const owner = row.owner.toLowerCase();
    const agentAddress = row.agentAddress.toLowerCase();
    await this.sql`
      INSERT INTO trade.server_venue_agent_keys
        (user_id, venue_id, owner, kind, generation, agent_address, valid_until, status, stopped_reason, stopped_at, created_at)
      VALUES (${row.userId}, ${row.venueId}, ${owner}, ${row.kind}, ${row.generation}, ${agentAddress}, ${row.validUntil},
        ${row.status}, ${row.stoppedReason}, ${row.stoppedAt}, ${row.createdAt})
      ON CONFLICT DO NOTHING`;
    const all = await this.list({ userId: row.userId, venueId: row.venueId, owner, kind: row.kind });
    const exact = all.find((r) => r.generation === row.generation);
    if (exact) return exact;
    const sameStatus = all.find((r) => r.status === row.status);
    if (sameStatus) return sameStatus;
    throw new Error(`trade.server_venue_agent_keys: failed to store generation ${row.generation} for ${row.kind}`);
  }

  async promoteRenewal(scope: ServerAgentKeyScope, generation: number, at: Date) {
    const o = scope.owner.toLowerCase();
    await this.sql.begin(async (tx) => {
      const target = KeyRow.array().parse(
        await tx`
          SELECT user_id, venue_id, owner, kind, generation, agent_address, valid_until, status, stopped_reason, stopped_at, created_at
          FROM trade.server_venue_agent_keys
          WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${o} AND kind = ${scope.kind} AND generation = ${generation}
          FOR UPDATE`,
      )[0];
      if (!target || target.status !== 'pending_renewal') return;
      await tx`
        UPDATE trade.server_venue_agent_keys
        SET status = 'stopped', stopped_reason = 'renewed', stopped_at = ${at}
        WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${o} AND kind = ${scope.kind} AND status = 'active'`;
      await tx`
        UPDATE trade.server_venue_agent_keys
        SET status = 'active'
        WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${o} AND kind = ${scope.kind} AND generation = ${generation}`;
    });
  }

  async stopAll(scope: ServerAgentKeyScope, reason: string, at: Date) {
    const rows = KeyRow.array().parse(
      await this.sql`
        UPDATE trade.server_venue_agent_keys
        SET status = 'stopped', stopped_reason = ${reason}, stopped_at = ${at}
        WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${scope.owner.toLowerCase()} AND kind = ${scope.kind} AND status <> 'stopped'
        RETURNING user_id, venue_id, owner, kind, generation, agent_address, valid_until, status, stopped_reason, stopped_at, created_at`,
    );
    return rows.map(fromRow).sort((a, b) => a.generation - b.generation);
  }

  async stopOne(scope: ServerAgentKeyScope, target: { readonly generation: number; readonly reason: string; readonly at: Date }) {
    await this.sql`
      UPDATE trade.server_venue_agent_keys
      SET status = 'stopped', stopped_reason = ${target.reason}, stopped_at = ${target.at}
      WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${scope.owner.toLowerCase()} AND kind = ${scope.kind}
        AND generation = ${target.generation} AND status <> 'stopped'`;
  }
}

export interface ServerAgentVenueStatus {
  readonly active: ServerAgentKey | null;
  readonly pendingRenewal: ServerAgentKey | null;
  /** The most recent stopped key that the venue still lists as live (needs `revoke_agent` from the wallet). */
  readonly pendingRevoke: ServerAgentKey | null;
  /** True iff an `active` key exists, has not expired, and is listed live on the venue. */
  readonly approved: boolean;
  /** The effective expiry of the active key on the venue (or its planned expiry if not yet approved). */
  readonly validUntil: Date | null;
  /** When the customer should be asked to renew (14 days before `validUntil`), or null when not approved. */
  readonly renewBefore: Date | null;
  /** True iff `approved` and `now >= renewBefore`. */
  readonly needsRenewal: boolean;
}

const isListedLive = (agents: readonly UserVenueAgent[], address: string, nowMs: number): UserVenueAgent | null => {
  const addr = address.toLowerCase();
  const listed = agents.find((a) => a.address.toLowerCase() === addr) ?? null;
  if (!listed) return null;
  if (listed.validUntil !== null && listed.validUntil.getTime() <= nowMs) return null;
  return listed;
};

export interface ServerAgentKeysDeps {
  readonly store: ServerAgentKeyStore;
  readonly keySeed: string;
  readonly now: () => Date;
}

/** Coordinates generation allocation, 180-day expiry, renewal before expiry, immediate server-side stop, and revoke_agent. */
export class ServerAgentKeys {
  constructor(private readonly deps: ServerAgentKeysDeps) {}

  derive(input: {
    readonly kind: ServerAgentKeyKind;
    readonly userId: string;
    readonly owner: string;
    readonly generation: number;
  }): PrivateKeyAccount {
    return deriveServerAgentKey({ ...input, seed: this.deps.keySeed });
  }

  /** Returns the current non-expired active key, or allocates the next generation (0 first time, max+1 after stop/expiry). */
  async ensureActive(scope: ServerAgentKeyScope, venueMaxMs?: number): Promise<ServerAgentKey> {
    const o = scope.owner.toLowerCase();
    const normalized: ServerAgentKeyScope = { ...scope, owner: o };
    const at = this.deps.now();
    const all = await this.deps.store.list(normalized);
    const active = all.find((r) => r.status === 'active') ?? null;
    if (active && active.validUntil.getTime() > at.getTime()) return active;
    if (active) {
      await this.deps.store.stopOne(normalized, { generation: active.generation, reason: 'expired', at });
      const pending = all.find((r) => r.status === 'pending_renewal' && r.validUntil.getTime() > at.getTime());
      if (pending) {
        await this.deps.store.promoteRenewal(normalized, pending.generation, at);
        const refreshed = (await this.deps.store.list(normalized)).find((r) => r.status === 'active');
        if (refreshed) return refreshed;
      }
    }
    const generation = all.reduce((m, r) => Math.max(m, r.generation), -1) + 1;
    const account = this.derive({ kind: scope.kind, userId: scope.userId, owner: o, generation });
    return this.deps.store.insertOnce({
      userId: scope.userId,
      venueId: scope.venueId,
      owner: o,
      kind: scope.kind,
      generation,
      agentAddress: account.address.toLowerCase(),
      validUntil: agentValidUntil(at, venueMaxMs),
      status: 'active',
      stoppedReason: null,
      stoppedAt: null,
      createdAt: at,
    });
  }

  /** Allocates (or returns) the `pending_renewal` generation for an active key inside its renewal window. */
  async ensurePendingRenewal(scope: ServerAgentKeyScope, venueMaxMs?: number): Promise<ServerAgentKey> {
    const o = scope.owner.toLowerCase();
    const normalized: ServerAgentKeyScope = { ...scope, owner: o };
    const at = this.deps.now();
    const all = await this.deps.store.list(normalized);
    const pending = all.find((r) => r.status === 'pending_renewal' && r.validUntil.getTime() > at.getTime());
    if (pending) return pending;
    const stale = all.find((r) => r.status === 'pending_renewal');
    if (stale) await this.deps.store.stopOne(normalized, { generation: stale.generation, reason: 'expired', at });
    const generation = all.reduce((m, r) => Math.max(m, r.generation), -1) + 1;
    const account = this.derive({ kind: scope.kind, userId: scope.userId, owner: o, generation });
    return this.deps.store.insertOnce({
      userId: scope.userId,
      venueId: scope.venueId,
      owner: o,
      kind: scope.kind,
      generation,
      agentAddress: account.address.toLowerCase(),
      validUntil: agentValidUntil(at, venueMaxMs),
      status: 'pending_renewal',
      stoppedReason: null,
      stoppedAt: null,
      createdAt: at,
    });
  }

  /**
   * Reads the venue's live agent list and synchronizes renewal state: adopts a pre-migration generation-0 key once if
   * already live on the venue, promotes any newly approved `pending_renewal` key to `active`, and finds the newest
   * stopped key still listed on the venue for wallet revocation.
   */
  async statusOnVenue(input: {
    readonly userId: string;
    readonly kind: ServerAgentKeyKind;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
  }): Promise<ServerAgentVenueStatus> {
    const { userId, kind, venue, account } = input;
    const owner = account.owner.toLowerCase();
    const scope: ServerAgentKeyScope = { userId, venueId: account.venueId, owner, kind };
    const now = this.deps.now();
    const nowMs = now.getTime();
    const agents = (await venue.agents(account)).value;
    let all = await this.deps.store.list(scope);

    if (all.length === 0 && this.deps.keySeed.trim() !== '') {
      const gen0Addr = this.derive({ kind, userId, owner, generation: 0 }).address.toLowerCase();
      const listed0 = isListedLive(agents, gen0Addr, nowMs);
      if (listed0 !== null) {
        const cap = agentValidUntil(now, venue.venue.agentValidityMaxMs);
        const validUntil = listed0.validUntil && listed0.validUntil.getTime() < cap.getTime() ? listed0.validUntil : cap;
        await this.deps.store.insertOnce({
          userId,
          venueId: account.venueId,
          owner,
          kind,
          generation: 0,
          agentAddress: gen0Addr,
          validUntil,
          status: 'active',
          stoppedReason: null,
          stoppedAt: null,
          createdAt: now,
        });
        all = await this.deps.store.list(scope);
      }
    }

    const pending = all.find((r) => r.status === 'pending_renewal') ?? null;
    if (pending && isListedLive(agents, pending.agentAddress, nowMs) !== null) {
      await this.deps.store.promoteRenewal(scope, pending.generation, now);
      all = await this.deps.store.list(scope);
    }

    const active = all.find((r) => r.status === 'active') ?? null;
    const pendingRenewal = all.find((r) => r.status === 'pending_renewal') ?? null;
    const activeListed = active ? isListedLive(agents, active.agentAddress, nowMs) : null;
    const effectiveValidUntil = active ? (activeListed?.validUntil ?? active.validUntil) : null;
    const approved =
      active !== null &&
      activeListed !== null &&
      active.validUntil.getTime() > nowMs &&
      (activeListed.validUntil === null || activeListed.validUntil.getTime() > nowMs);
    const renewBefore = approved && effectiveValidUntil ? new Date(effectiveValidUntil.getTime() - SERVER_AGENT_RENEW_BEFORE_MS) : null;
    const needsRenewal = approved && renewBefore !== null && nowMs >= renewBefore.getTime();
    const pendingRevoke =
      [...all].reverse().find((r) => r.status === 'stopped' && isListedLive(agents, r.agentAddress, nowMs) !== null) ?? null;

    return { active, pendingRenewal, pendingRevoke, approved, validUntil: effectiveValidUntil, renewBefore, needsRenewal };
  }

  /** Prepares `approve_agent` for either the active unapproved key or (during the renewal window) the next generation. */
  async prepareApproval(input: {
    readonly door: UserVenueDoor;
    readonly principal: Principal;
    readonly kind: ServerAgentKeyKind;
    readonly owner: string;
    readonly retryRefused?: boolean;
  }): Promise<{ readonly key: ServerAgentKey; readonly answer: PreparedAnswer; readonly renewal: boolean }> {
    const { door, principal, kind, owner, retryRefused } = input;
    const venue = await door.venue();
    const account = await door.account(owner);
    const status = await this.statusOnVenue({ userId: principal.userId, kind, venue, account });
    const scope: ServerAgentKeyScope = { userId: principal.userId, venueId: account.venueId, owner: account.owner, kind };
    let target: ServerAgentKey;
    let renewal = false;
    if (status.needsRenewal) {
      target = await this.ensurePendingRenewal(scope, venue.venue.agentValidityMaxMs);
      renewal = true;
    } else {
      target = await this.ensureActive(scope, venue.venue.agentValidityMaxMs);
    }
    const baseKey = serverAgentApprovalKey(kind, account.owner, target.agentAddress);
    const actionKey = retryRefused ? await door.fixedAgentApprovalKey(principal, target.agentAddress, baseKey) : baseKey;
    const stored = await door.stored(principal, actionKey);
    const validUntil =
      stored?.prepared.intent.kind === 'approve_agent' && stored.prepared.intent.validUntil !== null
        ? stored.prepared.intent.validUntil
        : target.validUntil;
    const answer = await door.prepare(principal, {
      owner: account.owner,
      signer: { role: 'owner', address: account.owner },
      intent: { kind: 'approve_agent', agentAddress: target.agentAddress, agentName: SERVER_AGENT_NAMES[kind], validUntil },
      actionKey,
    });
    return { key: target, answer, renewal };
  }

  async prepareApprovalIfConnected(
    input: Parameters<ServerAgentKeys['prepareApproval']>[0],
  ): Promise<Awaited<ReturnType<ServerAgentKeys['prepareApproval']>> | null> {
    try {
      return await this.prepareApproval(input);
    } catch (err) {
      if (err instanceof UserVenueDoorError && WALLET_NOT_CONNECTED.has(err.code)) return null;
      throw err;
    }
  }

  /** Stops all active/pending_renewal keys for `scope` immediately so our server signs nothing more. */
  async stopKey(scope: ServerAgentKeyScope, reason: string): Promise<readonly ServerAgentKey[]> {
    const o = scope.owner.toLowerCase();
    const normalized: ServerAgentKeyScope = { ...scope, owner: o };
    const at = this.deps.now();
    const existing = await this.deps.store.list(normalized);
    if (existing.length === 0 && this.deps.keySeed.trim() !== '') {
      const legacy = this.derive({ kind: scope.kind, userId: scope.userId, owner: o, generation: 0 });
      const inserted = await this.deps.store.insertOnce({
        userId: scope.userId,
        venueId: scope.venueId,
        owner: o,
        kind: scope.kind,
        generation: 0,
        agentAddress: legacy.address.toLowerCase(),
        validUntil: at,
        status: 'stopped',
        stoppedReason: reason,
        stoppedAt: at,
        createdAt: at,
      });
      return [inserted];
    }
    return this.deps.store.stopAll(normalized, reason, at);
  }

  /** The next generation index that will be allocated for `scope` when no active key exists. */
  async nextGeneration(scope: ServerAgentKeyScope): Promise<number> {
    const all = await this.deps.store.list(scope);
    return all.reduce((m, r) => Math.max(m, r.generation), -1) + 1;
  }

  /** Stops all keys of `kind` for `userId` across every owner/venue, and prepares `revoke_agent` on the door for any still live. */
  async freezeUser(input: {
    readonly door: UserVenueDoor;
    readonly principal: Principal;
    readonly userId: string;
    readonly kind: ServerAgentKeyKind;
    readonly extraOwners?: readonly { readonly venueId: string; readonly owner: string }[];
  }): Promise<number> {
    const { door, principal, userId, kind, extraOwners = [] } = input;
    const venue = await door.venue();
    const rows = await this.deps.store.listForUser(userId, kind);
    const pairs = new Map<string, { venueId: string; owner: string }>();
    for (const r of rows) pairs.set(`${r.venueId}\u0000${r.owner}`, { venueId: r.venueId, owner: r.owner });
    for (const e of extraOwners) {
      const o = e.owner.toLowerCase();
      pairs.set(`${e.venueId}\u0000${o}`, { venueId: e.venueId, owner: o });
    }
    let stoppedCount = 0;
    for (const { venueId, owner } of pairs.values()) {
      const stopped = await this.stopKey({ userId, venueId, owner, kind }, 'account_frozen');
      stoppedCount += stopped.length;
      if (venueId !== venue.venue.id) continue;
      const account: UserVenueAccount = { venueId, owner, subAccount: null };
      await this.prepareRevokeIfListed({ door, principal, kind, venue, account });
    }
    return stoppedCount;
  }

  /**
   * Prepares `revoke_agent` for the most recent stopped key still listed live on the venue, or returns `null` if none is
   * listed. Safe to repeat: reuses the stored prepared revoke action under its business key.
   */
  async prepareRevokeIfListed(input: {
    readonly door: UserVenueDoor;
    readonly principal: Principal;
    readonly kind: ServerAgentKeyKind;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
    readonly agentAddress?: string;
  }): Promise<{ readonly key: ServerAgentKey; readonly answer: PreparedAnswer } | null> {
    const { door, principal, kind, venue, account, agentAddress } = input;
    const owner = account.owner.toLowerCase();
    const nowMs = this.deps.now().getTime();
    const agents = (await venue.agents(account)).value;
    const all = await this.deps.store.list({ userId: principal.userId, venueId: account.venueId, owner, kind });
    const target = agentAddress
      ? (all.find((r) => r.agentAddress === agentAddress.toLowerCase() && isListedLive(agents, r.agentAddress, nowMs) !== null) ?? null)
      : ([...all].reverse().find((r) => r.status === 'stopped' && isListedLive(agents, r.agentAddress, nowMs) !== null) ?? null);
    if (!target) return null;
    const actionKey = serverAgentRevokeKey(kind, owner, target.agentAddress);
    const answer = await door.prepare(principal, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'revoke_agent', agentAddress: target.agentAddress },
      actionKey,
    });
    return { key: target, answer };
  }

  /**
   * Returns the signer for a server-initiated action, or `null` if our signing has been stopped or expired.
   * For `cancel_order` cleanup during freeze/stop, `allowStoppedForCancel` prefers the active key listed live on the
   * venue, else the most recent stopped key still listed live on the venue, never a `pending_renewal` or unlisted key.
   */
  async signingKeyFor(
    scope: ServerAgentKeyScope,
    opts: { readonly allowStoppedForCancel?: boolean; readonly agentAddress?: string; readonly venue?: UserVenue } = {},
  ): Promise<{ readonly signer: PrivateKeyAccount; readonly key: ServerAgentKey } | null> {
    const o = scope.owner.toLowerCase();
    const normalized: ServerAgentKeyScope = { ...scope, owner: o };
    let all = await this.deps.store.list(normalized);
    if (opts.venue && (all.length === 0 || all.some((r) => r.status === 'pending_renewal'))) {
      await this.statusOnVenue({
        userId: scope.userId,
        kind: scope.kind,
        venue: opts.venue,
        account: { venueId: scope.venueId, owner: o, subAccount: null },
      });
      all = await this.deps.store.list(normalized);
    }
    if (opts.allowStoppedForCancel) {
      const nowMs = this.deps.now().getTime();
      const agents = opts.venue ? (await opts.venue.agents({ venueId: scope.venueId, owner: o, subAccount: null })).value : null;
      const usable = (r: ServerAgentKey): boolean =>
        r.status !== 'pending_renewal' && (agents === null || isListedLive(agents, r.agentAddress, nowMs) !== null);
      const wantAddr = opts.agentAddress?.toLowerCase();
      const target = wantAddr
        ? (all.find((r) => r.agentAddress === wantAddr && usable(r)) ?? null)
        : (all.find((r) => r.status === 'active' && usable(r)) ??
          [...all].reverse().find((r) => r.status === 'stopped' && usable(r)) ??
          null);
      if (target)
        return { signer: this.derive({ kind: scope.kind, userId: scope.userId, owner: o, generation: target.generation }), key: target };
      if (all.length === 0) {
        const signer = this.derive({ kind: scope.kind, userId: scope.userId, owner: o, generation: 0 });
        const addr = signer.address.toLowerCase();
        if ((!wantAddr || addr === wantAddr) && (agents === null || isListedLive(agents, addr, nowMs) !== null)) {
          const at = this.deps.now();
          return {
            signer,
            key: {
              userId: scope.userId,
              venueId: scope.venueId,
              owner: o,
              kind: scope.kind,
              generation: 0,
              agentAddress: addr,
              validUntil: new Date(at.getTime() + SERVER_AGENT_TTL_MS),
              status: 'stopped',
              stoppedReason: null,
              stoppedAt: null,
              createdAt: at,
            },
          };
        }
      }
      return null;
    }
    const active = all.find((r) => r.status === 'active') ?? null;
    if (!active) return null;
    if (active.validUntil.getTime() <= this.deps.now().getTime()) return null;
    return { signer: this.derive({ kind: scope.kind, userId: scope.userId, owner: o, generation: active.generation }), key: active };
  }

  /** Checks whether `actionKey` belongs to an approval (active or pending renewal) or a revoke for `scope`. */
  async classifyActionKey(
    scope: ServerAgentKeyScope,
    actionKey: string,
  ): Promise<{ readonly step: 'approve_agent' | 'revoke_agent'; readonly key: ServerAgentKey } | null> {
    const o = scope.owner.toLowerCase();
    const all = await this.deps.store.list({ ...scope, owner: o });
    for (const r of all) {
      const approveBase = serverAgentApprovalKey(scope.kind, o, r.agentAddress);
      if (actionKey === approveBase || actionKey.startsWith(`${approveBase}:`)) {
        return { step: 'approve_agent', key: r };
      }
      if (actionKey === serverAgentRevokeKey(scope.kind, o, r.agentAddress)) {
        return { step: 'revoke_agent', key: r };
      }
    }
    return null;
  }
}
