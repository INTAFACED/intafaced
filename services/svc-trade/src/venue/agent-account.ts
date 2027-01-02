import { compare, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { AuthError, isApiKeyPrincipal, type Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { agentLimitsStepUpFields } from '@intafaced/contracts/agent-limits-step-up';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import {
  AgentCapError,
  agentPermissionReach,
  type AgentPermissionReach,
  assertAgentCapWithinCeiling,
  agentFundingRoom,
  assertAgentFundingWithinCap,
  hasSubAccountReads,
  isTestVenue,
  VenueRefusalError,
  type AgentCap,
  type AgentDrainBounds,
  type AsOf,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueBalance,
  type UserVenueSubAccountOpening,
  type UserVenueSubAccountReads,
  type VenueIntent,
  type VenueRefusal,
  type VenueSignature,
  subAccountTransferAssetOf,
} from '@intafaced/venue-contracts';
import { agentAddressFor } from './agent-key.js';
import { agentValidUntil } from './server-agent-keys.js';
import { netFunding, NO_LIMITS, type AgentAccountRecord, type AgentAccountStore, type AgentMoveRecord } from './agent-account-store.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { assertNotSelfFrozen } from './self-freeze.js';

/** External: Hyperliquid takes an agent name of at most 16 characters, and a sub-account name of at most 16. */
const ASSISTANT_AGENT_NAME = 'assistant';
const subAccountNameFor = (accountId: string) => `${ASSISTANT_AGENT_NAME}-${accountId.replace(/-/g, '').slice(-6)}`;

export type AgentAccountCode =
  | 'agents.account_ceiling_unset'
  | 'agents.account_cap_above_ceiling'
  | 'agents.account_cap_exceeded'
  | 'agents.account_cap_invalid'
  | 'agents.account_asset_unset'
  | 'agents.account_funding_asset'
  | 'agents.agent_key_unset'
  | 'agents.account_unknown'
  | 'agents.account_key_reused'
  | 'agents.account_not_open'
  | 'agents.account_not_opening'
  | 'agents.account_action_unknown'
  | 'agents.account_action_signed'
  | 'agents.account_close_open_position'
  | 'agents.account_close_open_order'
  | 'agents.account_close_balance'
  | 'agents.account_close_move_pending'
  | 'agents.account_request_invalid'
  | 'agents.account_venue_no_sub_accounts'
  | 'agents.account_venue_volume'
  | 'agents.account_name_taken'
  | 'agents.limit_ceiling_unset'
  | 'agents.limit_above_ceiling'
  | 'agents.order_size_cap_exceeded'
  | 'agents.leverage_cap_exceeded'
  | 'agents.daily_loss_cap_reached'
  | 'agents.daily_loss_uncounted'
  | 'agents.key_unknown'
  | 'agents.key_revoked'
  | 'agents.key_not_agent'
  | 'agents.key_scope_not_trade'
  | 'agents.key_read_unavailable'
  | 'agents.key_already_connected'
  | 'agents.key_expiry_above_venue_max'
  | 'agents.venue_agent_expiry_max_unknown'
  | 'agents.key_not_connected'
  | 'agents.activity_read_unavailable'
  | 'agents.agent_revoked'
  | 'agents.desk_reason_required'
  | 'agents.desk_request_invalid'
  | 'agents.order_needs_agent_key'
  | 'agents.order_request_invalid'
  | 'agents.order_leverage_unknown'
  | 'agents.order_cap_exceeded'
  | 'agents.order_cap_refused'
  | 'agents.order_bound_unset'
  | 'agents.price_bound_unset'
  | 'agents.markets_unset'
  | 'agents.order_above_bound'
  | 'agents.price_past_bound'
  | 'agents.market_not_allowed'
  | 'trade.account_frozen_self'
  | 'trade.freeze_unavailable';

export class AgentAccountError extends Error {
  constructor(
    readonly code: AgentAccountCode,
    message: string,
    readonly status: number,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AgentAccountError';
  }
}

export interface AgentAccountValues {
  readonly ceiling: Amount | null;
  readonly asset: string | null;
  readonly keySeed: string | null;
  readonly bounds: AgentDrainBounds;
  readonly limitCeilings: { readonly maxLeverage: number | null; readonly maxDailyLoss: Amount | null };
}

const AGENT_ACCOUNT_STEP_UP_SCOPE = 'trade.step_up.venue.agentAccount' as const;
export const AGENT_CONNECT_STEP_UP_SCOPE = 'trade.step_up.venue.agentConnect' as const;
const AGENT_LIMITS_STEP_UP_SCOPE = 'trade.step_up.venue.agentLimits' as const;

export interface AgentAccountsDeps {
  readonly door: UserVenueDoor;
  readonly store: AgentAccountStore;
  readonly stepUp: StepUpCheck;
  readonly values: AgentAccountValues;
  readonly freeze: AccountFreezeRead | null;
  readonly now: () => Date;
}

export interface NextSignature {
  readonly actionKey: string;
  readonly step: 'open_sub_account' | 'approve_agent' | 'move_in' | 'move_out' | 'revoke_agent';
  readonly prepared: PreparedVenueAction;
  readonly signed: boolean;
}

export interface AgentMoveView {
  readonly moveId: string;
  readonly actionKey: string;
  readonly direction: AgentMoveRecord['direction'];
  readonly amount: Amount;
  readonly state: AgentMoveRecord['state'];
}

export interface AgentAccountView {
  readonly accountId: string;
  readonly status: AgentAccountRecord['status'];
  readonly owner: string;
  readonly subAccount: string | null;
  readonly name: string;
  readonly asset: string;
  readonly cap: Amount;
  readonly limits: { readonly maxOrderNotional: Amount | null; readonly maxLeverage: string | null; readonly maxDailyLoss: Amount | null };
  readonly agentAddress: string;
  readonly netFunding: Amount;
  readonly room: Amount;
  readonly moves: readonly AgentMoveView[];
  readonly balances: AsOf<readonly UserVenueBalance[]> | null;
  /** The venue's own name for what was moved in: Hyperliquid lists a perpetual account's USDC as USDC-PERP. */
  readonly balanceAsset: string;
  readonly next: NextSignature | null;
  readonly refusal: VenueRefusal | null;
  /** Why the signature it waits for can't be prepared now. Nothing was signed or sent for it. */
  readonly held: { readonly code: string; readonly message: string } | null;
  readonly test: boolean;
  readonly agentPermission: AgentPermissionView;
}

export interface AgentPermissionView {
  readonly venue: string;
  readonly reach: AgentPermissionReach;
}

function permissionOf(venue: UserVenue): AgentPermissionView {
  return { venue: venue.venue.displayName, reach: agentPermissionReach(venue.venue) };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

const createKey = (accountId: string) => `agent:account:${accountId}:create`;
const approveKey = (accountId: string) => `agent:account:${accountId}:approve`;
export const moveKey = (moveId: string) => `agent:move:${moveId}`;

function invalid(message: string): never {
  throw new AgentAccountError('agents.account_request_invalid', message, 400);
}

export function capErrorAs(error: unknown): never {
  if (error instanceof AgentCapError) {
    const room =
      error.room === null ? {} : { [error.code === 'agents.account_cap_above_ceiling' ? 'ceiling' : 'room']: formatAmount(error.room) };
    throw new AgentAccountError(error.code as AgentAccountCode, error.detail, 422, room);
  }
  throw error;
}

export function assertPerson(principal: Principal): void {
  if (isApiKeyPrincipal(principal) || principal.sub_account) {
    throw new AuthError(
      "an agent account is the person's own: it is made and funded from their signed-in session, never an API key",
      'scope.interactive_only',
    );
  }
}

function uuid(value: unknown, label: string): string {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!UUID_RE.test(v)) invalid(`${label} must be a UUID the client chose once for this action`);
  return v;
}

function walletOf(value: unknown): string {
  const owner = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!ADDRESS_RE.test(owner)) invalid('owner must be the wallet address of the venue account (0x and 40 hex)');
  return owner;
}

const volumeMet = (rule: NonNullable<UserVenueSubAccountOpening['volumeRule']>) => compare(rule.tradedVolume, rule.neededVolume) >= 0;

/** A decimal string as a sentence shows it: `100000.5` as `100,000.5`. */
const grouped = (amount: string) => amount.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ','));

