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
import { isTypedData, sameOwner, sumOf, VenueBotRuntime } from './venue-bot-runtime.js';
import { inOrderLane } from './venue-lane.js';

const AUTO_TOP_UP_AGENT_NAME = 'auto-top-up';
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

export class VenueAutoTopUp {
  private readonly driving = new Set<string>();
  private readonly rt: VenueBotRuntime;

  constructor(private readonly deps: AutoTopUpDeps) {
    this.rt = new VenueBotRuntime({
      kind: 'auto-top-up',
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
    });
  }

  agentKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    return this.rt.deriveKey(userId, owner, generation);
  }

  private async read(owner: string, symbol: string) {
    const { venue, account } = await this.rt.venueOf(owner);
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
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
    const key = await this.rt.keys.ensureActive(
      { userId: principal.userId, venueId: account.venueId, owner: account.owner, kind: 'auto-top-up' },
      venue.venue.agentValidityMaxMs,
    );
    const at = this.deps.now();
    let permission = await this.deps.store.permission(principal.userId, account.venueId, account.owner);
    const askedCap = typeof input.permissionCap === 'string' && input.permissionCap.trim() !== '' ? input.permissionCap : null;
    if (!permission) {
      permission = await this.deps.store.createPermissionOnce({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: key.agentAddress,
        asset,
        cap: amountField(askedCap, 'Agent permission cap'),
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
    return this.view(principal, { venue, account, asset }, input.symbol);
  }

  async submitPermission(
    principal: Principal,
    input: { owner: string; symbol: string; actionKey: string; signature: VenueSignature },
  ): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(input.owner, input.symbol);
    const permission = await this.deps.store.permission(principal.userId, account.venueId, account.owner);
    const outcome = await this.rt.submitPermission({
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
    if (this.deps.keySeed.trim() !== '') {
      await this.rt.stopKeyIfLastUse({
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
    const at = this.deps.now();
    const settings = await this.deps.store.listForUser(userId);
    const permissions = await this.deps.store.permissionsForUser(userId);
    const actor = engineActor(userId, 'none');
    for (const s of settings) {
      if (s.enabled) await this.deps.store.turnOff(s.id, at);
      for (const a of (await this.deps.store.adds(s.id)).filter((x) => x.state === 'sending')) {
        const stored = await this.deps.door.stored(actor, a.changeKey);
        if (!stored || stored.signature === null) {
          await this.deps.store.settle({ settingId: a.settingId, sequence: a.sequence, state: 'refused', refusal: 'account_frozen', at });
        }
      }
    }
    if (this.deps.keySeed.trim() !== '') {
      await this.rt.keys.freezeUser({
        door: this.deps.door,
        principal: freezePrincipal(userId, 'none'),
        userId,
        kind: 'auto-top-up',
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
    for (const a of pending) await inOrderLane(() => this.send(a));
    if (pending.length > 0) return 0;
    const permission = await this.deps.store.permission(s.userId, s.venueId, s.owner);
    if (!permission) return 0;
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== s.venueId) return 0;
    const account: UserVenueAccount = { venueId: s.venueId, owner: s.owner, subAccount: null };
    const position = (await venue.positions(account)).value.find((p) => isOpenIsolated(p, s.symbol));
    if (!position) return 0;
    const margin = add(position.margin, position.unrealisedPnl);
    const at = this.deps.now();
    if (compare(margin, s.triggerLevel) > 0) {
      if (!s.armed) await this.deps.store.setArmed(s.id, true, at);
      return 0;
    }
    if (!s.armed) return 0;
    const keyStatus = await this.rt.keys.statusOnVenue({ userId: s.userId, kind: 'auto-top-up', venue, account });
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
      if (await this.isFrozen(row.userId)) return;
      const venue = await this.deps.door.venue();
      const signing = await this.rt.keys.signingKeyFor(
        { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'auto-top-up' },
        { venue },
      );
      if (!signing || !sameOwner(stored.signature.signedBy, signing.key.agentAddress)) return;
      return this.submitAndSettle({ row, actor, actionKey: stored.businessKey, signature: stored.signature, nonce: stored.prepared.nonce });
    }
    if (await this.isFrozen(row.userId)) return settle('refused', 'account_frozen');
    const venue = await this.deps.door.venue();
    const signing = await this.rt.keys.signingKeyFor(
      { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'auto-top-up' },
      { venue },
    );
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
    const keyStatus =
      this.deps.keySeed.trim() !== ''
        ? await this.rt.keys.statusOnVenue({ userId: principal.userId, kind: 'auto-top-up', venue, account })
        : null;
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
    const hasEnabled = allSettings.some((s) => s.venueId === account.venueId && sameOwner(s.owner, account.owner) && s.enabled);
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
      permission: permission && keyStatus ? await this.permissionView(permission, keyStatus) : null,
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
          ? await this.rt.prepareNext({
              principal,
              mode,
              venue,
              account,
              keyStatus,
              wantsApprove: hasEnabled && (!keyStatus.approved || keyStatus.needsRenewal),
              wantsRevoke: !hasEnabled,
              typedDataSchema: NEXT_TYPED_DATA,
            })
          : null,
    };
  }

  private async permissionView(permission: AutoTopUpPermission, keyStatus: ServerAgentVenueStatus) {
    const used = await this.deps.store.used(permission);
    return {
      agentAddress: keyStatus.active?.agentAddress ?? permission.agentAddress,
      agentName: AUTO_TOP_UP_AGENT_NAME,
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
