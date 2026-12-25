import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, formatAmount, isNegative, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import { autoTopUpViewSchema } from '@intafaced/contracts/trade-auto-top-up-procedures';
import {
  isTestVenue,
  VenueRefusalError,
  type UserVenue,
  type UserVenueAccount,
  type UserVenuePosition,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import type { AutoTopUpAdd, AutoTopUpPermission, AutoTopUpSetting, AutoTopUpStore } from './auto-top-up-store.js';
import { venueNotAsked } from './door-refusal.js';
import { engineActor } from './protections.js';
import { freezePrincipal } from './self-freeze.js';
import { serverAgentApprovalKey, type NextMode, type ServerAgentKeyStore, type ServerAgentVenueStatus } from './server-agent-keys.js';
import type { UserVenueDoor } from './user-venue-door.js';
import { isTypedData, sameOwner, sumOf, VenueBotRuntime, type AgentUse } from './venue-bot-runtime.js';
import { inOrderLane } from './venue-lane.js';

/** What signs top-ups: the agent of the stops, so that both take one place at the exchange, and the one they had before, for whoever approved it. */
const AGENTS = ['protections', 'auto-top-up'] as const;
/** A trade that is missing from the exchange's list for this long has ended, and its top-ups with it: the next one is another trade. */
const TRADE_ENDED_MS = 60_000;
const autoTopUpAgentKey = (owner: string, agentAddress: string) => serverAgentApprovalKey('auto-top-up', owner, agentAddress);
export const autoTopUpChangeKey = (owner: string, symbol: string, sequence: number) =>
  `margin:${owner.toLowerCase()}:${symbol.toLowerCase()}:auto:${sequence}`;

const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;

export type AutoTopUpErrorCode =
  | 'trade.auto_top_up_unavailable'
  | 'trade.auto_top_up_request_invalid'
  | 'trade.auto_top_up_field_invalid'
  | 'trade.auto_top_up_no_position'
  | 'trade.auto_top_up_agent_key_unset'
  | 'trade.auto_top_up_not_asked';

export class AutoTopUpError extends Error {
  constructor(
    message: string,
    readonly code: AutoTopUpErrorCode,
    readonly field: string | null = null,
  ) {
    super(message);
    this.name = 'AutoTopUpError';
  }
}

export type AutoTopUpView = z.input<typeof autoTopUpViewSchema>;
const NEXT_TYPED_DATA = autoTopUpViewSchema.shape.next.unwrap().shape.typedData;

export interface AutoTopUpDeps {
  readonly door: UserVenueDoor;
  readonly store: AutoTopUpStore;
  readonly keys?: ServerAgentKeyStore;
  readonly keySeed: string;
  readonly freeze: AccountFreezeRead | null;
  readonly now: () => Date;
}

export interface AutoTopUpSetInput {
  readonly owner: string;
  readonly symbol: string;
  readonly triggerLevel?: string | null;
  readonly amountEach?: string | null;
  readonly cap?: string | null;
  readonly permissionCap?: string | null;
  /** The total for all trades is what their own caps add up to, so nobody types a second limit. */
  readonly capsAddUp?: boolean;
}

function amountField(raw: string | null | undefined, field: string): Amount {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!DECIMAL_RE.test(v)) throw new AutoTopUpError(`${field} must be an amount, like 10 or 2.5`, 'trade.auto_top_up_field_invalid', field);
  const amount = parseAmount(v);
  if (compare(amount, ZERO) <= 0) throw new AutoTopUpError(`${field} must be above zero`, 'trade.auto_top_up_field_invalid', field);
  return amount;
}

const floorZero = (x: Amount) => (isNegative(x) ? ZERO : x);
const isOpenIsolated = (p: UserVenuePosition, symbol: string) =>
  p.symbol === symbol && p.marginMode === 'isolated' && compare(p.size, ZERO) !== 0;

export class VenueAutoTopUp implements AgentUse {
  private readonly driving = new Set<string>();
  /** Since when a trade with top-ups is missing from the exchange's list. */
  private readonly gone = new Map<string, number>();
  private readonly rt: VenueBotRuntime;
  private readonly before: VenueBotRuntime;