function positive(value: unknown, label: string): Amount {
  let amount: Amount;
  if (typeof value === 'bigint') amount = value;
  else if (typeof value === 'string' && /^[0-9]+(\.[0-9]+)?$/.test(value.trim())) {
    try {
      amount = parseAmount(value.trim());
    } catch {
      invalid(`${label} must be a decimal string`);
    }
  } else invalid(`${label} must be a decimal string (never a JSON number)`);
  if (compare(amount, ZERO) <= 0) throw new AgentAccountError('agents.account_cap_invalid', `${label} must be above zero`, 422);
  return amount;
}

interface LimitsChange {
  cap?: Amount;
  maxOrderNotional?: Amount;
  maxLeverage?: number;
  maxDailyLoss?: Amount;
}

/** A limit that isn't set is at its loosest, so setting it for the first time only tightens. */
function loosens({ cap, limits }: AgentAccountRecord, to: LimitsChange): boolean {
  const above = (next: Amount | undefined, stands: Amount | null) => next !== undefined && stands !== null && compare(next, stands) > 0;
  return (
    above(to.cap, cap) ||
    above(to.maxOrderNotional, limits.maxOrderNotional) ||
    above(to.maxDailyLoss, limits.maxDailyLoss) ||
    (to.maxLeverage !== undefined && limits.maxLeverage !== null && to.maxLeverage > limits.maxLeverage)
  );
}

function limitsStepUpFields({ accountId, cap, limits }: AgentAccountRecord, to: LimitsChange): Record<string, string> {
  const amount = (value: Amount | null | undefined) => (value == null ? null : formatAmount(value));
  const words = (l: { [K in keyof LimitsChange]: LimitsChange[K] | null }) => ({
    cap: amount(l.cap),
    maxOrderNotional: amount(l.maxOrderNotional),
    maxLeverage: l.maxLeverage == null ? null : String(l.maxLeverage),
    maxDailyLoss: amount(l.maxDailyLoss),
  });
  return agentLimitsStepUpFields(accountId, words({ cap, ...limits }), words(to));
}

function confirmFirst(why: string): never {
  throw new StepUpCheckError(`Confirm this with your passkey or authenticator code first: ${why}`, 'identity.step_up_required');
}

function assertOpen(a: AgentAccountRecord): void {
  if (a.status !== 'open') throw new AgentAccountError('agents.account_not_open', `agent account ${a.accountId} is ${a.status}`, 409);
}

type Stopped = VenueRefusalError | UserVenueDoorError;

function heldBy(stopped: Stopped): { code: string; message: string } {
  return stopped instanceof VenueRefusalError
    ? { code: `trade.venue.${stopped.refusal.code}`, message: stopped.refusal.detail }
    : { code: stopped.code, message: stopped.message };
}

export class AgentAccounts {
  constructor(private readonly deps: AgentAccountsDeps) {}

