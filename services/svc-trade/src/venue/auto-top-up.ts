import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { TypedDataDefinition } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, formatAmount, isNegative, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import { autoTopUpViewSchema } from '@intafaced/contracts/trade-auto-top-up-procedures';
import {
  encodeVenueWire,
  isTestVenue,
  VenueRefusalError,
  type UserVenue,
  type UserVenueAccount,
  type UserVenuePosition,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import type { AutoTopUpAdd, AutoTopUpPermission, AutoTopUpSetting, AutoTopUpStore } from './auto-top-up-store.js';
import { engineActor } from './protections.js';
import { freezePrincipal } from './self-freeze.js';
import {
  InMemoryServerAgentKeyStore,
  ServerAgentKeys,
  serverAgentApprovalKey,
  type NextMode,
  type ServerAgentKeyStore,
  type ServerAgentVenueStatus,
} from './server-agent-keys.js';
import { isInteractive, type UserVenueDoor } from './user-venue-door.js';

/**
 * AUTO TOP-UP OF AN ISOLATED POSITION'S MARGIN ON THE PERSON'S OWN VENUE ACCOUNT (J-derivatives-06 #4; D-margin-04).
 *
 * Money (J-derivatives-06 "Money"): INTAFACED holds and moves nothing, and the ledger posts nothing. The venue holds the
 * position and its margin. The person's wallet approves, on the venue, an agent key INTAFACED derives for their auto
 * top-up (the agent permission: it may sign margin changes and orders, never a withdrawal), and sets the permission's own
 * cap, the most all its top-ups may add together. For each isolated position they set the margin level that starts a
 * top-up, the amount each adds and a cap. Our engine reads the position's margin with its unrealised result, as the venue
 * reports them: each time it falls to the level from above (a crossing), it adds the set amount once, one
 * `update_isolated_margin` the agent key signs, under `margin:<owner>:<symbol>:auto:<sequence>`. A crossing whose amount
 * would pass the position's cap, or the permission's own cap, sends nothing and says which cap stopped it.
 *
 * Crash points (whose funds are stranded? none, ever): the top-up row is written `sending`, under its sequence and key,
 * in the same transaction that consumes the crossing, before anything is prepared or signed. A worker that stops at any
 * later point leaves that row `sending`, and the next pass sends the same key again: the door returns the same prepared
 * bytes, a definite answer already stored is never sent again, and the venue applies one signed change once. An answer
 * that is lost (a timeout, or a re-send the venue answers only "duplicate nonce") is settled from the venue's own record
 * of the change by its signed nonce (`marginChange`), before any key is checked, so a renewed agent key or a venue that
 * never answers again cannot leave it `sending` while the venue applied it. The margin
 * only ever moves between the person's own free balance and their own position on their own venue account.
 */

const AUTO_TOP_UP_AGENT_NAME = 'auto-top-up';
/** The auto top-up agent permission's business key on one venue account. */
const autoTopUpAgentKey = (owner: string, agentAddress: string) => serverAgentApprovalKey('auto-top-up', owner, agentAddress);
/** The business key of one top-up: the account, the market and the top-up's sequence, never a random id. */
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
type AutoTopUpNext = NonNullable<AutoTopUpView['next']>;
const NEXT_TYPED_DATA = autoTopUpViewSchema.shape.next.unwrap().shape.typedData;

export interface AutoTopUpDeps {
  readonly door: UserVenueDoor;
  readonly store: AutoTopUpStore;
  readonly keys?: ServerAgentKeyStore;
  /** `TRADE_AGENT_KEY_SEED`: the owner's secret the auto top-up key derives from. Blank refuses every auto top-up. */
  readonly keySeed: string;
  /** The person's own account freeze (J-wallet-13), read before each top-up is sent. Null, or a read that fails, sends nothing. */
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

function isTypedData(value: unknown): value is TypedDataDefinition {
  if (typeof value !== 'object' || value === null) return false;
  return 'domain' in value && 'types' in value && 'primaryType' in value && 'message' in value;
}

const log = (msg: string, fields: Record<string, unknown>) =>
  process.stderr.write(`${JSON.stringify({ level: 'warn', msg, ...fields })}\n`);

export class VenueAutoTopUp {
  /** Settings this process is driving now, so two passes never act on one position at once in this process. */
  private readonly driving = new Set<string>();
  private readonly keys: ServerAgentKeys;

  constructor(private readonly deps: AutoTopUpDeps) {
    this.keys = new ServerAgentKeys({
      store: deps.keys ?? new InMemoryServerAgentKeyStore(),
      keySeed: deps.keySeed,
      now: deps.now,
    });
  }

  private requireSeed(): void {
    if (this.deps.keySeed.trim() === '') {
      throw new AutoTopUpError(
        'No key seed is set for the auto top-up agent key (owner value blank), so auto top-up does not run',
        'trade.auto_top_up_agent_key_unset',
      );
    }
  }

  /** The venue agent key INTAFACED holds for one person's auto top-up on one venue account and generation. Derived, never stored. */
  agentKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    this.requireSeed();
    return this.keys.derive({ kind: 'auto-top-up', userId, owner, generation });
  }

  private async read(owner: string, symbol: string) {
    const account = await this.deps.door.account(owner);
    const venue = await this.deps.door.venue();
    const markets = (await venue.markets(account)).value;
    const market = markets.find((m) => m.symbol === symbol);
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

  /**
   * Turn auto top-up on for the position, or change its terms. The first time on the venue account the permission's own
   * cap is set too, and the view carries the permission for the wallet to sign. Nothing is sent to the venue here.
   */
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
    const position = (await venue.positions(account)).value.find((p) => isOpenIsolated(p, input.symbol));
    if (!position) {
      throw new AutoTopUpError(
        `You have no isolated position on ${input.symbol} on ${venue.venue.displayName}, so there is no margin to top up`,
        'trade.auto_top_up_no_position',
      );
    }
    this.requireSeed();
    const key = await this.keys.ensureActive(
      { userId: principal.userId, venueId: account.venueId, owner: account.owner, kind: 'auto-top-up' },
      venue.venue.agentValidityMaxMs,
    );
    const at = this.deps.now();
    let permission = await this.deps.store.permission(principal.userId, account.venueId, account.owner);
    const askedCap = typeof input.permissionCap === 'string' && input.permissionCap.trim() !== '' ? input.permissionCap : null;
    if (!permission) {
      const permissionCap = amountField(askedCap, 'Agent permission cap');
      permission = await this.deps.store.createPermissionOnce({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: key.agentAddress,
        asset,
        cap: permissionCap,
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
      permission = { ...permission, agentAddress: key.agentAddress };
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

  /** The wallet's signature of an auto top-up agent action (approve, renewal or revoke), sent once under its key. */
  async submitPermission(
    principal: Principal,
    input: { owner: string; symbol: string; actionKey: string; signature: { digest: string; signature: string; signedBy: string } },
  ): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(input.owner, input.symbol);
    const permission = await this.deps.store.permission(principal.userId, account.venueId, account.owner);
    const classified = await this.keys.classifyActionKey(
      { userId: principal.userId, venueId: account.venueId, owner: account.owner, kind: 'auto-top-up' },
      input.actionKey,
    );
    const legacy = permission !== null && input.actionKey === autoTopUpAgentKey(account.owner, permission.agentAddress);
    if (classified === null && !legacy) {
      throw new AutoTopUpError(
        `${JSON.stringify(input.actionKey)} is not this account's auto top-up permission`,
        'trade.auto_top_up_not_asked',
      );
    }
    const step = classified?.step ?? 'approve_agent';
    if (step === 'revoke_agent') {
      const answer = await this.deps.door.submit(principal, input.actionKey, input.signature);
      if (answer.outcome.definite && !answer.outcome.accepted) {
        throw new AutoTopUpError(`The venue refused the agent revoke: ${answer.outcome.refusal.detail}`, 'trade.auto_top_up_not_asked');
      }
      return this.view(principal, { venue, account, asset }, input.symbol);
    }
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId))) {
      throw new AutoTopUpError('Your account is frozen, so no agent permission is sent', 'trade.auto_top_up_not_asked');
    }
    const answer = await this.deps.door.submit(principal, input.actionKey, input.signature);
    if (answer.outcome.definite && !answer.outcome.accepted) {
      throw new AutoTopUpError(`The venue refused the agent permission: ${answer.outcome.refusal.detail}`, 'trade.auto_top_up_not_asked');
    }
    const status = await this.keys.statusOnVenue({ userId: principal.userId, kind: 'auto-top-up', venue, account });
    if (status.active && permission && permission.agentAddress !== status.active.agentAddress) {
      await this.deps.store.rotatePermissionAgent({
        userId: principal.userId,
        venueId: account.venueId,
        owner: account.owner,
        agentAddress: status.active.agentAddress,
      });
    }
    return this.view(principal, { venue, account, asset }, input.symbol);
  }

  async off(principal: Principal, owner: string, symbol: string): Promise<AutoTopUpView> {
    const { account, venue, asset } = await this.read(owner, symbol);
    const setting = await this.deps.store.setting({ userId: principal.userId, venueId: account.venueId, owner: account.owner, symbol });
    if (setting?.enabled) await this.deps.store.turnOff(setting.id, this.deps.now());
    const stillEnabled = (await this.deps.store.listForUser(principal.userId)).some(
      (s) => s.venueId === account.venueId && s.owner.toLowerCase() === account.owner.toLowerCase() && s.enabled,
    );
    if (!stillEnabled && this.deps.keySeed.trim() !== '') {
      await this.keys.stopKey(
        { userId: principal.userId, venueId: account.venueId, owner: account.owner, kind: 'auto-top-up' },
        'last_use_ended',
      );
    }
    return this.view(principal, { venue, account, asset }, symbol);
  }

  /**
   * Account freeze (self, support or staff): turns off every auto top-up setting of the user, settles any unsigned
   * `sending` top-up as refused so nothing resumes on lift, stops our server-side signing of the auto top-up key at once,
   * and prepares `revoke_agent` for the wallet.
   */
  async applySelfFreeze(userId: string): Promise<void> {
    const at = this.deps.now();
    const settings = await this.deps.store.listForUser(userId);
    const permissions = await this.deps.store.permissionsForUser(userId);
    const extraOwners = [
      ...settings.map((s) => ({ venueId: s.venueId, owner: s.owner })),
      ...permissions.map((p) => ({ venueId: p.venueId, owner: p.owner })),
    ];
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
      await this.keys.freezeUser({
        door: this.deps.door,
        principal: freezePrincipal(userId, 'none'),
        userId,
        kind: 'auto-top-up',
        extraOwners,
      });
    }
  }

  // ── the engine ─────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * One pass: every setting that is on, once. A top-up left `sending` by a worker that stopped is sent again under its
   * own key first. Then the position's margin with its result is read from the venue: above the level arms the setting;
   * at or below it, an armed setting's crossing is claimed against both caps and its one top-up sent.
   */
  async tick(): Promise<{ readonly sent: number }> {
    let sent = 0;
    for (const s of await this.deps.store.enabled()) {
      if (this.driving.has(s.id)) continue;
      this.driving.add(s.id);
      try {
        sent += await this.pass(s);
      } catch (err) {
        log('trade.auto_top_up.pass_failed', { setting: s.id, message: err instanceof Error ? err.message : String(err) });
      } finally {
        this.driving.delete(s.id);
      }
    }
    return { sent };
  }

  private async pass(s: AutoTopUpSetting): Promise<number> {
    const pending = (await this.deps.store.adds(s.id)).filter((a) => a.state === 'sending');
    for (const a of pending) await this.send(a);
    // A replayed top-up moved the margin: the next pass reads it again before judging a new crossing.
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
    // The agent key signs nothing the venue does not list approved, nothing whose server key was stopped, and nothing for
    // a frozen account: the crossing stays unclaimed.
    const keyStatus = await this.keys.statusOnVenue({ userId: s.userId, kind: 'auto-top-up', venue, account });
    if (!keyStatus.approved || !keyStatus.active) return 0;
    if (permission.agentAddress !== keyStatus.active.agentAddress) {
      await this.deps.store.rotatePermissionAgent({
        userId: s.userId,
        venueId: s.venueId,
        owner: s.owner,
        agentAddress: keyStatus.active.agentAddress,
      });
    }
    if (!this.deps.freeze) throw new Error('the account freeze cannot be read here, so our engine sends no top-up');
    if (await this.deps.freeze.frozen(s.userId)) return 0;
    const claimed = await this.deps.store.claim({
      settingId: s.id,
      marginAt: margin,
      changeKeyOf: (sequence) => autoTopUpChangeKey(s.owner, s.symbol, sequence),
      at,
    });
    if (claimed.kind !== 'claimed') return 0;
    await this.send(claimed.add);
    return 1;
  }

  /** One top-up: prepared (or the stored one read back), signed by the auto top-up key, and sent once. */
  private async send(row: AutoTopUpAdd): Promise<void> {
    this.requireSeed();
    const settle = async (state: 'added' | 'refused', refusal: string | null) => {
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
      if (!this.deps.freeze) throw new Error('the account freeze cannot be read here, so our engine sends no top-up');
      if (await this.deps.freeze.frozen(row.userId)) return;
      const venue = await this.deps.door.venue();
      const signing = await this.keys.signingKeyFor(
        { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'auto-top-up' },
        { venue },
      );
      if (!signing || stored.signature.signedBy.toLowerCase() !== signing.key.agentAddress.toLowerCase()) return;
      let outcome: VenueSubmitOutcome;
      try {
        outcome = (await this.deps.door.submit(actor, stored.businessKey, stored.signature)).outcome;
      } catch (err) {
        if (err instanceof VenueRefusalError) return settle('refused', err.refusal.detail);
        throw err;
      }
      if (!outcome.definite) {
        if (await this.appliedAtVenue(row, stored.prepared.nonce)) return settle('added', null);
        return;
      }
      return settle(outcome.accepted ? 'added' : 'refused', outcome.accepted ? null : outcome.refusal.detail);
    }
    if (!this.deps.freeze) throw new Error('the account freeze cannot be read here, so our engine sends no top-up');
    if (await this.deps.freeze.frozen(row.userId)) {
      await settle('refused', 'account_frozen');
      return;
    }
    const venue = await this.deps.door.venue();
    const signing = await this.keys.signingKeyFor(
      { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'auto-top-up' },
      { venue },
    );
    if (!signing) {
      await settle('refused', 'agent_key_stopped');
      return;
    }
    const { signer, key: activeKey } = signing;
    const address = activeKey.agentAddress;
    let answer: Awaited<ReturnType<UserVenueDoor['prepare']>>;
    try {
      answer = await this.deps.door.prepare(actor, {
        owner: row.owner,
        signer: { role: 'agent', address },
        intent: { kind: 'update_isolated_margin', symbol: row.symbol, direction: 'add', amount: row.amount, changeKey: row.changeKey },
      });
    } catch (err) {
      if (err instanceof VenueRefusalError) return settle('refused', err.refusal.detail);
      throw err;
    }
    const p = answer.prepared;
    if (
      p.intent.kind !== 'update_isolated_margin' ||
      p.intent.direction !== 'add' ||
      compare(p.intent.amount, row.amount) !== 0 ||
      p.account.owner.toLowerCase() !== row.owner ||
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
    const signature = await signer.signTypedData(p.typedData);
    let outcome: VenueSubmitOutcome;
    try {
      outcome = (await this.deps.door.submit(actor, answer.actionKey, { digest: p.digest, signature, signedBy: address })).outcome;
    } catch (err) {
      if (err instanceof VenueRefusalError) return settle('refused', err.refusal.detail);
      throw err;
    }
    if (!outcome.definite) {
      if (await this.appliedAtVenue(row, p.nonce)) return settle('added', null);
      return; // left sending: read back under the same key on the next pass
    }
    return settle(outcome.accepted ? 'added' : 'refused', outcome.accepted ? null : outcome.refusal.detail);
  }

  /**
   * Whether the venue applied this top-up's signed change, read by its nonce from the venue's own record. False on a
   * confirmed miss, and false when the record cannot be read: a venue that reads none (it leaves the read out, or refuses
   * it `not_offered`) or one that is down now. Then the stored bytes are still re-sent under the same key, and until an
   * answer settles it the top-up stays `sending` and the view says so. A change on record that is not this top-up is
   * never taken as it.
   */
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

  // ── the view ────────────────────────────────────────────────────────────────────────────────────────────────────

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
        ? await this.keys.statusOnVenue({ userId: principal.userId, kind: 'auto-top-up', venue, account })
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
    const hasEnabled = allSettings.some(
      (s) => s.venueId === account.venueId && s.owner.toLowerCase() === account.owner.toLowerCase() && s.enabled,
    );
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
      next: permission && keyStatus ? await this.next(principal, { venue, account, hasEnabled, mode }, keyStatus) : null,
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
    const added = adds
      .filter((a) => a.run === setting.run && (a.state === 'sending' || a.state === 'added'))
      .reduce((s, a) => add(s, a.amount), ZERO);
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

  /** Approval (initial or renewal) when auto top-up is enabled, or revoke once all uses stopped while still listed on venue. */
  private async next(
    principal: Principal,
    at: { venue: UserVenue; account: UserVenueAccount; hasEnabled: boolean; mode: NextMode },
    keyStatus: ServerAgentVenueStatus,
  ): Promise<AutoTopUpNext | null> {
    const { venue, account, hasEnabled, mode } = at;
    if (mode === 'none' || !isInteractive(principal)) return null;
    if (hasEnabled && (!keyStatus.approved || keyStatus.needsRenewal)) {
      const approval = { door: this.deps.door, principal, kind: 'auto-top-up' as const, owner: account.owner };
      const prepared =
        mode === 'ifConnected' ? await this.keys.prepareApprovalIfConnected(approval) : await this.keys.prepareApproval(approval);
      if (!prepared) return null;
      const { answer } = prepared;
      return {
        step: 'approve_agent',
        actionKey: answer.actionKey,
        digest: answer.prepared.digest,
        typedData: NEXT_TYPED_DATA.parse(encodeVenueWire(answer.prepared.typedData)),
      };
    }
    if (!hasEnabled && keyStatus.active === null && keyStatus.pendingRevoke) {
      const rev = await this.keys.prepareRevokeIfListed({
        door: this.deps.door,
        principal,
        kind: 'auto-top-up',
        venue,
        account,
      });
      if (rev) {
        return {
          step: 'revoke_agent',
          actionKey: rev.answer.actionKey,
          digest: rev.answer.prepared.digest,
          typedData: NEXT_TYPED_DATA.parse(encodeVenueWire(rev.answer.prepared.typedData)),
        };
      }
    }
    return null;
  }
}