  constructor(private readonly deps: AutoTopUpDeps) {
    const shared = {
      door: deps.door,
      ...(deps.keys ? { keys: deps.keys } : {}),
      keySeed: deps.keySeed,
      freeze: deps.freeze,
      now: deps.now,
      seedUnsetError: () =>
        new AutoTopUpError(
          'No key seed is set for the auto top-up agent key (owner value blank), so auto top-up does not run',
          'trade.auto_top_up_agent_key_unset',
        ),
    };
    this.rt = new VenueBotRuntime({ ...shared, kind: AGENTS[0] });
    this.before = new VenueBotRuntime({ ...shared, kind: AGENTS[1] });
  }

  /** The agent that signs this account's top-ups, and how it stands at the exchange. */
  private async agentOf(
    userId: string,
    { venue, account }: { readonly venue: UserVenue; readonly account: UserVenueAccount },
  ): Promise<{ readonly rt: VenueBotRuntime; readonly status: ServerAgentVenueStatus; readonly left: ServerAgentVenueStatus | null }> {
    const status = await this.rt.keys.statusOnVenue({ userId, kind: this.rt.kind, venue, account });
    if (status.approved) return { rt: this.rt, status, left: null };
    const before = await this.before.keys.statusOnVenue({ userId, kind: this.before.kind, venue, account });
    return before.approved ? { rt: this.before, status: before, left: null } : { rt: this.rt, status, left: before };
  }

  async uses(userId: string, owner: string): Promise<number> {
    const on = (await this.deps.store.listForUser(userId)).filter((s) => s.enabled && sameOwner(s.owner, owner)).length;
    return on > 0 && (await this.agentOf(userId, await this.rt.venueOf(owner))).rt === this.rt ? on : 0;
  }

  async stopUses(userId: string, owner: string, reason: string): Promise<void> {
    await this.stop(
      userId,
      (await this.deps.store.listForUser(userId)).filter((s) => sameOwner(s.owner, owner)),
      reason,
    );
  }

  /** Turns them off. What was signed may have reached the exchange, so only what wasn't is written off. */
  private async stop(userId: string, settings: readonly AutoTopUpSetting[], reason: string): Promise<void> {
    const at = this.deps.now();
    const actor = engineActor(userId, 'none');
    for (const s of settings) {
      if (s.enabled) await this.deps.store.turnOff(s.id, at);
      for (const a of (await this.deps.store.adds(s.id)).filter((x) => x.state === 'sending')) {
        const stored = await this.deps.door.stored(actor, a.changeKey);
        if (!stored || stored.signature === null) {
          await this.deps.store.settle({ settingId: a.settingId, sequence: a.sequence, state: 'refused', refusal: reason, at });
        }
      }
    }
  }

  agentKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    return this.rt.deriveKey(userId, owner, generation);
  }

  private async read(owner: string, symbol: string) {
    const { venue, account } = await this.rt.venueOf(owner);
    const market = (await venue.markets(null)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'perpetual') {
      throw new AutoTopUpError(`${symbol} is not a perpetual on ${venue.venue.displayName}`, 'trade.auto_top_up_request_invalid', 'Market');
    }
    const asset = market.marginAccount?.known ? market.marginAccount.value.collateralAsset : market.quoteAsset;
    return { account, venue, asset };
  }

  async get(principal: Principal, owner: string, symbol: string): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(owner, symbol);
    return this.view(principal, { venue, account, asset, mode: 'ifConnected' }, symbol);
  }

  async set(principal: Principal, input: AutoTopUpSetInput): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(input.owner, input.symbol);
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId))) {
      throw new AutoTopUpError('Your account is frozen, so auto top-up cannot be turned on', 'trade.auto_top_up_not_asked');
    }
    const triggerLevel = amountField(input.triggerLevel, 'Margin level');
    const amountEach = amountField(input.amountEach, 'Amount each top-up');
    const cap = amountField(input.cap, 'Cap');
    if (compare(cap, amountEach) < 0) {
      throw new AutoTopUpError(
        `The cap (${formatAmount(cap)} ${asset}) must be at least the amount each top-up adds (${formatAmount(amountEach)} ${asset})`,
        'trade.auto_top_up_field_invalid',
        'Cap',
      );
    }
    if (!(await venue.positions(account)).value.find((p) => isOpenIsolated(p, input.symbol))) {
      throw new AutoTopUpError(
        `You have no isolated position on ${input.symbol} on ${venue.venue.displayName}, so there is no margin to top up`,
        'trade.auto_top_up_no_position',
      );
    }
    this.rt.requireSeed();
    const { rt } = await this.agentOf(principal.userId, { venue, account });
    const key = await rt.keys.ensureActive(
      { userId: principal.userId, venueId: account.venueId, owner: account.owner, kind: rt.kind },
      venue.venue.agentValidityMaxMs,
    );
    const at = this.deps.now();
    let permission = await this.deps.store.permission(principal.userId, account.venueId, account.owner);
    const askedCap = typeof input.permissionCap === 'string' && input.permissionCap.trim() !== '' ? input.permissionCap : null;
    if (askedCap !== null && input.capsAddUp) {
      throw new AutoTopUpError(
        'Say either one cap for all trades, or that their own caps add up to it',
        'trade.auto_top_up_field_invalid',
        'Agent permission cap',
      );
    }
    if (!permission) {
      permission = await this.deps.store.createPermissionOnce({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: key.agentAddress,
        asset,
        cap: input.capsAddUp ? cap : amountField(askedCap, 'Agent permission cap'),
        createdAt: at,
      });
    } else if (askedCap !== null && compare(amountField(askedCap, 'Agent permission cap'), permission.cap) !== 0) {
      throw new AutoTopUpError(
        `The agent permission's cap is set once, when your wallet approves it: it is ${formatAmount(permission.cap)} ${permission.asset}`,
        'trade.auto_top_up_field_invalid',
        'Agent permission cap',
      );
    } else if (permission.agentAddress !== key.agentAddress) {
      await this.deps.store.rotatePermissionAgent({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: key.agentAddress,
      });
    }
    await this.deps.store.save({
      id: randomUUID(),
      userId: principal.userId,
      venueId: account.venueId,
      owner: account.owner,
      symbol: input.symbol,
      triggerLevel,
      amountEach,
      cap,
      at,
    });
    if (input.capsAddUp) await this.deps.store.coverCaps({ userId: principal.userId, venueId: account.venueId, owner: account.owner });
    return this.view(principal, { venue, account, asset }, input.symbol);
  }

  async submitPermission(
    principal: Principal,
    input: { owner: string; symbol: string; actionKey: string; signature: VenueSignature },
  ): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(input.owner, input.symbol);
    const permission = await this.deps.store.permission(principal.userId, account.venueId, account.owner);
    const rt = input.actionKey.startsWith(this.before.kind) ? this.before : this.rt;
    const outcome = await rt.submitPermission({
      principal,
      userId: principal.userId,
      venueId: account.venueId,
      owner: account.owner,
      actionKey: input.actionKey,
      signature: input.signature,
      legacyMatches: permission !== null && input.actionKey === autoTopUpAgentKey(account.owner, permission.agentAddress),
      notFoundError: () =>
        new AutoTopUpError(
          `${JSON.stringify(input.actionKey)} is not this account's auto top-up permission`,
          'trade.auto_top_up_not_asked',
        ),
      frozenError: () => new AutoTopUpError('Your account is frozen, so no agent permission is sent', 'trade.auto_top_up_not_asked'),
      refusedError: (kind, detail) =>
        new AutoTopUpError(
          `The venue refused the ${kind === 'revoke' ? 'agent revoke' : 'agent permission'}: ${detail}`,
          'trade.auto_top_up_not_asked',
        ),
    });
    if (
      outcome.step === 'approved' &&
      outcome.status.active &&
      permission &&
      permission.agentAddress !== outcome.status.active.agentAddress
    ) {
      await this.deps.store.rotatePermissionAgent({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: outcome.status.active.agentAddress,
      });
    }
    return this.view(principal, { venue, account, asset }, input.symbol);
  }

  async off(principal: Principal, owner: string, symbol: string): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(owner, symbol);
    const setting = await this.deps.store.setting({ userId: principal.userId, venueId: account.venueId, owner: account.owner, symbol });
    if (setting?.enabled) await this.deps.store.turnOff(setting.id, this.deps.now());
    // The shared one stays: the stops need it, and it was allowed for them as well.
    if (this.deps.keySeed.trim() !== '') {
      await this.before.stopKeyIfLastUse({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        list: () => this.deps.store.listForUser(principal.userId),
        isKept: (s) => s.enabled,
      });
    }
    return this.view(principal, { venue, account, asset }, symbol);
  }

  async applySelfFreeze(userId: string): Promise<void> {
    const settings = await this.deps.store.listForUser(userId);
    const permissions = await this.deps.store.permissionsForUser(userId);
    await this.stop(userId, settings, 'account_frozen');
    if (this.deps.keySeed.trim() === '') return;
    for (const { keys, kind } of [this.rt, this.before]) {
      await keys.freezeUser({
        door: this.deps.door,
        principal: freezePrincipal(userId, 'none'),
        userId,
        kind,
        extraOwners: [
          ...settings.map((s) => ({ venueId: s.venueId, owner: s.owner })),
          ...permissions.map((p) => ({ venueId: p.venueId, owner: p.owner })),
        ],
      });
    }
  }

  async tick(): Promise<{ readonly sent: number }> {
    let sent = 0;
    for (const s of await this.deps.store.enabled()) {
      if (this.driving.has(s.id)) continue;
      this.driving.add(s.id);
      try {
        sent += await this.pass(s);
      } catch (err) {
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.auto_top_up.pass_failed', setting: s.id, message: err instanceof Error ? err.message : String(err) })}\n`,
        );
      } finally {
        this.driving.delete(s.id);
      }
    }
    return { sent };
  }

  private async isFrozen(userId: string): Promise<boolean> {
    if (!this.deps.freeze) throw new Error('the account freeze cannot be read here, so our engine sends no top-up');
    return this.deps.freeze.frozen(userId);
  }

  private async pass(s: AutoTopUpSetting): Promise<number> {
    const pending = (await this.deps.store.adds(s.id)).filter((a) => a.state === 'sending');
    const unresolved: AutoTopUpAdd[] = [];
    for (const a of pending) {
      if (!(await this.reconcilePending(a))) unresolved.push(a);
    }
    const permission = await this.deps.store.permission(s.userId, s.venueId, s.owner);
    if (unresolved.length === 0 && (!permission || pending.length > 0)) return 0;
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== s.venueId) return 0;
    const account: UserVenueAccount = { venueId: s.venueId, owner: s.owner, subAccount: null };
    const position = (await venue.positions(account)).value.find((p) => isOpenIsolated(p, s.symbol));
    const at = this.deps.now();
    if (!position) {
      const since = Math.max(this.gone.get(s.id) ?? at.getTime(), s.updatedAt.getTime());
      this.gone.set(s.id, since);
      if (at.getTime() - since >= TRADE_ENDED_MS) {
        await this.stop(s.userId, [s], 'trade_ended');
        this.gone.delete(s.id);
      }
      return 0;
    }
    if (unresolved.length > 0) {
      const trade = await this.tradeEnded(venue, { account, setting: s, position, fresh: true });
      if (trade === 'ended') {
        await this.stop(s.userId, [s], 'trade_ended');
        this.gone.delete(s.id);
        return 0;
      }
      if (trade === 'unknown') return 0;
      this.gone.delete(s.id);
      for (const a of unresolved) await inOrderLane(() => this.send(a));
      return 0;
    }
    if (!permission) return 0;
    const margin = add(position.margin, position.unrealisedPnl);
    if (compare(margin, s.triggerLevel) > 0) {
      const trade = await this.tradeEnded(venue, { account, setting: s, position, fresh: false });
      if (trade === 'ended') {
        await this.stop(s.userId, [s], 'trade_ended');
        this.gone.delete(s.id);
        return 0;
      }
      this.gone.delete(s.id);
      if (!s.armed && trade === 'same') await this.deps.store.setArmed(s.id, true, at);
      return 0;
    }
    if (!s.armed) return 0;
    const trade = await this.tradeEnded(venue, { account, setting: s, position, fresh: true });
    if (trade === 'ended') {
      await this.stop(s.userId, [s], 'trade_ended');
      this.gone.delete(s.id);
      return 0;
    }
    if (trade === 'unknown') return 0;
    this.gone.delete(s.id);
    const { status: keyStatus } = await this.agentOf(s.userId, { venue, account });
    if (!keyStatus.approved || !keyStatus.active) return 0;
    if (permission.agentAddress !== keyStatus.active.agentAddress) {
      await this.deps.store.rotatePermissionAgent({
        userId: s.userId,
        venueId: s.venueId,
        owner: s.owner,
        agentAddress: keyStatus.active.agentAddress,
      });
    }
    if (await this.isFrozen(s.userId)) return 0;
    const claimed = await this.deps.store.claim({
      settingId: s.id,
      marginAt: margin,
      changeKeyOf: (sequence) => autoTopUpChangeKey(s.owner, s.symbol, sequence),
      at,
    });
    if (claimed.kind !== 'claimed') return 0;
    await inOrderLane(() => this.send(claimed.add));
    return 1;
  }

  private async submitAndSettle(spec: {
    row: AutoTopUpAdd;
    actor: Principal;
    actionKey: string;
    signature: VenueSignature;
    nonce: string;
  }): Promise<void> {
    const settle = async (state: 'added' | 'refused', refusal: string | null): Promise<void> => {
      await this.deps.store.settle({ settingId: spec.row.settingId, sequence: spec.row.sequence, state, refusal, at: this.deps.now() });
    };
    let outcome: VenueSubmitOutcome;
    try {
      outcome = (await this.deps.door.submit(spec.actor, spec.actionKey, spec.signature)).outcome;
    } catch (err) {
      if (err instanceof VenueRefusalError && !venueNotAsked(err)) return settle('refused', err.refusal.detail);
      throw err;
    }
    if (!outcome.definite) {
      if (await this.appliedAtVenue(spec.row, spec.nonce)) await settle('added', null);
      return;
    }
    await settle(outcome.accepted ? 'added' : 'refused', outcome.accepted ? null : outcome.refusal.detail);
  }

  private signerOf(rt: VenueBotRuntime, { userId, venueId, owner }: AutoTopUpAdd, venue: UserVenue) {
    return rt.keys.signingKeyFor({ userId, venueId, owner, kind: rt.kind }, { venue });
  }

  private async send(row: AutoTopUpAdd): Promise<void> {
    this.rt.requireSeed();
    const settle = async (state: 'added' | 'refused', refusal: string | null): Promise<void> => {
      await this.deps.store.settle({ settingId: row.settingId, sequence: row.sequence, state, refusal, at: this.deps.now() });
    };
    const actor = engineActor(row.userId, 'none');
    const stored = await this.deps.door.stored(actor, row.changeKey);
    if (stored && stored.signature !== null) {
      if (stored.lastOutcome?.definite) {
        return settle(
          stored.lastOutcome.accepted ? 'added' : 'refused',
          stored.lastOutcome.accepted ? null : stored.lastOutcome.refusal.detail,
        );
      }
      if (await this.appliedAtVenue(row, stored.prepared.nonce)) return settle('added', null);
      if (stored.lastOutcome?.reason === 'already_submitted') return;
      if (await this.isFrozen(row.userId)) return;
      const venue = await this.deps.door.venue();
      const { signedBy } = stored.signature;
      const signers = await Promise.all([this.rt, this.before].map((rt) => this.signerOf(rt, row, venue)));
      if (!signers.some((one) => one && sameOwner(signedBy, one.key.agentAddress))) return;
      return this.submitAndSettle({ row, actor, actionKey: stored.businessKey, signature: stored.signature, nonce: stored.prepared.nonce });
    }
    if (await this.isFrozen(row.userId)) return settle('refused', 'account_frozen');
    const venue = await this.deps.door.venue();
    const { rt } = await this.agentOf(row.userId, { venue, account: { venueId: row.venueId, owner: row.owner, subAccount: null } });
    const signing = await this.signerOf(rt, row, venue);
    if (!signing) return settle('refused', 'agent_key_stopped');
    const address = signing.key.agentAddress;
    let answer: Awaited<ReturnType<UserVenueDoor['prepare']>>;
    try {
      answer = await this.deps.door.prepare(actor, {
        owner: row.owner,
        signer: { role: 'agent', address },
        intent: { kind: 'update_isolated_margin', symbol: row.symbol, direction: 'add', amount: row.amount, changeKey: row.changeKey },
      });
    } catch (err) {
      if (err instanceof VenueRefusalError && !venueNotAsked(err)) return settle('refused', err.refusal.detail);
      throw err;
    }
    const p = answer.prepared;
    if (
      p.intent.kind !== 'update_isolated_margin' ||
      p.intent.direction !== 'add' ||
      compare(p.intent.amount, row.amount) !== 0 ||
      !sameOwner(p.account.owner, row.owner) ||
      p.signer.role !== 'agent'
    ) {
      throw new Error(`top-up ${row.changeKey} came back prepared for something else; nothing is signed`);
    }
    if (answer.signed && answer.lastOutcome?.definite) {
      return settle(
        answer.lastOutcome.accepted ? 'added' : 'refused',
        answer.lastOutcome.accepted ? null : answer.lastOutcome.refusal.detail,
      );
    }
    if (!isTypedData(p.typedData)) throw new Error(`top-up ${row.changeKey} came back with no typed data to sign`);
    const signature = await signing.signer.signTypedData(p.typedData);
    return this.submitAndSettle({
      row,
      actor,
      actionKey: answer.actionKey,
      signature: { digest: p.digest, signature, signedBy: address },
      nonce: p.nonce,
    });
  }

  /** Reconciles an already-signed pending row from stored definite outcomes or venue lookup without signing or sending anything. */
  private async reconcilePending(row: AutoTopUpAdd): Promise<boolean> {
    const actor = engineActor(row.userId, 'none');
    const stored = await this.deps.door.stored(actor, row.changeKey);
    if (!stored || stored.signature === null) return false;
    if (stored.lastOutcome?.definite) {
      await this.deps.store.settle({
        settingId: row.settingId,
        sequence: row.sequence,
        state: stored.lastOutcome.accepted ? 'added' : 'refused',
        refusal: stored.lastOutcome.accepted ? null : stored.lastOutcome.refusal.detail,
        at: this.deps.now(),
      });
      return true;
    }
    if (await this.appliedAtVenue(row, stored.prepared.nonce)) {
      await this.deps.store.settle({
        settingId: row.settingId,
        sequence: row.sequence,
        state: 'added',
        refusal: null,
        at: this.deps.now(),
      });
      return true;
    }
    return false;
  }

  /**
   * Checks per-fill `positionBefore` (and implied `positionAfter`) since the setting was last saved so close-and-reopen or flip
   * within a tick or across a restart turns off auto top-up without depending on fill order or a matching second position snapshot.
   */
  private async tradeEnded(
    venue: UserVenue,
    {
      account,
      setting,
      position,
      fresh,
    }: {
      readonly account: UserVenueAccount;
      readonly setting: AutoTopUpSetting;
      readonly position: UserVenuePosition;
      readonly fresh: boolean;
    },
  ): Promise<'ended' | 'same' | 'unknown'> {
    const fills = await venue.fills(account, setting.updatedAt, false, fresh ? { fresh: true } : undefined).then(
      (read) => read.value,
      () => null,
    );
    if (fills === null) return 'unknown';
    const sameSide = (size: Amount) => (position.side === 'long' ? compare(size, ZERO) > 0 : compare(size, ZERO) < 0);
    for (const f of fills) {
      if (f.symbol !== setting.symbol || f.filledAt.getTime() <= setting.updatedAt.getTime()) continue;
      if (f.positionBefore === undefined) return 'unknown';
      const after = f.side === 'buy' ? add(f.positionBefore, f.amount) : sub(f.positionBefore, f.amount);
      if (!sameSide(f.positionBefore) || !sameSide(after)) return 'ended';
    }
    return 'same';
  }

  private async appliedAtVenue(row: AutoTopUpAdd, nonce: string): Promise<boolean> {
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== row.venueId || !venue.marginChange) return false;
    let change: Awaited<ReturnType<NonNullable<UserVenue['marginChange']>>>['value'];
    try {
      change = (await venue.marginChange({ venueId: row.venueId, owner: row.owner, subAccount: null }, nonce)).value;
    } catch (err) {
      if (err instanceof VenueRefusalError) return false;
      throw err;
    }
    if (change === null) return false;
    if (change.symbol !== row.symbol || change.direction !== 'add' || compare(change.amount, row.amount) !== 0) {
      throw new Error(`the venue's margin change under nonce ${nonce} is not top-up ${row.changeKey}; nothing is settled`);
    }
    return true;
  }

  private async view(
    principal: Principal,
    at: { venue: UserVenue; account: UserVenueAccount; asset: string; mode?: NextMode },
    symbol: string,
  ): Promise<AutoTopUpView> {
    const { venue, account, asset, mode = 'strict' } = at;
    const [positions, storedPermission, setting, allSettings] = await Promise.all([
      venue.positions(account),
      this.deps.store.permission(principal.userId, account.venueId, account.owner),
      this.deps.store.setting({ userId: principal.userId, venueId: account.venueId, owner: account.owner, symbol }),
      this.deps.store.listForUser(principal.userId),
    ]);
    const hasEnabled = allSettings.some((s) => s.venueId === account.venueId && sameOwner(s.owner, account.owner) && s.enabled);
    const agent = this.deps.keySeed.trim() !== '' ? await this.agentOf(principal.userId, { venue, account }) : null;
    // One of its own that nothing needs any more can still be taken back at the exchange.
    const ended = !hasEnabled && agent?.left?.pendingRevoke ? agent.left : null;
    const rt = agent && !ended ? agent.rt : this.before;
    const keyStatus = ended ?? agent?.status ?? null;
    let permission = storedPermission;
    if (permission && keyStatus?.active && permission.agentAddress !== keyStatus.active.agentAddress) {
      await this.deps.store.rotatePermissionAgent({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: keyStatus.active.agentAddress,
      });
      permission = { ...permission, agentAddress: keyStatus.active.agentAddress };
    }
    const position = positions.value.find((p) => isOpenIsolated(p, symbol)) ?? null;
    const adds = setting ? await this.deps.store.adds(setting.id) : [];
    return {
      venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
      owner: account.owner,
      symbol,
      asset,
      position: position
        ? {
            margin: formatAmount(position.margin),
            unrealisedPnl: formatAmount(position.unrealisedPnl),
            marginWithResult: formatAmount(add(position.margin, position.unrealisedPnl)),
            asOf: positions.asOf.toISOString(),
          }
        : null,
      permission: permission && keyStatus ? await this.permissionView(permission, keyStatus, rt.kind) : null,
      setting: setting ? this.settingView(setting, adds) : null,
      topUps: adds.map((a) => ({
        sequence: a.sequence,
        changeKey: a.changeKey,
        amount: formatAmount(a.amount),
        marginAt: formatAmount(a.marginAt),
        state: a.state,
        refusal: a.refusal,
        at: a.createdAt.toISOString(),
      })),
      next:
        permission && keyStatus
          ? await rt.prepareNext({
              principal,
              mode,
              venue,
              account,
              keyStatus,
              wantsApprove: hasEnabled && (!keyStatus.approved || keyStatus.needsRenewal),
              wantsRevoke: ended !== null,
              typedDataSchema: NEXT_TYPED_DATA,
            })
          : null,
    };
  }

  private async permissionView(permission: AutoTopUpPermission, keyStatus: ServerAgentVenueStatus, agentName: string) {
    const used = await this.deps.store.used(permission);
    return {
      agentAddress: keyStatus.active?.agentAddress ?? permission.agentAddress,
      agentName,
      approved: keyStatus.approved && keyStatus.active !== null,
      cap: formatAmount(permission.cap),
      used: formatAmount(used),
      room: formatAmount(floorZero(sub(permission.cap, used))),
      validUntil: keyStatus.validUntil?.toISOString() ?? null,
      renewBefore: keyStatus.renewBefore?.toISOString() ?? null,
      needsRenewal: keyStatus.needsRenewal,
      revokePending: keyStatus.active === null && keyStatus.pendingRevoke !== null,
    };
  }

  private settingView(setting: AutoTopUpSetting, adds: readonly AutoTopUpAdd[]) {
    const added = sumOf(adds.filter((a) => a.run === setting.run && (a.state === 'sending' || a.state === 'added')).map((a) => a.amount));
    return {
      on: setting.enabled,
      triggerLevel: formatAmount(setting.triggerLevel),
      amountEach: formatAmount(setting.amountEach),
      cap: formatAmount(setting.cap),
      added: formatAmount(added),
      room: formatAmount(floorZero(sub(setting.cap, added))),
      armed: setting.armed,
      stopped: adds.some((a) => a.state === 'sending') ? ('unsettled' as const) : setting.stopped,
    };
  }
}