  async terms() {
    const v = this.deps.values;
    const venue = await this.deps.door.venue().catch(() => null);
    const agentPermission = venue && permissionOf(venue);
    return {
      agentPermission,
      subAccountVolume: venue?.venue.subAccountVolume ?? null,
      onlyOwnAccount: venue?.venue.practice === true,
      ceiling: v.ceiling === null ? null : formatAmount(v.ceiling),
      asset: v.asset,
      bounds: {
        maxOrderNotional: v.bounds.maxOrderNotional === null ? null : formatAmount(v.bounds.maxOrderNotional),
        worstPriceBps: v.bounds.worstPriceBps === null ? null : formatAmount(v.bounds.worstPriceBps),
        markets: v.bounds.markets,
      },
      limitCeilings: {
        maxOrderNotional: v.bounds.maxOrderNotional === null ? null : formatAmount(v.bounds.maxOrderNotional),
        maxLeverage: v.limitCeilings.maxLeverage === null ? null : String(v.limitCeilings.maxLeverage),
        maxDailyLoss: v.limitCeilings.maxDailyLoss === null ? null : formatAmount(v.limitCeilings.maxDailyLoss),
      },
    };
  }

  private async venue(): Promise<UserVenue & UserVenueSubAccountReads> {
    const venue = await this.deps.door.venue();
    if (!hasSubAccountReads(venue)) {
      throw new AgentAccountError(
        'agents.account_venue_no_sub_accounts',
        `${venue.venue.displayName} offers no sub-accounts, so no agent account can be made there`,
        422,
      );
    }
    return venue;
  }

  /** The same, where it opens one for an assistant. Practice money has one account for each person, and says so only at the signature. */
  private async opensAccounts(): Promise<UserVenue & UserVenueSubAccountReads> {
    const venue = await this.venue();
    if (venue.venue.practice === true)
      throw new AgentAccountError(
        'agents.account_venue_no_sub_accounts',
        `${venue.venue.displayName} has one account for each person, so an assistant can't get its own. Nothing was made`,
        422,
      );
    return venue;
  }

  private main(a: AgentAccountRecord): UserVenueAccount {
    return { venueId: a.venueId, owner: a.owner, subAccount: null };
  }

  private subOf(a: AgentAccountRecord): UserVenueAccount {
    return { venueId: a.venueId, owner: a.owner, subAccount: a.subAccount };
  }

  private capOf(a: AgentAccountRecord): AgentCap {
    return { account: this.subOf(a), agentAddress: a.agentAddress, asset: a.asset, cap: a.cap, validUntil: null, revokedAt: null };
  }

  private async account(principal: Principal, accountId: string): Promise<AgentAccountRecord> {
    const a = await this.deps.store.find(principal.userId, uuid(accountId, 'accountId'));
    if (!a) throw new AgentAccountError('agents.account_unknown', `no agent account ${accountId} on this login`, 404);
    return a;
  }

  /**
   * What the venue asks of this wallet before it opens an account for it, and what it counts. For the page to say it before the person
   * types or confirms anything; `create` asks the venue again. Null: it asks for nothing.
   */
  async openingFor(principal: Principal, owner: unknown): Promise<{ volumeRule: { needed: string; traded: string; met: boolean } | null }> {
    assertPerson(principal);
    const wallet = walletOf(owner);
    const venue = await this.opensAccounts();
    await this.deps.door.assertOwnerConnected(principal, wallet, this.opening({ accountId: 'read', name: 'read' }));
    if (await this.emptyLeftover(principal.userId, venue, wallet)) return { volumeRule: null };
    const { value } = await venue.subAccountOpening({ venueId: venue.venue.id, owner: wallet, subAccount: null });
    const rule = value.volumeRule;
    return {
      volumeRule: rule && { needed: formatAmount(rule.neededVolume), traded: formatAmount(rule.tradedVolume), met: volumeMet(rule) },
    };
  }

  async create(
    principal: Principal,
    req: { accountId?: unknown; owner?: unknown; asset?: unknown; cap?: unknown; fund?: unknown; stepUpApprovalId?: string | null },
  ): Promise<AgentAccountView> {
    assertPerson(principal);
    const v = this.deps.values;
    const accountId = uuid(req.accountId, 'accountId');
    const owner = walletOf(req.owner);
    const cap = positive(req.cap, 'cap');
    const fund = positive(req.fund, 'fund');
    if (v.ceiling === null) {
      throw new AgentAccountError(
        'agents.account_ceiling_unset',
        'the owner has published no ceiling for agent accounts, so none can be made',
        422,
      );
    }
    if (v.asset === null) {
      throw new AgentAccountError('agents.account_asset_unset', 'the owner has published no funding asset for agent accounts', 422);
    }
    if (req.asset !== v.asset) {
      throw new AgentAccountError('agents.account_funding_asset', `an agent account is funded only in ${v.asset}`, 422, { asset: v.asset });
    }
    try {
      assertAgentCapWithinCeiling(cap, v.ceiling, v.asset);
    } catch (error) {
      capErrorAs(error);
    }
    if (v.keySeed === null) {
      throw new AgentAccountError(
        'agents.agent_key_unset',
        'the agent key secret is not set (owner value blank), so no agent can be approved',
        422,
      );
    }
    const venue = await this.opensAccounts();
    const record: AgentAccountRecord = {
      userId: principal.userId,
      accountId,
      venueId: venue.venue.id,
      owner,
      subAccount: null,
      name: subAccountNameFor(accountId),
      asset: v.asset,
      cap,
      limits: NO_LIMITS,
      agentAddress: agentAddressFor(v.keySeed, principal.userId, accountId),
      fundAmount: fund,
      status: 'opening',
      createdAt: this.deps.now(),
      openedAt: null,
      closedAt: null,
    };
    try {
      assertAgentFundingWithinCap(this.capOf(record), ZERO, ZERO, fund);
    } catch (error) {
      capErrorAs(error);
    }
    await assertNotSelfFrozen(this.deps.freeze, principal.userId, 'making an agent account');
    const existing = await this.deps.store.find(principal.userId, accountId);
    if (existing) {
      if (existing.owner !== owner || existing.cap !== cap || existing.fundAmount !== fund || existing.asset !== v.asset) {
        throw new AgentAccountError(
          'agents.account_key_reused',
          `agent account ${accountId} was made with other terms; a new account needs a new id`,
          409,
        );
      }
      return this.advance(principal, accountId);
    }
    if (await this.deps.store.findMove(principal.userId, accountId)) {
      throw new AgentAccountError(
        'agents.account_key_reused',
        `${accountId} was already used for a move; a new account needs a new id`,
        409,
      );
    }
    const leftover = await this.emptyLeftover(principal.userId, venue, owner);
    await this.assertOpens(principal, record, { venue, opensSubAccount: leftover === null });
    await this.deps.stepUp.require({
      scope: AGENT_ACCOUNT_STEP_UP_SCOPE,
      userId: principal.userId,
      sessionId: principal.sid,
      approvalId: req.stepUpApprovalId,
      fields: { accountId, owner, asset: v.asset, cap: formatAmount(cap), fund: formatAmount(fund) },
      requestId: `venue.agentAccount:${accountId}`,
    });
    await this.deps.store.insertOnce(
      record,
      {
        userId: principal.userId,
        accountId,
        moveId: accountId,
        direction: 'into_sub_account',
        amount: fund,
        state: 'pending',
        createdAt: record.createdAt,
      },
      leftover,
    );
    return this.advance(principal, accountId);
  }

