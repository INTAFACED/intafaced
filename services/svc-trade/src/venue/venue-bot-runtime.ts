import { logLine } from '@intafaced/feature-kit';
import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type { TypedDataDefinition } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, div, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { AuthError, type Principal } from '@intafaced/auth';
import { JurisdictionError } from '@intafaced/contracts/trpc';
import {
  encodeVenueWire,
  isTestVenue,
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueOrder,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { Decision } from './by-itself.js';
import { NO_PAUSES, type PauseSnapshot } from '../controls/platform-pauses.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { assertPlaceEligible } from '../spot/place-eligibility.js';
import {
  InMemoryServerAgentKeyStore,
  ServerAgentKeys,
  type NextMode,
  type ServerAgentKeyKind,
  type ServerAgentKeyStore,
  type ServerAgentVenueStatus,
} from './server-agent-keys.js';
import type { SessionReplaced } from './session-key.js';
import { assertInteractive, isInteractive, UserVenueDoorError, type PreparedAnswer, type UserVenueDoor } from './user-venue-door.js';

export const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
export const REQUEST_KEY = /^[A-Za-z0-9:._-]{8,120}$/;
const OPEN_VENUE_STATUSES: ReadonlySet<string> = new Set(['pending', 'open', 'partially_filled']);

export const sameOwner = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const sumOf = (xs: readonly Amount[]) => xs.reduce((a, b) => add(a, b), ZERO);
export const sha256Hex = (parts: readonly string[]): string => createHash('sha256').update(parts.join('\0')).digest('hex');

export function sha256UuidV5(namespace: string, userId: string, clientRequestId: string): string {
  const hex = sha256Hex([namespace, userId, clientRequestId]);
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const isTypedData = (v: unknown): v is TypedDataDefinition =>
  typeof v === 'object' && v !== null && 'domain' in v && 'types' in v && 'primaryType' in v && 'message' in v;

/** What signs with the same agent. The exchange gives an account three places for named agents, and each device that trades takes one, so what guards a person's trades and coins shares one. */
export interface AgentUse {
  /** How much runs with it now. */
  uses(userId: string, owner: string): Promise<number>;
  /** The agent is taken back: nothing that needs it goes on. */
  stopUses(userId: string, owner: string, reason: string): Promise<void>;
}

export interface VenueBotRuntimeDeps {
  readonly kind: ServerAgentKeyKind;
  readonly sharedWith?: () => readonly (AgentUse | null)[];
  /** How many stops and targets of entries that haven't filled yet need this agent once they do. */
  readonly waitingExits?: (userId: string, owner: string) => Promise<number>;
  readonly door: UserVenueDoor;
  readonly keys?: ServerAgentKeyStore;
  readonly keySeed: string;
  readonly freeze: AccountFreezeRead | null;
  readonly platformPauses?: () => Promise<PauseSnapshot>;
  readonly now: () => Date;
  readonly seedUnsetError: () => Error;
}

export class VenueBotRuntime {
  private readonly driving = new Map<string, Promise<unknown>>();
  readonly keys: ServerAgentKeys;

  constructor(private readonly deps: VenueBotRuntimeDeps) {
    this.keys = new ServerAgentKeys({
      store: deps.keys ?? new InMemoryServerAgentKeyStore(),
      keySeed: deps.keySeed,
      now: deps.now,
    });
  }

  get kind(): ServerAgentKeyKind {
    return this.deps.kind;
  }

  private sharers(): readonly AgentUse[] {
    return (this.deps.sharedWith?.() ?? []).filter((one) => one !== null);
  }

  requireSeed(): void {
    if (this.deps.keySeed.trim() === '') throw this.deps.seedUnsetError();
  }

  deriveKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    this.requireSeed();
    return this.keys.derive({ kind: this.deps.kind, userId, owner, generation });
  }

  pauses(): Promise<PauseSnapshot> {
    return this.deps.platformPauses ? this.deps.platformPauses() : Promise.resolve(NO_PAUSES);
  }

  async locked<T>(id: string, f: () => Promise<T>): Promise<T> {
    const before = this.driving.get(id) ?? Promise.resolve();
    const run = before.then(f, f);
    const settled = run.catch(() => undefined);
    this.driving.set(id, settled);
    try {
      return await run;
    } finally {
      if (this.driving.get(id) === settled) this.driving.delete(id);
    }
  }

  async venueOf(owner: string): Promise<{ venue: UserVenue; account: UserVenueAccount }> {
    return { venue: await this.deps.door.venue(), account: await this.deps.door.account(owner) };
  }

  async bestBook(symbol: string): Promise<{ bid: Amount | null; ask: Amount | null; mid: Amount | null }> {
    const book = (await (await this.deps.door.venue()).book(symbol, 1)).value;
    const bid = book.bids[0]?.price ?? null;
    const ask = book.asks[0]?.price ?? null;
    return { bid, ask, mid: bid !== null && ask !== null ? div(add(bid, ask), parseAmount('2'), 'half-up') : null };
  }

  async assertBuilderFeeApproved(spec: {
    owner: string;
    symbol: string;
    onUnpublished: () => Error;
    onUnapproved: (displayName: string, feeBps: string) => Error;
  }): Promise<void> {
    const { venue, account } = await this.venueOf(spec.owner);
    const fee = await this.deps.door.builderFeeFor(spec.symbol, 'sell', 'spot');
    const status = await this.deps.door.status();
    const builder = 'builder' in status ? status.builder : null;
    if (fee === null || !builder) throw spec.onUnpublished();
    if (!fee.carries) return;
    const approved = (await venue.builderFeeApproval(account, builder.address)).value;
    // Who agreed to less sells at that (the door's `withinAgreed`). Only who never agreed to any couldn't sell.
    if (compare(approved, fee.feeBps) < 0 && approved <= ZERO) throw spec.onUnapproved(venue.venue.displayName, formatAmount(fee.feeBps));
  }

  async mayTrade(userId: string, region: string, tier: Principal['tier']): Promise<boolean> {
    if (!this.deps.freeze || (await this.deps.freeze.frozen(userId))) return false;
    try {
      assertPlaceEligible({ tier, region });
      return true;
    } catch (err) {
      if (err instanceof AuthError || err instanceof JurisdictionError) return false;
      throw err;
    }
  }

  async fillsOf(spec: { actor: Principal; owner: string; since: Date; orderKey: string }): Promise<UserVenueFill[]> {
    const cloid = (await this.deps.door.stored(spec.actor, spec.orderKey))?.prepared.venueClientOrderId;
    if (!cloid) return [];
    const { venue, account } = await this.venueOf(spec.owner);
    return (await venue.fills(account, spec.since)).value.filter((f) => f.venueClientOrderId?.toLowerCase() === cloid.toLowerCase());
  }

  async stopKeyIfLastUse<T extends { venueId: string; owner: string }>(spec: {
    userId: string;
    venueId: string;
    owner: string;
    list: () => Promise<readonly T[]>;
    isKept: (item: T) => boolean;
  }): Promise<void> {
    const o = spec.owner.toLowerCase();
    const stillLive = (await spec.list()).some((x) => x.venueId === spec.venueId && sameOwner(x.owner, o) && spec.isKept(x));
    if (!stillLive)
      await this.keys.stopKey({ userId: spec.userId, venueId: spec.venueId, owner: o, kind: this.deps.kind }, 'last_use_ended');
  }

  async tickEach<T extends { userId: string }>(spec: {
    list: () => Promise<readonly T[]>;
    idOf: (item: T) => string;
    find: (id: string) => Promise<T | null>;
    isLive: (item: T) => boolean;
    liveTier: (userId: string) => Promise<Principal['tier']>;
    step: (item: T, tier: Principal['tier']) => Promise<void>;
    logMsg: string;
    logKey: string;
  }): Promise<void> {
    for (const item of await spec.list()) {
      const id = spec.idOf(item);
      try {
        const tier = await spec.liveTier(item.userId);
        await this.locked(id, async () => {
          const now = await spec.find(id);
          if (now && spec.isLive(now)) await spec.step(now, tier);
        });
      } catch (err) {
        process.stderr.write(
          logLine({ level: 'warn', msg: spec.logMsg, [spec.logKey]: id, message: err instanceof Error ? err.message : String(err) }),
        );
      }
    }
  }

  async readOpenOrders<T extends { orderKey: string; status: string }>(spec: {
    actor: Principal;
    owner: string;
    since: Date;
    orders: readonly T[];
    onRefused: (order: T) => Promise<void>;
    onClosed: (order: T, venueOrder: UserVenueOrder, fills: readonly UserVenueFill[]) => Promise<void>;
  }): Promise<void> {
    for (const o of spec.orders) {
      if (o.status !== 'open') continue;
      let read;
      try {
        read = await this.deps.door.orderByKey(spec.actor, o.orderKey);
      } catch (err) {
        if (err instanceof UserVenueDoorError && err.code === 'trade.venue_action_unknown') continue;
        throw err;
      }
      if (read.state === 'refused') {
        await spec.onRefused(o);
        continue;
      }
      if (read.state !== 'accepted' || !read.order) continue;
      if (OPEN_VENUE_STATUSES.has(read.order.status)) continue;
      const fills = await this.fillsOf({ actor: spec.actor, owner: spec.owner, since: spec.since, orderKey: o.orderKey });
      await spec.onClosed(o, read.order, fills);
    }
  }

  async sendAsAgent(spec: {
    userId: string;
    venueId: string;
    owner: string;
    actor: Principal;
    intent: PlaceUserOrderIntent | { kind: 'cancel_order'; symbol: string; clientOrderKey: string };
    outsideMessage: (key: string) => string;
    allowStoppedForCancel?: boolean;
    catchDoorError?: boolean;
    checkTypedData?: boolean;
    /** Asked once it is stored and right before it is signed. Null: whoever sends it was turned off meanwhile, so it is taken back. */
    decide?: () => Promise<Decision | null>;
  }): Promise<'done' | 'refused' | 'pending'> {
    this.requireSeed();
    const venue = await this.deps.door.venue();
    const signing = await this.keys.signingKeyFor(
      { userId: spec.userId, venueId: spec.venueId, owner: spec.owner, kind: this.deps.kind },
      { venue, ...(spec.allowStoppedForCancel ? { allowStoppedForCancel: true } : {}) },
    );
    if (!signing) return 'refused';
    const { signer, key: activeKey } = signing;
    const key = spec.intent.kind === 'cancel_order' ? `${spec.intent.clientOrderKey}:cancel` : spec.intent.clientOrderKey;
    const stored = await this.deps.door.stored(spec.actor, key);
    let answer: { actionKey: string; prepared: PreparedVenueAction; signed: boolean; lastOutcome: VenueSubmitOutcome | null };
    try {
      answer = stored
        ? { actionKey: stored.businessKey, prepared: stored.prepared, signed: stored.signature !== null, lastOutcome: stored.lastOutcome }
        : await this.deps.door.prepare(spec.actor, {
            owner: spec.owner,
            signer: { role: 'agent', address: activeKey.agentAddress },
            intent: spec.intent,
            actionKey: key,
          });
    } catch (err) {
      if (err instanceof VenueRefusalError || err instanceof AuthError || (spec.catchDoorError && err instanceof UserVenueDoorError)) {
        return 'refused';
      }
      throw err;
    }
    if (
      !sameOwner(answer.prepared.account.owner, spec.owner) ||
      answer.prepared.account.subAccount !== null ||
      answer.prepared.signer.role !== 'agent'
    ) {
      throw new Error(spec.outsideMessage(key));
    }
    if (answer.signed && answer.lastOutcome?.definite) return answer.lastOutcome.accepted ? 'done' : 'refused';
    if (spec.checkTypedData && !isTypedData(answer.prepared.typedData)) {
      throw new Error(`order ${key} came back with no typed data to sign`);
    }
    const sentBy = answer.signed ? undefined : await spec.decide?.();
    if (sentBy === null) {
      await this.deps.door.withdrawUnsent(spec.actor, answer.actionKey);
      return 'refused';
    }
    const signature = await signer.signTypedData(answer.prepared.typedData as TypedDataDefinition);
    let outcome: VenueSubmitOutcome;
    try {
      outcome = (
        await this.deps.door.submit(
          spec.actor,
          answer.actionKey,
          { digest: answer.prepared.digest, signature, signedBy: activeKey.agentAddress },
          sentBy ? { sentBy } : {},
        )
      ).outcome;
    } catch (err) {
      if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? 'pending' : 'refused';
      throw err;
    }
    return !outcome.definite ? 'pending' : outcome.accepted ? 'done' : 'refused';
  }

  async submitPermission(spec: {
    principal: Principal;
    userId: string;
    venueId: string;
    owner: string;
    actionKey: string;
    signature: VenueSignature;
    legacyMatches: boolean;
    requireSigning?: {
      isSigning: boolean;
      allowRenewal: (keyStatus: string) => boolean;
      isPermitted: () => Promise<boolean>;
      notSigningError: () => Error;
    };
    notFoundError: () => Error;
    frozenError: () => Error;
    refusedError: (kind: 'revoke' | 'approve', detail: string) => Error;
  }): Promise<{ step: 'revoked' } | { step: 'approved'; status: ServerAgentVenueStatus }> {
    const classified = await this.keys.classifyActionKey(
      { userId: spec.userId, venueId: spec.venueId, owner: spec.owner, kind: this.deps.kind },
      spec.actionKey,
    );
    if (!classified && !spec.legacyMatches) throw spec.notFoundError();
    if ((classified?.step ?? 'approve_agent') === 'revoke_agent') {
      const answer = await this.deps.door.submit(spec.principal, spec.actionKey, spec.signature);
      if (answer.outcome.definite && !answer.outcome.accepted) throw spec.refusedError('revoke', answer.outcome.refusal.detail);
      return { step: 'revoked' };
    }
    const gate = spec.requireSigning;
    if (gate && !gate.allowRenewal(classified?.key.status ?? '') && !gate.isSigning && !(await gate.isPermitted())) {
      throw gate.notSigningError();
    }
    if (this.deps.freeze && (await this.deps.freeze.frozen(spec.userId))) throw spec.frozenError();
    const answer = await this.deps.door.submit(spec.principal, spec.actionKey, spec.signature);
    if (answer.outcome.definite && !answer.outcome.accepted) throw spec.refusedError('approve', answer.outcome.refusal.detail);
    const { venue, account } = await this.venueOf(spec.owner);
    return { step: 'approved', status: await this.keys.statusOnVenue({ userId: spec.userId, kind: this.deps.kind, venue, account }) };
  }

  async prepareNext<T extends z.ZodType>(spec: {
    principal: Principal;
    mode: NextMode;
    venue: UserVenue;
    account: UserVenueAccount;
    keyStatus: ServerAgentVenueStatus;
    wantsApprove: boolean;
    wantsRevoke: boolean;
    typedDataSchema: T;
  }): Promise<{ step: 'approve_agent' | 'revoke_agent'; actionKey: string; digest: string; typedData: z.output<T> } | null> {
    if (spec.mode === 'none' || !isInteractive(spec.principal)) return null;
    if (spec.wantsApprove) {
      const approval = { door: this.deps.door, principal: spec.principal, kind: this.deps.kind, owner: spec.account.owner };
      const prepared =
        spec.mode === 'ifConnected' ? await this.keys.prepareApprovalIfConnected(approval) : await this.keys.prepareApproval(approval);
      const ans = prepared?.answer;
      return ans
        ? {
            step: 'approve_agent',
            actionKey: ans.actionKey,
            digest: ans.prepared.digest,
            typedData: spec.typedDataSchema.parse(encodeVenueWire(ans.prepared.typedData)),
          }
        : null;
    }
    if (spec.wantsRevoke && spec.keyStatus.active === null && spec.keyStatus.pendingRevoke) {
      const rev = await this.keys.prepareRevokeIfListed({
        door: this.deps.door,
        principal: spec.principal,
        kind: this.deps.kind,
        venue: spec.venue,
        account: spec.account,
      });
      return rev
        ? {
            step: 'revoke_agent',
            actionKey: rev.answer.actionKey,
            digest: rev.answer.prepared.digest,
            typedData: spec.typedDataSchema.parse(encodeVenueWire(rev.answer.prepared.typedData)),
          }
        : null;
    }
    return null;
  }

  async agentSummary(spec: { principal: Principal; owner: string; activeUses: (account: UserVenueAccount) => Promise<number> }): Promise<{
    agentAddress: string;
    agentName: string;
    approved: boolean;
    validUntil: Date | null;
    renewBefore: Date | null;
    needsRenewal: boolean;
    activeUses: number;
    /** What else signs with this agent, and ends with it. */
    otherUses: number;
    /** What stays on the list without this agent, and isn't set when its entry fills. */
    waitingExits: number;
    revokePending: boolean;
    /** Every place at the exchange is taken, so allowing this ends trading in `replaces`. Null there: nobody trades with the one that goes. */
    makesRoom: { readonly replaces: SessionReplaced | null } | null;
    /** Every place is taken, and by nothing that can make room. */
    placesFull: boolean;
  }> {
    this.requireSeed();
    const { venue, account } = await this.venueOf(spec.owner);
    const status = await this.keys.statusOnVenue({ userId: spec.principal.userId, kind: this.deps.kind, venue, account });
    const [activeUses, waitingExits, ...others] = await Promise.all([
      spec.activeUses(account),
      this.deps.waitingExits?.(spec.principal.userId, account.owner) ?? 0,
      ...this.sharers().map((one) => one.uses(spec.principal.userId, account.owner)),
    ]);
    const nextGen = status.active
      ? status.active.generation
      : await this.keys.nextGeneration({
          userId: spec.principal.userId,
          venueId: account.venueId,
          owner: account.owner,
          kind: this.deps.kind,
        });
    const needed = status.approved
      ? null
      : await this.keys.placeNeeded({
          door: this.deps.door,
          principal: spec.principal,
          kind: this.deps.kind,
          owner: account.owner,
          limit: venue.venue.namedAgentsOnMain,
          status,
        });
    const address = status.active?.agentAddress ?? this.deriveKey(spec.principal.userId, account.owner, nextGen).address.toLowerCase();
    return {
      agentAddress: address,
      agentName: this.deps.kind,
      approved: status.approved && status.active !== null,
      validUntil: status.validUntil,
      renewBefore: status.renewBefore,
      needsRenewal: status.needsRenewal,
      activeUses,
      otherUses: others.reduce((all, one) => all + one, 0),
      waitingExits,
      revokePending: status.active === null && status.pendingRevoke !== null,
      makesRoom: needed?.made ? { replaces: needed.made.replaces } : null,
      placesFull: needed !== null && needed.made === null,
    };
  }

  async prepareAgentApproval(spec: { principal: Principal; owner: string; frozenError: () => Error }): Promise<PreparedAnswer> {
    this.requireSeed();
    if (this.deps.freeze && (await this.deps.freeze.frozen(spec.principal.userId))) throw spec.frozenError();
    return (
      await this.keys.prepareApproval({
        door: this.deps.door,
        principal: spec.principal,
        kind: this.deps.kind,
        owner: spec.owner,
        pressed: true,
      })
    ).answer;
  }

  async revokeAgent(spec: {
    principal: Principal;
    owner: string;
    beforeStop?: (account: UserVenueAccount) => Promise<void>;
    afterStop?: (account: UserVenueAccount) => Promise<void>;
  }): Promise<{ readonly revoked: true; readonly agentAddress: string | null; readonly revoke: PreparedAnswer | null }> {
    // Before anything ends: whoever may not take it back must not leave the person without what it was protecting.
    assertInteractive(spec.principal, 'revoke_agent');
    this.requireSeed();
    const { venue, account } = await this.venueOf(spec.owner);
    // Asked while the key still signs, because what goes on with another one isn't ended, and first, so that nothing has ended when it fails.
    const ending: AgentUse[] = [];
    for (const one of this.sharers()) if ((await one.uses(spec.principal.userId, account.owner)) > 0) ending.push(one);
    if (spec.beforeStop) await spec.beforeStop(account);
    const stopped = await this.keys.stopKey(
      { userId: spec.principal.userId, venueId: account.venueId, owner: account.owner, kind: this.deps.kind },
      'user_revoke',
    );
    if (spec.afterStop) await spec.afterStop(account);
    for (const one of ending) await one.stopUses(spec.principal.userId, account.owner, 'agent_revoked');
    const rev = await this.keys.prepareRevokeIfListed({
      door: this.deps.door,
      principal: spec.principal,
      kind: this.deps.kind,
      venue,
      account,
    });
    return { revoked: true, agentAddress: rev?.key.agentAddress ?? stopped.at(-1)?.agentAddress ?? null, revoke: rev?.answer ?? null };
  }

  async venueSection<T extends z.ZodType>(spec: {
    principal: Principal;
    mode: NextMode;
    userId: string;
    venueId: string;
    owner: string;
    agentAddress: string;
    isSigning: boolean;
    isLive: boolean;
    isEnded: boolean;
    typedDataSchema: T;
  }) {
    const { venue, account } = await this.venueOf(spec.owner);
    const keyStatus = await this.keys.statusOnVenue({ userId: spec.userId, kind: this.deps.kind, venue, account });
    const next = await this.prepareNext({
      principal: spec.principal,
      mode: spec.mode,
      venue,
      account,
      keyStatus,
      wantsApprove: spec.isSigning || (spec.isLive && (keyStatus.needsRenewal || !keyStatus.approved)),
      wantsRevoke: spec.isEnded,
      typedDataSchema: spec.typedDataSchema,
    });
    return {
      venue: {
        id: spec.venueId,
        name: venue.venue.displayName,
        test: isTestVenue(venue.venue),
        owner: spec.owner,
        agentAddress: spec.isLive && keyStatus.active ? keyStatus.active.agentAddress : spec.agentAddress,
        agentName: this.deps.kind,
        validUntil: keyStatus.validUntil?.toISOString() ?? null,
        renewBefore: keyStatus.renewBefore?.toISOString() ?? null,
        needsRenewal: keyStatus.needsRenewal,
      },
      next,
    };
  }
}