  /** What would stop the opening after the person confirmed it is asked before they confirm. */
  private async assertOpens(
    principal: Principal,
    a: AgentAccountRecord,
    { venue, opensSubAccount }: { venue: UserVenue & UserVenueSubAccountReads; opensSubAccount: boolean },
  ): Promise<void> {
    await this.deps.door.assertOwnerConnected(principal, a.owner, this.opening(a));
    if (!opensSubAccount) return;
    const main = this.main(a);
    const [listed, stored, { value }] = await Promise.all([
      venue.subAccounts(main),
      this.deps.store.list(principal.userId),
      venue.subAccountOpening(main),
    ]);
    if ([...listed.value, ...stored].some((s) => s.name === a.name)) {
      throw new AgentAccountError(
        'agents.account_name_taken',
        `you already have a sub-account named ${a.name}; a new account needs a new id`,
        409,
      );
    }
    const rule = value.volumeRule;
    if (rule && !volumeMet(rule)) {
      const [needed, traded] = [formatAmount(rule.neededVolume), formatAmount(rule.tradedVolume)];
      throw new AgentAccountError(
        'agents.account_venue_volume',
        `${venue.venue.displayName} opens a sub-account only for a wallet that has traded at least ${grouped(needed)} USD there, and it counts ${grouped(traded)} USD for this one. Nothing was made`,
        409,
        { needed, traded },
      );
    }
  }

  /** External: a venue sub-account can't be deleted, and the venue opens it on the first signature. */
  private async emptyLeftover(
    userId: string,
    venue: UserVenue & UserVenueSubAccountReads,
    owner: string,
  ): Promise<AgentAccountRecord | null> {
    const leftovers = (await this.deps.store.list(userId)).filter(
      (a) => a.status === 'abandoned' && a.subAccount !== null && a.venueId === venue.venue.id && a.owner === owner,
    );
    for (const left of leftovers) {
      const sub = this.subOf(left);
      const empty = await Promise.all([venue.balances(sub), venue.positions(sub), venue.openOrders(sub)]).then(
        ([balances, positions, orders]) =>
          balances.value.every((b) => compare(b.total, ZERO) === 0) &&
          positions.value.every((p) => compare(p.size, ZERO) === 0) &&
          orders.value.length === 0,
        () => false,
      );
      if (empty) return left;
    }
    return null;
  }

  async list(principal: Principal): Promise<readonly AgentAccountView[]> {
    assertPerson(principal);
    const venue = await this.venue();
    // An account made on another exchange can't be read on this one, and must not hide the ones that can.
    const rows = (await this.deps.store.list(principal.userId)).filter((a) => a.venueId === venue.venue.id);
    const views = await Promise.all(rows.map((a) => this.advance(principal, a.accountId)));
    return views.filter((v) => !(v.status === 'abandoned' && v.subAccount === null));
  }

  private opening(a: Pick<AgentAccountRecord, 'accountId' | 'name'>): VenueIntent {
    return { kind: 'create_sub_account', name: a.name, subAccountKey: createKey(a.accountId) };
  }

  private async prepare(principal: Principal, a: AgentAccountRecord, account: UserVenueAccount, intent: VenueIntent, actionKey: string) {
    const answer = await this.deps.door.prepare(
      principal,
      { owner: account.owner, subAccount: account.subAccount, signer: { role: 'owner', address: a.owner }, intent, actionKey },
      { agentAccount: true },
    );
    return answer;
  }

  private async settleMove(principal: Principal, a: AgentAccountRecord, m: AgentMoveRecord): Promise<AgentMoveRecord> {
    if (m.state !== 'pending') return m;
    const stored = await this.deps.door.stored(principal, moveKey(m.moveId));
    if (!stored?.signature) return m;
    const outcome = stored.lastOutcome;
    if (outcome?.definite && !outcome.accepted) {
      await this.deps.store.settleMove(principal.userId, m.moveId, 'refused');
      return { ...m, state: 'refused' };
    }
    if (!stored.lastOutcome) return m;
    const venue = await this.venue();
    const record = await venue.transfer(this.main(a), stored.prepared.nonce);
    if (record.value) {
      await this.deps.store.settleMove(principal.userId, m.moveId, 'done');
      return { ...m, state: 'done' };
    }
    return m;
  }

  private async nextFor(
    principal: Principal,
    a: AgentAccountRecord,
    step: NextSignature['step'],
    account: UserVenueAccount,
    intent: VenueIntent,
    key: string,
  ): Promise<NextSignature> {
    const answer = await this.prepare(principal, a, account, intent, key);
    return { actionKey: answer.actionKey, step, prepared: answer.prepared, signed: answer.signed };
  }

  async advance(principal: Principal, accountId: string): Promise<AgentAccountView> {
    return (await this.read(principal, accountId)).view;
  }

  /** `stopped` is why the next signature can't be prepared: it belongs to this account, so it never hides the person's other ones. */
  private async read(principal: Principal, accountId: string): Promise<{ view: AgentAccountView; stopped: Stopped | null }> {
    assertPerson(principal);
    let a = await this.account(principal, accountId);
    let next: NextSignature | null = null;
    let refusal: VenueRefusal | null = null;
    let stopped: Stopped | null = null;
    const ask = async (...step: Parameters<typeof this.nextFor> extends [unknown, unknown, ...infer Rest] ? Rest : never) => {
      try {
        return await this.nextFor(principal, a, ...step);
      } catch (error) {
        if (!(error instanceof VenueRefusalError || error instanceof UserVenueDoorError)) throw error;
        stopped = error;
        return null;
      }
    };
    const venue = await this.venue();
    const main = this.main(a);

    if (a.status === 'opening') {
      if (a.subAccount === null) {
        const stored = await this.deps.door.stored(principal, createKey(a.accountId));
        const o = stored?.lastOutcome ?? null;
        if (o?.definite && o.accepted && o.venueRef) a = await this.deps.store.update(a.userId, a.accountId, { subAccount: o.venueRef });
        else if (o) {
          const found = (await venue.subAccounts(main, a.name)).value.find((s) => s.name === a.name);
          if (found) a = await this.deps.store.update(a.userId, a.accountId, { subAccount: found.subAccount });
          else if (o.definite && !o.accepted) {
            refusal = o.refusal;
            a = await this.abandoned(a);
          }
        }
        if (a.status === 'opening' && a.subAccount === null) {
          next = await ask('open_sub_account', main, this.opening(a), createKey(a.accountId));
        }
      }
      if (a.status === 'opening' && a.subAccount !== null && next === null) {
        const agents = (await venue.agents(this.subOf(a))).value;
        if (!agents.some((x) => x.address.toLowerCase() === a.agentAddress)) {
          const stored = await this.deps.door.stored(principal, approveKey(a.accountId));
          const o = stored?.lastOutcome ?? null;
          if (o?.definite && !o.accepted) {
            refusal = o.refusal;
            a = await this.abandoned(a);
          } else {
            const validUntil =
              stored?.prepared.intent.kind === 'approve_agent' && stored.prepared.intent.validUntil !== null
                ? stored.prepared.intent.validUntil
                : agentValidUntil(a.createdAt, venue.venue.agentValidityMaxMs);
            next = await ask(
              'approve_agent',
              this.subOf(a),
              { kind: 'approve_agent', agentAddress: a.agentAddress, agentName: ASSISTANT_AGENT_NAME, validUntil },
              approveKey(a.accountId),
            );
          }
        }
      }
      if (a.status === 'opening' && a.subAccount !== null && next === null && stopped === null) {
        const first = (await this.deps.store.moves(a.userId, a.accountId)).find((m) => m.moveId === a.accountId);
        if (!first) throw new Error(`agent account ${a.accountId} has no first move`);
        const settled = await this.settleMove(principal, a, first);
        if (settled.state === 'done') {
          a = await this.deps.store.update(a.userId, a.accountId, { status: 'open', openedAt: this.deps.now() });
        } else if (settled.state === 'refused') {
          refusal = (await this.refusalOf(principal, moveKey(first.moveId))) ?? null;
          a = await this.abandoned(a);
        } else {
          next = await ask('move_in', main, this.transfer(venue, a, first), moveKey(first.moveId));
        }
      }
    }

    let moves = await this.deps.store.moves(a.userId, a.accountId);
    if (a.status === 'open' || a.status === 'closed') {
      moves = await Promise.all(moves.map((m) => this.settleMove(principal, a, m)));
      const pending = moves.find((m) => m.state === 'pending');
      if (pending && next === null && a.status === 'open') {
        next = await ask(
          pending.direction === 'into_sub_account' ? 'move_in' : 'move_out',
          main,
          this.transfer(venue, a, pending),
          moveKey(pending.moveId),
        );
        if (await this.neverSignable(principal, pending, stopped)) {
          await this.deps.store.settleMove(a.userId, pending.moveId, 'refused');
          moves = moves.map((m) => (m === pending ? { ...m, state: 'refused' } : m));
        }
      }
    }
    if (a.status === 'abandoned' && refusal === null) {
      refusal =
        (await this.refusalOf(principal, createKey(a.accountId))) ??
        (await this.refusalOf(principal, approveKey(a.accountId))) ??
        (await this.refusalOf(principal, moveKey(a.accountId)));
    }
    const view = this.view(a, moves, next, refusal, venue, a.subAccount ? await venue.balances(this.subOf(a)) : null);
    return { view: { ...view, held: stopped && heldBy(stopped) }, stopped };
  }

  /** The venue won't take this move and nothing was prepared to sign, so it would only stand in the way of the next one and of closing. */
  private async neverSignable(principal: Principal, m: AgentMoveRecord, stopped: Stopped | null): Promise<boolean> {
    return (
      stopped instanceof VenueRefusalError &&
      stopped.refusal.code !== 'venue_down' &&
      (await this.deps.door.stored(principal, moveKey(m.moveId))) === null
    );
  }

  /**
   * A move the person never signed, because they turned it down in their wallet or left, makes way for what they ask now.
   * The door takes it back in one step with the question whether it was signed, so a late signature finds nothing to sign.
   * A move already known under `asked` is the same request again and takes nothing back.
   */
  private async dropUnsigned(principal: Principal, a: AgentAccountRecord, asked: string | null = null): Promise<void> {
    const moves = await this.deps.store.moves(a.userId, a.accountId);
    if (moves.some((m) => m.moveId === asked)) return;
    for (const m of moves.filter((x) => x.state === 'pending')) {
      const back = await this.deps.door.withdrawUnsent(principal, moveKey(m.moveId));
      if (back === 'withdrawn' || back === 'refused') await this.deps.store.settleMove(a.userId, m.moveId, 'refused');
    }
  }

  private async refusalOf(principal: Principal, key: string): Promise<VenueRefusal | null> {
    const o = (await this.deps.door.stored(principal, key))?.lastOutcome;
    return o?.definite && !o.accepted ? o.refusal : null;
  }

  private async abandoned(a: AgentAccountRecord): Promise<AgentAccountRecord> {
    const first = (await this.deps.store.moves(a.userId, a.accountId)).find((m) => m.moveId === a.accountId);
    if (first?.state === 'pending') await this.deps.store.settleMove(a.userId, first.moveId, 'refused');
    return this.deps.store.update(a.userId, a.accountId, { status: 'abandoned' });
  }

  private transfer(venue: UserVenue, a: AgentAccountRecord, m: AgentMoveRecord): VenueIntent {
    if (a.subAccount === null) throw new Error(`agent account ${a.accountId} has no sub-account yet`);
    return {
      kind: 'sub_account_transfer',
      subAccount: a.subAccount,
      direction: m.direction,
      asset: subAccountTransferAssetOf(venue.venue, a.asset),
      amount: m.amount,
      moveKey: moveKey(m.moveId),
    };
  }

  private view(
    a: AgentAccountRecord,
    moves: readonly AgentMoveRecord[],
    next: NextSignature | null,
    refusal: VenueRefusal | null,
    venue: UserVenue,
    balances: AsOf<readonly UserVenueBalance[]> | null,
  ): AgentAccountView {
    const { movedIn, movedOut } = netFunding(moves);
    const { net, room } = agentFundingRoom(a.cap, movedIn, movedOut);
    return {
      accountId: a.accountId,
      status: a.status,
      owner: a.owner,
      subAccount: a.subAccount,
      name: a.name,
      asset: a.asset,
      cap: a.cap,
      limits: {
        maxOrderNotional: a.limits.maxOrderNotional,
        maxLeverage: a.limits.maxLeverage === null ? null : String(a.limits.maxLeverage),
        maxDailyLoss: a.limits.maxDailyLoss,
      },
      agentAddress: a.agentAddress,
      netFunding: net,
      room,
      moves: moves.map((m) => ({
        moveId: m.moveId,
        actionKey: moveKey(m.moveId),
        direction: m.direction,
        amount: m.amount,
        state: m.state,
      })),
      balances,
      balanceAsset: subAccountTransferAssetOf(venue.venue, a.asset),
      next,
      refusal,
      held: null,
      test: isTestVenue(venue.venue),
      agentPermission: permissionOf(venue),
    };
  }

  async submit(principal: Principal, accountId: string, actionKey: unknown, signature: VenueSignature): Promise<AgentAccountView> {
    assertPerson(principal);
    const a = await this.account(principal, accountId);
    const key = typeof actionKey === 'string' ? actionKey.trim() : '';
    const moves = await this.deps.store.moves(a.userId, a.accountId);
    const mine = key === createKey(a.accountId) || key === approveKey(a.accountId) || moves.some((m) => moveKey(m.moveId) === key);
    if (!mine)
      throw new AgentAccountError(
        'agents.account_action_unknown',
        `${JSON.stringify(key)} is not an action of agent account ${a.accountId}`,
        404,
      );
    if (a.status === 'abandoned' || a.status === 'closed') {
      throw new AgentAccountError(
        'agents.account_not_open',
        `agent account ${a.accountId} is ${a.status}: nothing more is sent for it`,
        409,
      );
    }
    const move = moves.find((m) => moveKey(m.moveId) === key);
    if (move && move.state !== 'pending') {
      throw new AgentAccountError('agents.account_not_open', `move ${move.moveId} is already ${move.state}`, 409);
    }
    if (!move || move.direction === 'into_sub_account')
      await assertNotSelfFrozen(this.deps.freeze, a.userId, "signing an agent account's permission or funding");
    await this.deps.door.submit(principal, key, signature, { agentAccount: true });
    return this.advance(principal, accountId);
  }

  async abandon(principal: Principal, accountId: string): Promise<AgentAccountView> {
    assertPerson(principal);
    const a = await this.account(principal, accountId);
    if (a.status !== 'opening')
      throw new AgentAccountError('agents.account_not_opening', `agent account ${a.accountId} is ${a.status}`, 409);
    // Taken back in one step with the question whether it was signed. Then a signature from another device finds nothing left to sign.
    if (['signed', 'busy'].includes(await this.deps.door.withdrawUnsent(principal, moveKey(a.accountId)))) {
      throw new AgentAccountError(
        'agents.account_action_signed',
        'the first move is signed, so the account is read back from the venue, not abandoned',
        409,
      );
    }
    await this.abandoned(a);
    return this.advance(principal, accountId);
  }

  async fund(principal: Principal, accountId: string, req: { moveId?: unknown; amount?: unknown }): Promise<AgentAccountView> {
    return this.move(principal, accountId, req, 'into_sub_account');
  }

  async withdraw(principal: Principal, accountId: string, req: { moveId?: unknown; amount?: unknown }): Promise<AgentAccountView> {
    return this.move(principal, accountId, req, 'out_of_sub_account');
  }

  private async move(
    principal: Principal,
    accountId: string,
    req: { moveId?: unknown; amount?: unknown },
    direction: AgentMoveRecord['direction'],
  ) {
    assertPerson(principal);
    const a = await this.account(principal, accountId);
    const moveId = uuid(req.moveId, 'moveId');
    const amount = positive(req.amount, 'amount');
    if (direction === 'into_sub_account') await assertNotSelfFrozen(this.deps.freeze, a.userId, 'funding an agent account');
    if (await this.deps.store.find(principal.userId, moveId)) {
      throw new AgentAccountError('agents.account_key_reused', `${moveId} is an agent account's id; a move needs its own id`, 409);
    }
    const record: AgentMoveRecord = {
      userId: a.userId,
      accountId: a.accountId,
      moveId,
      direction,
      amount,
      state: 'pending',
      createdAt: this.deps.now(),
    };
    if (a.status === 'open') await this.dropUnsigned(principal, a, moveId);
    const { move } = await this.deps.store.reserveMove(record, (locked, moves) => {
      if (locked.status !== 'open')
        throw new AgentAccountError('agents.account_not_open', `agent account ${locked.accountId} is ${locked.status}`, 409);
      if (moves.some((m) => m.state === 'pending')) {
        throw new AgentAccountError(
          'agents.account_close_move_pending',
          'a move of this account is still waiting for the wallet or the venue',
          409,
        );
      }
      if (direction === 'into_sub_account') {
        const { movedIn, movedOut } = netFunding(moves);
        try {
          assertAgentFundingWithinCap(this.capOf(locked), movedIn, movedOut, amount);
        } catch (error) {
          capErrorAs(error);
        }
      }
    });
    if (move.accountId !== a.accountId || move.direction !== direction || move.amount !== amount) {
      throw new AgentAccountError('agents.account_key_reused', `move ${moveId} was asked with other terms; a new move needs a new id`, 409);
    }
    const { view, stopped } = await this.read(principal, accountId);
    if (stopped) throw stopped;
    return view;
  }

  /**
   * A tighter limit is written at once. A looser one needs the person's confirmation of exactly this change: identity is
   * asked before the row is locked, so a tighter change never waits for it, and what was confirmed has to match what
   * stands when the row is written.
   */
  private async changeLimits(
    principal: Principal,
    a: AgentAccountRecord,
    { to, approvalId }: { readonly to: LimitsChange; readonly approvalId: unknown },
  ): Promise<void> {
    assertOpen(a);
    const confirmed = loosens(a, to) ? limitsStepUpFields(a, to) : null;
    if (confirmed) {
      const { replayed } = await this.deps.stepUp.require({
        scope: AGENT_LIMITS_STEP_UP_SCOPE,
        userId: principal.userId,
        sessionId: principal.sid,
        approvalId: typeof approvalId === 'string' ? approvalId : null,
        fields: confirmed,
        requestId: `venue.agentLimits:${a.accountId}`,
      });
      if (replayed) confirmFirst('that confirmation was already used');
    }
    await this.deps.store.lockedUpdate(a.userId, a.accountId, async (locked) => {
      assertOpen(locked);
      if (loosens(locked, to)) {
        const now = limitsStepUpFields(locked, to);
        if (!confirmed || Object.keys(now).some((field) => now[field] !== confirmed[field]))
          confirmFirst('a limit of this account changed meanwhile, so nothing was changed');
      }
      const { cap = locked.cap, ...limits } = to;
      return { cap, limits: { ...locked.limits, ...limits } };
    });
  }

  async setCap(principal: Principal, accountId: string, req: { cap?: unknown; stepUpApprovalId?: unknown }): Promise<AgentAccountView> {
    assertPerson(principal);
    const a = await this.account(principal, accountId);
    const cap = positive(req.cap, 'cap');
    await assertNotSelfFrozen(this.deps.freeze, a.userId, "changing an agent account's cap");
    if (this.deps.values.ceiling === null) {
      throw new AgentAccountError('agents.account_ceiling_unset', 'the owner has published no ceiling for agent accounts', 422);
    }
    try {
      assertAgentCapWithinCeiling(cap, this.deps.values.ceiling, a.asset);
    } catch (error) {
      capErrorAs(error);
    }
    await this.changeLimits(principal, a, { to: { cap }, approvalId: req.stepUpApprovalId });
    return this.advance(principal, accountId);
  }

  async setLimits(
    principal: Principal,
    accountId: string,
    req: { maxOrderNotional?: unknown; maxLeverage?: unknown; maxDailyLoss?: unknown; stepUpApprovalId?: unknown },
  ): Promise<AgentAccountView> {
    assertPerson(principal);
    const a = await this.account(principal, accountId);
    await assertNotSelfFrozen(this.deps.freeze, a.userId, "changing an agent account's limits");
    const v = this.deps.values;
    const given = (['maxOrderNotional', 'maxLeverage', 'maxDailyLoss'] as const).filter((k) => req[k] !== undefined);
    if (given.length === 0) invalid('name at least one of maxOrderNotional, maxLeverage and maxDailyLoss');
    const within = (limit: string, value: Amount, ceiling: Amount | null, unit: string) => {
      if (ceiling === null) {
        throw new AgentAccountError(
          'agents.limit_ceiling_unset',
          `the owner has published no ceiling for an agent account's ${limit}, so it can't be set`,
          422,
          { limit },
        );
      }
      if (compare(value, ceiling) > 0) {
        throw new AgentAccountError(
          'agents.limit_above_ceiling',
          `a ${limit} of ${formatAmount(value)} ${unit} is above the owner's ceiling of ${formatAmount(ceiling)} ${unit}`,
          422,
          { limit, ceiling: formatAmount(ceiling) },
        );
      }
    };
    const patch: LimitsChange = {};
    if (req.maxOrderNotional !== undefined) {
      const value = positive(req.maxOrderNotional, 'maxOrderNotional');
      within('per-order size cap', value, v.bounds.maxOrderNotional, a.asset);
      patch.maxOrderNotional = value;
    }
    if (req.maxLeverage !== undefined) {
      const text = typeof req.maxLeverage === 'string' ? req.maxLeverage.trim() : '';
      if (!/^[1-9][0-9]{0,2}$/.test(text)) invalid('maxLeverage must be a whole number of times, as a string ("2" is 2x)');
      const ceiling = v.limitCeilings.maxLeverage;
      within('leverage cap', parseAmount(text), ceiling === null ? null : parseAmount(String(ceiling)), 'x');
      patch.maxLeverage = Number(text);
    }
    if (req.maxDailyLoss !== undefined) {
      const value = positive(req.maxDailyLoss, 'maxDailyLoss');
      within('daily-loss cap', value, v.limitCeilings.maxDailyLoss, a.asset);
      patch.maxDailyLoss = value;
    }
    await this.changeLimits(principal, a, { to: patch, approvalId: req.stepUpApprovalId });
    return this.advance(principal, accountId);
  }

  async close(principal: Principal, accountId: string): Promise<AgentAccountView> {
    assertPerson(principal);
    const a = await this.account(principal, accountId);
    if (a.status !== 'open') throw new AgentAccountError('agents.account_not_open', `agent account ${a.accountId} is ${a.status}`, 409);
    await this.advance(principal, accountId);
    await this.dropUnsigned(principal, a);
    const venue = await this.venue();
    const sub = this.subOf(a);
    await this.deps.store.lockedUpdate(a.userId, a.accountId, async (locked, moves) => {
      if (locked.status !== 'open')
        throw new AgentAccountError('agents.account_not_open', `agent account ${locked.accountId} is ${locked.status}`, 409);
      if (moves.some((m) => m.state === 'pending')) {
        throw new AgentAccountError(
          'agents.account_close_move_pending',
          'a move of this account is still waiting for the wallet or the venue',
          409,
        );
      }
      const [positions, orders, balances] = await Promise.all([venue.positions(sub), venue.openOrders(sub), venue.balances(sub)]);
      const position = positions.value.find((p) => compare(p.size, ZERO) !== 0);
      if (position) {
        throw new AgentAccountError(
          'agents.account_close_open_position',
          `close the open ${position.side} of ${formatAmount(position.size)} on ${position.symbol} first`,
          409,
          { symbol: position.symbol, side: position.side, size: formatAmount(position.size) },
        );
      }
      const order = orders.value[0];
      if (order) {
        throw new AgentAccountError(
          'agents.account_close_open_order',
          `cancel the resting ${order.side} order on ${order.symbol} first`,
          409,
          {
            symbol: order.symbol,
            side: order.side,
            venueClientOrderId: order.venueClientOrderId,
          },
        );
      }
      const held = balances.value.find((b) => compare(b.total, ZERO) !== 0);
      if (held) {
        throw new AgentAccountError(
          'agents.account_close_balance',
          `move the ${formatAmount(held.total)} ${held.asset} back to your main account first`,
          409,
          {
            asset: held.asset,
            total: formatAmount(held.total),
          },
        );
      }
      return { status: 'closed', closedAt: this.deps.now() };
    });
    return this.advance(principal, accountId);
  }
}

export function parseAgentAccountValues(env: {
  TRADE_AGENT_ACCOUNT_CEILING?: string;
  TRADE_AGENT_ACCOUNT_ASSET?: string;
  TRADE_AGENT_KEY_SEED?: string;
  TRADE_AGENT_MAX_ORDER_NOTIONAL?: string;
  TRADE_AGENT_WORST_PRICE_BPS?: string;
  TRADE_AGENT_MARKETS?: string;
  TRADE_AGENT_MAX_LEVERAGE?: string;
  TRADE_AGENT_MAX_DAILY_LOSS?: string;
}): AgentAccountValues {
  const amount = (name: string, raw: string | undefined): Amount | null => {
    const text = (raw ?? '').trim();
    if (text === '') return null;
    if (!/^[0-9]+(\.[0-9]+)?$/.test(text)) throw new Error(`${name} must be a positive decimal, got ${JSON.stringify(raw)}`);
    const value = parseAmount(text);
    if (compare(value, ZERO) <= 0) throw new Error(`${name} must be above zero`);
    return value;
  };
  const asset = (env.TRADE_AGENT_ACCOUNT_ASSET ?? '').trim();
  if (asset !== '' && !/^[A-Z0-9]{2,16}$/.test(asset))
    throw new Error(`TRADE_AGENT_ACCOUNT_ASSET must be an asset symbol, got ${JSON.stringify(asset)}`);
  const markets = (env.TRADE_AGENT_MARKETS ?? '').trim();
  const list = markets === '' ? null : markets.split(',').map((m) => m.trim());
  if (list?.some((m) => !/^[A-Z0-9]+-[A-Z0-9]+$/.test(m)))
    throw new Error(`TRADE_AGENT_MARKETS must be comma-separated venue symbols, got ${JSON.stringify(markets)}`);
  const seed = env.TRADE_AGENT_KEY_SEED ?? '';
  const belowWholeMark = (bps: Amount | null) => {
    if (bps !== null && compare(bps, parseAmount('10000')) >= 0) throw new Error('TRADE_AGENT_WORST_PRICE_BPS must be below 10000');
    return bps;
  };
  const leverage = (env.TRADE_AGENT_MAX_LEVERAGE ?? '').trim();
  if (leverage !== '' && !/^[1-9][0-9]{0,2}$/.test(leverage))
    throw new Error(`TRADE_AGENT_MAX_LEVERAGE must be a whole number of times, got ${JSON.stringify(leverage)}`);
  return {
    ceiling: amount('TRADE_AGENT_ACCOUNT_CEILING', env.TRADE_AGENT_ACCOUNT_CEILING),
    asset: asset === '' ? null : asset,
    keySeed: seed.trim() === '' ? null : seed,
    bounds: {
      maxOrderNotional: amount('TRADE_AGENT_MAX_ORDER_NOTIONAL', env.TRADE_AGENT_MAX_ORDER_NOTIONAL),
      worstPriceBps: belowWholeMark(amount('TRADE_AGENT_WORST_PRICE_BPS', env.TRADE_AGENT_WORST_PRICE_BPS)),
      markets: list,
    },
    limitCeilings: {
      maxLeverage: leverage === '' ? null : Number(leverage),
      maxDailyLoss: amount('TRADE_AGENT_MAX_DAILY_LOSS', env.TRADE_AGENT_MAX_DAILY_LOSS),
    },
  };
}
