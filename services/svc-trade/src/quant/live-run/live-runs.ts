import { logLine } from '@intafaced/feature-kit';
import { add, compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { TypedDataDefinition } from 'viem';
import {
  CappedAgentSigner,
  VenueRefusalError,
  hasSubAccountReads,
  isTestVenue,
  type AgentCap,
  type AgentCapMarks,
  type AgentDrainBounds,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueBalance,
  type UserVenueFill,
  type UserVenueOrder,
  type UserVenuePosition,
  type VenueSignature,
  subAccountTransferAssetOf,
} from '@intafaced/venue-contracts';
import { isExplicitDevOrTest } from '@intafaced/config';
import { STRATEGY_AGENT } from '../../venue/account-use.js';
import { strategySwitch as switchOf, type Decision } from '../../venue/by-itself.js';
import { assertPlaceEligible } from '../../spot/place-eligibility.js';
import { agentAddressFor, agentKeyFor, runAgentId } from '../../venue/agent-key.js';
import { mayStillLand } from '../../venue/may-still-land.js';
import { agentValidUntil } from '../../venue/server-agent-keys.js';
import { refusedWords } from '../../venue/door-refusal.js';
import type { UserVenueDoor } from '../../venue/user-venue-door.js';
import { AccountFreezeUnavailable, StrategySourceUnavailable, type AccountFreezeRead, type StrategySource } from './ports.js';
import type { HaltView, StrategyHaltRead } from './halts.js';
import { holdsPermission, isPermissionEnding, RunPermissions, type PermissionAsked, type PermissionSigned } from './run-permission.js';
import type { Held, RunHands, SignalRuns } from './signal-runs.js';
import { ends, turnAway } from './run-ends.js';
import { isLeftUnread, neverBegan, startsLeft, type StartLeft } from './start-left.js';
import { signalStartOf, type SignalStart } from './signal-start.js';
import {
  liveApproveKey,
  liveFundKey,
  liveLiquidateKey,
  liveOrderKey,
  liveStopKey,
  planOnWire,
  type LiveOrderKind,
  type LiveOrderRecord,
  type LiveRunEndReason,
  type LiveRunEvent,
  type LiveRunPlanBlock,
  type LiveRunRecord,
  type LiveRunState,
  type LiveRunStatePolicy,
  type LiveRunStore,
} from './store.js';
import { venueBoundPrice } from '../../venue/venue-price.js';

export type LiveRunCode =
  | 'quant.live_disabled'
  | 'quant.signal_runs_off'
  | 'quant.signal_account_in_use'
  | 'quant.signal_start_elsewhere'
  | 'quant.signal_order_bound'
  | 'quant.follow_not_theirs'
  | 'quant.follow_unread'
  | 'quant.not_eligible'
  | 'quant.heartbeat_interval_unset'
  | 'quant.restart_attempts_unset'
  | 'quant.restart_attempts_invalid'
  | 'quant.state_policy_unset'
  | 'quant.live_cap_unset'
  | 'quant.live_cap_invalid'
  | 'quant.live_key_unset'
  | 'quant.live_request_invalid'
  | 'quant.live_plan_unsupported'
  | 'quant.live_plan_unavailable'
  | 'quant.studio_not_found'
  | 'quant.approval_required'
  | 'quant.live_sub_account_unknown'
  | 'quant.live_run_reused'
  | 'quant.run_not_found'
  | 'quant.run_not_running'
  | 'quant.run_not_signing'
  | 'quant.permission_denied'
  | 'quant.account_frozen'
  | 'quant.freeze_unavailable'
  | 'quant.order_seq_invalid'
  | 'quant.order_reused'
  | 'quant.order_rejected'
  | 'quant.nothing_to_liquidate'
  | 'quant.stop_unavailable'
  | 'quant.strategy_halted'
  | 'quant.halt_unavailable'
  | 'quant.live_test_only'
  | 'quant.live_fund_refused'
  | 'quant.test_without_real_costs'
  | 'quant.test_without_trades'
  | 'quant.test_not_named'
  | 'quant.test_already_runs'
  | 'quant.copy_still_closing'
  | 'quant.test_differs'
  | 'quant.test_unfinished'
  | 'quant.test_broken'
  | 'quant.stop_too_wide'
  | 'quant.test_on_made_up_prices'
  | 'quant.test_unread';

export class LiveRunError extends Error {
  constructor(
    readonly code: LiveRunCode,
    message: string,
    readonly status: number,
    readonly detail: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'LiveRunError';
  }
}

function fail(code: LiveRunCode, message: string, status: number, detail: Readonly<Record<string, unknown>> = {}): never {
  throw new LiveRunError(code, message, status, detail);
}

export const COPY_STILL_CLOSING = [
  'quant.copy_still_closing',
  'your last copy of this trader still holds something, or waits to hear what became of an order. Nothing was started. Close what it holds, and then follow them again',
  409,
] as const satisfies readonly [LiveRunCode, string, number];

export interface LiveRunValues {
  readonly enabled: boolean;
  readonly heartbeatMs: number | null;
  readonly asset: string | null;
  readonly keySeed: string | null;
  readonly bounds: AgentDrainBounds;
  readonly testControls: boolean;
}

export function parseLiveRunValues(
  env: Record<string, string | undefined>,
  shared: { asset: string | null; keySeed: string | null; bounds: AgentDrainBounds },
): LiveRunValues {
  const hb = (env.TRADE_QUANT_LIVE_HEARTBEAT_MS ?? '').trim();
  const heartbeatMs = /^\d+$/.test(hb) && Number(hb) >= 200 ? Number(hb) : null;
  return { enabled: (env.TRADE_QUANT_LIVE ?? '').trim() === 'on', heartbeatMs, testControls: isExplicitDevOrTest(env.APP_ENV), ...shared };
}

export interface LiveRunsDeps {
  readonly door: UserVenueDoor;
  readonly store: LiveRunStore;
  readonly values: LiveRunValues;
  readonly strategies: StrategySource | null;
  readonly freeze: AccountFreezeRead | null;
  readonly liveTier: ((userId: string) => Promise<Principal['tier']>) | null;
  readonly halts?: StrategyHaltRead | null;
  /** Runs that trade on signals. Null: nothing here can hold one. */
  readonly signals?: SignalRuns | null;
  readonly now: () => Date;
}

export interface LiveRunView {
  readonly runId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly strategyName: string;
  readonly owner: string;
  readonly subAccount: string;
  readonly agentAddress: string;
  readonly asset: string;
  readonly cap: Amount;
  readonly plan: ReturnType<typeof planOnWire>;
  readonly state: LiveRunState;
  readonly endReason: LiveRunRecord['endReason'];
  readonly permission: LiveRunRecord['permission'];
  readonly liveControl: boolean;
  readonly nextSeq: number;
  readonly stopSeq: number | null;
  readonly health: {
    readonly restarts: number;
    readonly restartAttempts: number;
    readonly statePolicy: LiveRunStatePolicy;
    readonly strategyTicks: number;
    readonly heartbeatAt: Date | null;
    readonly heartbeatMs: number | null;
  };
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly stoppedAt: Date | null;
  readonly next: { readonly actionKey: string; readonly prepared: PreparedVenueAction; readonly signed: boolean } | null;
  readonly funding?: LiveRunFunding | null;
  readonly test: boolean;
  readonly halt?: { readonly reason: string; readonly scope: 'one' | 'all'; readonly haltedAt: string } | null;
}

export interface RunNow {
  readonly runId: string;
  readonly name: string;
  readonly state: LiveRunState;
  /** It may still open something. */
  readonly trades: boolean;
  /** It was stopped, and something that had left before that has no answer yet: an order, or what was signed for its start (`left.arrives`). */
  readonly isOnItsWay: boolean;
  /** False: what was asked for could not be written down for it, or what is left of it can't be read. Asked again, it is tried again. */
  readonly isCertain: boolean;
  /** What it holds is being closed, and that goes on until nothing is left. */
  readonly isClosing: boolean;
  /** Null: could not be read, which doesn't mean that nothing is open. */
  readonly open: readonly Held[] | null;
  /** It is over, and only its person can close what it holds: its permission is gone. */
  readonly needsThem: boolean;
  /** It is over and something of it is still to be closed, by it or by its person, or nobody can read whether anything is open. */
  readonly isLeft: boolean;
  /** It ended before it traded, and this is still there or may still come. Null: nothing, or it did trade. */
  readonly left: StartLeft | null;
}

export interface LiveRunFunding {
  readonly actionKey: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly state: 'to_sign' | 'unknown' | 'moved' | 'refused';
}

export interface LiveOrderView {
  readonly seq: number;
  readonly actionKey: string;
  readonly kind: LiveOrderKind;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: Amount;
  readonly price: Amount;
  readonly reduceOnly: boolean;
  readonly state: LiveOrderRecord['state'];
  readonly order: UserVenueOrder | null;
}

export interface LiveRunDetail extends LiveRunView {
  readonly orders: readonly LiveOrderView[];
  readonly venue: {
    readonly asOf: Date;
    readonly balances: readonly UserVenueBalance[];
    readonly positions: readonly UserVenuePosition[];
    readonly openOrders: readonly UserVenueOrder[];
    readonly fills: readonly UserVenueFill[];
  } | null;
  readonly venueError: string | null;
  readonly log: readonly LiveRunEvent[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const TEN_THOUSAND = parseAmount('10000');
const TWO = parseAmount('2');
const STOPPABLE: readonly LiveRunState[] = ['running', 'unknown'];

function uuid(raw: unknown, field: string): string {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!UUID_RE.test(v)) fail('quant.live_request_invalid', `${field} must be a uuid`, 400, { field });
  return v;
}

function address(raw: unknown, field: string): string {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!ADDRESS_RE.test(v)) fail('quant.live_request_invalid', `${field} must be a 0x address`, 400, { field });
  return v;
}

function seqOf(raw: unknown): number {
  const v = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isSafeInteger(v) || v < 1) fail('quant.live_request_invalid', 'seq must be a whole number from 1', 400, { field: 'seq' });
  return v;
}

function amountOf(raw: unknown, field: string, unset: LiveRunCode): Amount {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    fail(unset, `${field} is not set`, 422, { field });
  }
  if (typeof raw !== 'string') fail('quant.live_request_invalid', `${field} must be a decimal string`, 400, { field });
  let v: Amount;
  try {
    v = parseAmount(raw.trim());
  } catch {
    fail('quant.live_request_invalid', `${field} must be a decimal string`, 400, { field });
  }
  if (compare(v, ZERO) <= 0) fail('quant.live_request_invalid', `${field} must be more than zero`, 400, { field });
  return v;
}

function ownerPrincipal(userId: string, tier: Principal['tier']): Principal {
  return {
    sub: userId,
    userId,
    sid: `quant-live-supervisor:${userId}`,
    scopes: ['trade:read', 'trade:write'],
    tier,
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

function eligibility(tier: Principal['tier'], region: string): string | null {
  try {
    assertPlaceEligible({ tier, region });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'trading is not allowed';
  }
}

function eligibleOrFail(tier: Principal['tier'], region: string): void {
  const refusal = eligibility(tier, region);
  if (refusal) fail('quant.not_eligible', `${refusal}; nothing was stored`, 403);
}

/** So many people are looked at beside each other. */
const PEOPLE_AT_ONCE = 8;

export class LiveRuns {
  private readonly signers = new Map<string, { signer: CappedAgentSigner; marks: Map<string, Amount | null> }>();
  private readonly workers = new Set<string>();
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Whose runs are being looked at, or wait for it. */
  private readonly looking = new Set<string>();

  constructor(private readonly deps: LiveRunsDeps) {}

  private id(r: { userId: string; runId: string }) {
    return `${r.userId}:${r.runId}`;
  }

  private async locked<T>(r: { userId: string; runId: string }, f: () => Promise<T>): Promise<T> {
    const k = this.id(r);
    const before = this.locks.get(k) ?? Promise.resolve();
    const run = before.then(f, f);
    const settled = run.catch(() => undefined);
    this.locks.set(k, settled);
    try {
      return await run;
    } finally {
      if (this.locks.get(k) === settled) this.locks.delete(k);
    }
  }

  private sub(r: LiveRunRecord): UserVenueAccount {
    return { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
  }

  private seed(): string {
    const seed = this.deps.values.keySeed;
    if (seed === null) fail('quant.live_key_unset', 'the agent key secret is not set (owner value blank), so no run can be started', 422);
    return seed;
  }

  private async venue(): Promise<UserVenue> {
    return this.deps.door.venue();
  }

  private async log(r: LiveRunRecord, kind: string, detail: string) {
    await this.deps.store.log(r.userId, r.runId, this.deps.now(), kind, detail);
  }

  private async run(userId: string, runIdRaw: unknown): Promise<LiveRunRecord> {
    const runId = uuid(runIdRaw, 'runId');
    const r = await this.deps.store.find(userId, runId);
    if (!r) fail('quant.run_not_found', 'no live run with that id on this account', 404);
    return r;
  }

  async assertNotFrozen(r: Pick<LiveRunRecord, 'userId'>, action: string): Promise<void> {
    const freeze = this.deps.freeze;
    if (!freeze) fail('quant.freeze_unavailable', `the account freeze can't be read on this deployment, so ${action} is refused`, 503);
    let frozen: boolean;
    try {
      frozen = await freeze.frozen(r.userId);
    } catch (error) {
      if (error instanceof AccountFreezeUnavailable)
        fail('quant.freeze_unavailable', `the account freeze could not be read just now, so ${action} is refused; nothing changed`, 503);
      throw error;
    }
    if (frozen) {
      fail(
        'quant.account_frozen',
        `you froze this account, so INTAFACED takes no action for you: ${action} is refused and the run stays as it is. Your position stays in your own venue account, which only your wallet controls.`,
        423,
      );
    }
  }

  private async haltOf(userId: string, strategyId: string): Promise<HaltView | null> {
    const halts = this.deps.halts;
    if (!halts) return null;
    try {
      return await halts.haltOf(userId, strategyId);
    } catch {
      fail('quant.halt_unavailable', 'the risk desk’s halts could not be read just now, so nothing new is placed; nothing changed', 503);
    }
  }

  private async assertNotHalted(userId: string, strategyId: string, action: string): Promise<void> {
    const halt = await this.haltOf(userId, strategyId);
    if (halt) {
      fail(
        'quant.strategy_halted',
        `INTAFACED's risk desk halted this strategy (${halt.reason}), so ${action} is refused; a reduce-only exit (Liquidate) still passes. Your position stays in your own venue account.`,
        423,
        { haltReason: halt.reason, haltScope: halt.scope },
      );
    }
  }

  private async withHalt<T extends LiveRunView>(view: T, userId: string): Promise<T> {
    const halt = await this.haltOf(userId, view.strategyId).catch(() => null);
    return { ...view, halt: halt ? { reason: halt.reason, scope: halt.scope, haltedAt: halt.haltedAt } : null };
  }

  async start(principal: Principal, forwarded: Record<string, string>, req: Record<string, unknown>, region: string): Promise<LiveRunView> {
    const v = this.deps.values;
    eligibleOrFail(principal.tier, region);
    await this.assertNotFrozen({ userId: principal.userId }, 'a live start');
    if (!v.enabled) fail('quant.live_disabled', 'live strategies are switched off on this deployment; nothing was stored', 409);
    if (v.heartbeatMs === null) {
      fail(
        'quant.heartbeat_interval_unset',
        'the heartbeat interval a live run is watched by is not set (owner value blank), so no run starts',
        422,
      );
    }
    const signal = req.signal === undefined ? null : this.signalStart(req);
    const runId = uuid(req.runId, 'runId');
    const strategyId =
      typeof req.strategyId === 'string' && req.strategyId.trim()
        ? req.strategyId.trim()
        : fail('quant.live_request_invalid', 'strategyId is required', 400, { field: 'strategyId' });
    const strategyVersion = seqOf(req.strategyVersion);
    await this.assertNotHalted(principal.userId, strategyId, 'a new live run');
    const attemptsRaw =
      typeof req.restartAttempts === 'string'
        ? req.restartAttempts.trim()
        : typeof req.restartAttempts === 'number'
          ? String(req.restartAttempts)
          : '';
    if (attemptsRaw === '') {
      fail('quant.restart_attempts_unset', 'how many times the run may be restarted is not set, so it is not deployed', 422, {
        field: 'restartAttempts',
      });
    }
    if (!/^\d+$/.test(attemptsRaw) || Number(attemptsRaw) > 10) {
      fail('quant.restart_attempts_invalid', 'restart attempts must be a whole number from 0 to 10', 422, { field: 'restartAttempts' });
    }
    const restartAttempts = Number(attemptsRaw);
    if (req.statePolicy !== 'keep' && req.statePolicy !== 'drop') {
      fail('quant.state_policy_unset', 'whether a restart keeps or drops the strategy state is not set', 422, { field: 'statePolicy' });
    }
    const statePolicy = req.statePolicy;
    const cap = signal ? signal.limits.maxOpen : amountOf(req.cap, 'cap', 'quant.live_cap_unset');
    // An order by hand would pass by the limits of a run that trades on signals.
    const liveControl = signal === null && req.liveControl === true;
    const owner = address(req.owner, 'owner');
    const subAccount = address(req.subAccount, 'subAccount');
    const fund =
      req.fund === undefined || req.fund === null || (typeof req.fund === 'string' && req.fund.trim() === '')
        ? null
        : amountOf(req.fund, 'fund', 'quant.live_request_invalid');
    if (v.asset === null) fail('quant.live_cap_unset', 'the owner has published no asset a run cap is counted in', 422);
    const seed = this.seed();
    const fundKey = liveFundKey(strategyId, runId);
    const storedFund = await this.deps.door.stored(principal, fundKey);
    const storedMove = storedFund?.prepared.intent.kind === 'sub_account_transfer' ? storedFund.prepared.intent : null;
    const storedAmount = storedMove?.amount ?? null;
    if (storedFund && (storedAmount !== fund || storedMove?.subAccount.toLowerCase() !== subAccount)) {
      fail('quant.live_run_reused', `run ${runId} was started with another funding move; a new run needs a new id`, 409);
    }

    const existing = await this.deps.store.find(principal.userId, runId);
    if (existing) {
      if (
        existing.strategyId !== strategyId ||
        existing.strategyVersion !== strategyVersion ||
        existing.owner !== owner ||
        existing.subAccount !== subAccount ||
        existing.cap !== cap ||
        existing.restartAttempts !== restartAttempts ||
        existing.statePolicy !== statePolicy ||
        existing.liveControl !== liveControl ||
        (signal === null) !== existing.plan.length > 0 ||
        storedAmount !== fund
      ) {
        fail('quant.live_run_reused', `run ${runId} was started with other terms; a new run needs a new id`, 409);
      }
      if (signal) {
        // Its first try ended before it had the account for itself, and somebody can have opened something there since.
        if (this.deps.signals && existing.state === 'signing' && (await this.deps.signals.store.terms(existing)) === null)
          await this.assertNothingOpen(await this.venue(), existing, { ends: existing });
        await this.beginSignals(existing, signal);
      }
      return this.advance(principal, existing);
    }

    const version = signal ? { name: signal.name, blocks: [] } : await this.orderBlocks(forwarded, { strategyId, strategyVersion });
    const agentAddress = agentAddressFor(seed, principal.userId, runAgentId(runId, 0));
    // Nothing about an account is read or kept before its wallet is known to be this person's.
    if (signal)
      await this.deps.door.assertOwnerConnected(principal, owner, {
        kind: 'approve_agent',
        agentAddress,
        agentName: STRATEGY_AGENT,
        validUntil: null,
      });
    const plan: LiveRunPlanBlock[] = version.blocks.map((b) => ({ side: b.side, symbol: b.symbol, qty: parseAmount(b.qty) }));

    const venue = await this.venue();
    if (!hasSubAccountReads(venue)) fail('quant.live_sub_account_unknown', `${venue.venue.displayName} offers no sub-accounts`, 422);
    const listed = (await venue.subAccounts({ venueId: venue.venue.id, owner, subAccount: null }, subAccount)).value;
    if (!listed.some((s) => s.subAccount.toLowerCase() === subAccount)) {
      fail('quant.live_sub_account_unknown', `the venue lists no sub-account ${subAccount} under ${owner}`, 422);
    }
    if (signal) await this.assertNothingOpen(venue, { venueId: venue.venue.id, owner, subAccount });
    if (fund !== null && !storedFund) {
      await this.deps.door.prepare(
        principal,
        {
          owner,
          subAccount: null,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'sub_account_transfer',
            subAccount,
            direction: 'into_sub_account',
            asset: subAccountTransferAssetOf(venue.venue, v.asset),
            amount: fund,
            moveKey: fundKey,
          },
          actionKey: fundKey,
        },
        { liveRun: true },
      );
    }
    const now = this.deps.now();
    // The door looks at the wallet once more here. Only what it lets through takes the account.
    if (signal)
      await this.askPermission(
        principal,
        { strategyId, runId, owner, subAccount, agentAddress },
        { agentName: STRATEGY_AGENT, validUntil: agentValidUntil(now, venue.venue.agentValidityMaxMs) },
      );
    const stored = await this.deps.store.insertOnce({
      userId: principal.userId,
      runId,
      strategyId,
      strategyVersion,
      strategyName: version.name,
      venueId: venue.venue.id,
      region,
      owner,
      subAccount,
      agentAddress,
      asset: v.asset,
      cap,
      plan,
      restartAttempts,
      statePolicy,
      liveControl,
      state: 'signing',
      endReason: null,
      permission: 'signing',
      permissionUntil: null,
      permissionNo: 0,
      restarts: 0,
      nextSeq: 1,
      strategyState: { ticks: 0 },
      heartbeatAt: null,
      createdAt: now,
      startedAt: null,
      stoppedAt: null,
      stopSeq: null,
    });
    if (signal) await this.beginSignals(stored, signal);
    await this.log(
      stored,
      'deployed',
      `Deployed version ${strategyVersion}: restart attempts ${restartAttempts}, strategy state ${statePolicy === 'keep' ? 'kept' : 'dropped'} on a restart, manual control ${liveControl ? 'granted' : 'not granted'}${fund === null ? '' : `, ${formatAmount(fund)} ${v.asset} to move into the sub-account`}.`,
    );
    return this.advance(principal, stored);
  }

  /** A saved strategy that is a list of orders. */
  private async orderBlocks(
    forwarded: Record<string, string>,
    { strategyId, strategyVersion }: { readonly strategyId: string; readonly strategyVersion: number },
  ) {
    if (!this.deps.strategies) fail('quant.live_plan_unavailable', 'the strategy service is not connected on this deployment', 503);
    let version;
    try {
      version = await this.deps.strategies.version(forwarded, strategyId, strategyVersion);
    } catch (error) {
      if (error instanceof StrategySourceUnavailable)
        fail('quant.live_plan_unavailable', `the strategy could not be read just now (${error.message}); nothing was stored`, 503);
      throw error;
    }
    if (!version) fail('quant.studio_not_found', 'no saved strategy with that id and version on this account', 404);
    if (version.approvalRequired) {
      fail(
        'quant.approval_required',
        `version ${strategyVersion} needs a different member's approval before it can go live; nothing was stored`,
        409,
        { strategyVersion },
      );
    }
    if (version.signalRules || version.blocks.length === 0) {
      fail(
        'quant.live_plan_unsupported',
        'only a strategy of order blocks can run live in this build; this version trades by signal rules',
        422,
      );
    }
    return version;
  }

  private signalStart(req: Record<string, unknown>): SignalStart {
    if (!this.deps.signals?.isOn)
      fail('quant.signal_runs_off', 'strategies that trade by themselves are switched off here; nothing was stored', 409);
    const read = signalStartOf(req.signal);
    if ('problem' in read) fail('quant.live_request_invalid', read.problem, 400, { field: read.field });
    const most = this.deps.signals.largestOrder;
    if (most === null) fail('quant.signal_order_bound', 'the owner has published no largest order for a strategy, so none starts', 422);
    if (compare(read.limits.maxOrder, most) > 0)
      fail('quant.signal_order_bound', `the largest order a strategy may send here is ${formatAmount(most)}`, 422, {
        field: 'signal.limits.maxOrder',
      });
    return read;
  }

  /** `ends`: the start that is over when something is. Then the next one takes another account. */
  private async assertNothingOpen(
    venue: UserVenue,
    { venueId, owner, subAccount }: Pick<LiveRunRecord, 'venueId' | 'owner' | 'subAccount'>,
    { ends }: { readonly ends?: LiveRunRecord } = {},
  ): Promise<void> {
    const account = { venueId, owner, subAccount };
    // An order that rests there counts as well: it would open something beside what the run holds.
    const [positions, orders] = await Promise.all([venue.positions(account), venue.openOrders(account)]);
    if (orders.value.length === 0 && !positions.value.some((p) => compare(p.size, ZERO) > 0)) return;
    if (ends) await this.deps.store.move(ends.userId, ends.runId, ['signing'], { state: 'abandoned' });
    fail('quant.signal_account_in_use', 'something is still open on this account; nothing was started', 409);
  }

  /** Its terms and limits, and the account that is its own. Asked for again it changes nothing. */
  private async beginSignals(r: LiveRunRecord, { terms, limits, beside }: SignalStart): Promise<void> {
    if (!this.deps.signals) return;
    const { userId, runId, createdAt, venueId, subAccount } = r;
    const begun = await this.deps.signals.store.begin({ ...terms, userId, runId, createdAt }, limits, { venueId, subAccount, beside });
    if (begun === 'stored') return;
    if (begun === 'over') fail('quant.run_not_signing', `run ${r.runId} is over; nothing was started`, 409);
    if (begun === 'different') fail('quant.live_run_reused', `run ${r.runId} was started with other terms; a new run needs a new id`, 409);
    await this.deps.store.move(r.userId, r.runId, ['signing'], { state: 'abandoned' });
    if (begun === 'closing') fail(...COPY_STILL_CLOSING);
    if (typeof begun === 'object')
      fail('quant.test_already_runs', 'a run of this test stands already; nothing was started', 409, { runId: begun.stands });
    fail('quant.signal_account_in_use', 'something else still uses this account; nothing was started', 409);
  }

  private async advance(principal: Principal, start: LiveRunRecord): Promise<LiveRunView> {
    let r = start;
    let next: LiveRunView['next'] = null;
    const funded = await this.funding(principal, r);
    if (funded.run) r = funded.run;
    if (r.state === 'signing' && funded.next) {
      return { ...this.view(r, funded.next, await this.isTest()), funding: funded.funding };
    }
    if (r.state === 'signing') {
      const venue = await this.venue();
      const onVenue = (await venue.agents(this.sub(r))).value.some((x) => x.address.toLowerCase() === r.agentAddress);
      if (onVenue) {
        // Before it can trade, and before anybody else can have its account.
        if (await this.deps.signals?.store.terms(r)) await this.deps.signals?.beginsWith(r);
        const now = this.deps.now();
        const moved = await this.deps.store.move(r.userId, r.runId, ['signing'], {
          state: 'running',
          permission: 'active',
          permissionUntil: await this.permissionEnds(principal, r, venue),
          startedAt: now,
          heartbeatAt: now,
        });
        r = moved.run;
        if (moved.moved) {
          await this.log(r, 'started', 'Agent permission signed by your wallet; the run is live.');
          this.workers.add(this.id(r));
        }
      } else {
        const approveKey = liveApproveKey(r.strategyId, r.runId);
        const stored = await this.deps.door.stored(principal, approveKey);
        const isSignals = Boolean(await this.deps.signals?.store.terms(r));
        const said = stored?.lastOutcome;
        // The same permission can't be asked for twice, so a run whose permission was refused would wait for ever.
        if (isSignals && said?.definite && !said.accepted) {
          const ended = await this.deps.store.move(r.userId, r.runId, ['signing'], { state: 'abandoned' });
          if (ended.moved)
            await this.log(
              ended.run,
              'permission_refused',
              `The exchange did not take your permission: ${said.refusal.detail}. This run is over and sent nothing. Start it again.`,
            );
          return { ...this.view(ended.run, null, await this.isTest()), funding: funded.funding };
        }
        const validUntil = await this.permissionEnds(principal, r, venue);
        const answer = await this.askPermission(principal, r, {
          agentName: isSignals ? STRATEGY_AGENT : `algo-${r.runId.slice(0, 8)}`,
          validUntil,
        });
        next = { actionKey: answer.actionKey, prepared: answer.prepared, signed: answer.signed };
      }
    }
    return { ...this.view(r, next, await this.isTest()), funding: funded.funding };
  }

  /** When the permission it began with ends: as it was asked for. */
  private async permissionEnds(principal: Principal, r: LiveRunRecord, venue: UserVenue): Promise<Date> {
    const intent = (await this.deps.door.stored(principal, liveApproveKey(r.strategyId, r.runId)))?.prepared.intent;
    const until = intent?.kind === 'approve_agent' ? intent.validUntil : null;
    return until ?? agentValidUntil(r.createdAt, venue.venue.agentValidityMaxMs);
  }

  /** The same run goes on under its next permission, which replaces the one before it at the exchange. Its person signs it, and only near the end. */
  async renew(principal: Principal, runId: string, signed: PermissionSigned | null): Promise<PermissionAsked | null> {
    const r = await this.run(principal.userId, runId);
    await this.assertNotFrozen(r, 'a new permission');
    return this.locked(r, async () => {
      const run = await this.run(principal.userId, runId);
      const { renewals } = this;
      // One that was stopped trades no more. All a new permission is good for there is to close what its person told it to close, while that is open.
      const closes = run.state === 'stopped' && (await this.deps.signals?.store.terms(run))?.wantsFlat === true;
      const hasUse = STOPPABLE.includes(run.state) || (closes && (await (await this.venue()).positions(this.sub(run))).value.length > 0);
      if (!renewals || !hasUse || run.permission !== 'active')
        fail('quant.run_not_running', 'this run is over, so there is nothing to go on with', 409);
      return renewals.ask(principal, run, signed);
    });
  }

  private permissions: RunPermissions | null = null;
  private get renewals(): RunPermissions | null {
    const { door, store, signals, now } = this.deps;
    if (!signals) return null;
    const addressOf = ({ userId, runId }: LiveRunRecord, no: number) => agentAddressFor(this.seed(), userId, runAgentId(runId, no));
    return (this.permissions ??= new RunPermissions({ door, store, now, agentName: STRATEGY_AGENT, addressOf, refuse: fail }));
  }

  /** Asked for again under the same run, it is the same permission. */
  private async askPermission(
    principal: Principal,
    r: Pick<LiveRunRecord, 'strategyId' | 'runId' | 'owner' | 'subAccount' | 'agentAddress'>,
    { agentName, validUntil }: { readonly agentName: string; readonly validUntil: Date },
  ) {
    return this.deps.door.prepare(
      principal,
      {
        owner: r.owner,
        subAccount: r.subAccount,
        signer: { role: 'owner', address: r.owner },
        intent: { kind: 'approve_agent', agentAddress: r.agentAddress, agentName, validUntil },
        actionKey: liveApproveKey(r.strategyId, r.runId),
      },
      { liveRun: true },
    );
  }

  private async funding(
    principal: Principal,
    r: LiveRunRecord,
  ): Promise<{ funding: LiveRunFunding | null; next: LiveRunView['next']; run: LiveRunRecord | null }> {
    const key = liveFundKey(r.strategyId, r.runId);
    const stored = await this.deps.door.stored(principal, key);
    if (!stored || stored.prepared.intent.kind !== 'sub_account_transfer') return { funding: null, next: null, run: null };
    const intent = stored.prepared.intent;
    const base = { actionKey: key, asset: intent.asset, amount: intent.amount };
    // One that traded had its money. One that ended before that can have it on its way still, so the exchange is asked.
    if (r.state !== 'signing' && !neverBegan(r)) return { funding: { ...base, state: 'moved' }, next: null, run: null };
    if (!stored.signature) {
      if (r.state !== 'signing') return { funding: { ...base, state: 'refused' }, next: null, run: null };
      return { funding: { ...base, state: 'to_sign' }, next: { actionKey: key, prepared: stored.prepared, signed: false }, run: null };
    }
    const outcome = stored.lastOutcome;
    if (outcome?.definite && !outcome.accepted) {
      const moved = await this.deps.store.move(r.userId, r.runId, ['signing'], { state: 'abandoned' });
      if (moved.moved) {
        await this.log(moved.run, 'funding_refused', `The venue refused the funding move: ${outcome.refusal.detail}. Nothing ran.`);
      }
      return { funding: { ...base, state: 'refused' }, next: null, run: moved.run };
    }
    const answer = await this.deps.door.answerOfMove(principal, key);
    if (answer === 'refused') return this.funding(principal, r);
    if (answer === 'open')
      return {
        funding: { ...base, state: 'unknown' },
        next: r.state === 'signing' ? { actionKey: key, prepared: stored.prepared, signed: true } : null,
        run: null,
      };
    const events = await this.deps.store.events(r.userId, r.runId);
    if (!events.some((e) => e.kind === 'funded')) {
      await this.log(
        r,
        'funded',
        `Your wallet moved ${formatAmount(intent.amount)} ${intent.asset} into the sub-account; the venue lists the move.`,
      );
    }
    return { funding: { ...base, state: 'moved' }, next: null, run: null };
  }

  private async isTest(): Promise<boolean> {
    return isTestVenue((await this.venue()).venue);
  }

  /** `movesSeen`: of a run whose person was asked for just this much money, how many moves on its account that figure counts. */
  async submit(
    principal: Principal,
    runIdRaw: unknown,
    actionKey: unknown,
    signature: VenueSignature,
    movesSeen?: number,
  ): Promise<LiveRunView> {
    const r = await this.run(principal.userId, runIdRaw);
    const key = typeof actionKey === 'string' ? actionKey.trim() : '';
    if (key === liveFundKey(r.strategyId, r.runId)) return this.submitFunding(principal, { r, key, signature, movesSeen });
    if (key !== liveApproveKey(r.strategyId, r.runId))
      fail('quant.live_request_invalid', `${JSON.stringify(key)} is not this run's agent permission`, 404);
    if (r.state !== 'signing')
      fail('quant.run_not_signing', `run ${r.runId} is ${r.state}; its agent permission is no longer asked for`, 409);
    await this.assertNotFrozen(r, "signing this run's agent permission");
    await this.deps.door.submit(principal, key, signature, { liveRun: true, movesSeen });
    return this.advance(principal, (await this.deps.store.find(r.userId, r.runId))!);
  }

  private async submitFunding(
    principal: Principal,
    { r, key, signature, movesSeen }: { r: LiveRunRecord; key: string; signature: VenueSignature; movesSeen: number | undefined },
  ): Promise<LiveRunView> {
    if (r.state !== 'signing') fail('quant.run_not_signing', `run ${r.runId} is ${r.state}; its funding move is no longer asked for`, 409);
    await this.assertNotFrozen(r, "signing this run's funding move");
    try {
      await this.deps.door.submit(principal, key, signature, { liveRun: true, movesSeen });
    } catch (error) {
      if (!(error instanceof VenueRefusalError && error.refusal.code === 'venue_down')) throw error;
    }
    const view = await this.advance(principal, await this.run(r.userId, r.runId));
    if (view.funding?.state === 'refused') {
      fail('quant.live_fund_refused', 'the venue refused the funding move; the run is abandoned and nothing moved', 422);
    }
    return view;
  }

  async list(principal: Principal): Promise<readonly LiveRunView[]> {
    const test = await this.isTest();
    return Promise.all((await this.deps.store.listForUser(principal.userId)).map((r) => this.withHalt(this.view(r, null, test), r.userId)));
  }

  async get(principal: Principal, runIdRaw: unknown): Promise<LiveRunDetail> {
    let r = await this.run(principal.userId, runIdRaw);
    if (r.state === 'signing')
      return {
        ...(await this.advance(principal, r)),
        orders: [],
        venue: null,
        venueError: null,
        log: await this.deps.store.events(r.userId, r.runId),
      };
    if (r.permission === 'active' && !STOPPABLE.includes(r.state) && this.deps.freeze) {
      const frozen = await this.deps.freeze.frozen(r.userId).catch(() => null);
      if (frozen === true) r = await this.revokePermission(r);
    }
    const venue = await this.venue();
    const orders: LiveOrderView[] = [];
    for (const o of await this.deps.store.orders(r.userId, r.runId)) {
      let order: UserVenueOrder | null = null;
      const stored = await this.deps.door.stored(principal, o.actionKey);
      if (stored?.signature) {
        try {
          const read = await this.deps.door.orderByKey(principal, o.actionKey);
          order = read.order;
        } catch {
          order = null;
        }
      }
      orders.push({ ...o, order });
    }
    let snapshot: LiveRunDetail['venue'] = null;
    let venueError: string | null = null;
    try {
      const sub = this.sub(r);
      const since = r.startedAt ?? r.createdAt;
      const [balances, positions, open, fills] = await Promise.all([
        venue.balances(sub),
        venue.positions(sub),
        venue.openOrders(sub),
        venue.fills(sub, since),
      ]);
      snapshot = { asOf: positions.asOf, balances: balances.value, positions: positions.value, openOrders: open.value, fills: fills.value };
    } catch (error) {
      if (!(error instanceof VenueRefusalError)) throw error;
      venueError = `${venue.venue.displayName} could not be read just now: ${error.refusal.detail}`;
    }
    return {
      ...(await this.withHalt(this.view(r, null, isTestVenue(venue.venue)), r.userId)),
      funding: (await this.funding(principal, r)).funding,
      orders,
      venue: snapshot,
      venueError,
      log: await this.deps.store.events(r.userId, r.runId),
    };
  }

  private signerFor(r: LiveRunRecord, venue: UserVenue) {
    let s = this.signers.get(r.agentAddress);
    if (!s) {
      s = this.signerWithin(r, venue, this.deps.values.bounds);
      this.signers.set(r.agentAddress, s);
    }
    return s;
  }

  private signerWithin(r: LiveRunRecord, venue: UserVenue, bounds: AgentDrainBounds) {
    const key = agentKeyFor(this.seed(), r.userId, runAgentId(r.runId, r.permissionNo));
    if (key.address.toLowerCase() !== r.agentAddress) throw new Error(`the key of run ${r.runId} does not derive to its address`);
    const marks = new Map<string, Amount | null>();
    const look: AgentCapMarks = (asset) => {
      const m = marks.get(asset);
      return m === undefined || m === null ? { known: false } : { known: true, value: m };
    };
    return {
      signer: new CappedAgentSigner({
        sign: async (prepared: PreparedVenueAction): Promise<VenueSignature> => ({
          digest: prepared.digest,
          signature: await key.signTypedData(prepared.typedData as TypedDataDefinition),
          signedBy: key.address.toLowerCase(),
        }),
        venue,
        marks: look,
        priceMarks: look,
        bounds,
        pending: (account) => this.deps.door.pendingAgentActions(r.userId, account),
        now: this.deps.now,
      }),
      marks,
    };
  }

  private cap(r: LiveRunRecord): AgentCap {
    return {
      account: this.sub(r),
      agentAddress: r.agentAddress,
      asset: r.asset,
      cap: r.cap,
      validUntil: null,
      revokedAt: r.permission === 'revoked' ? (r.stoppedAt ?? this.deps.now()) : null,
    } as AgentCap;
  }

  private async mid(venue: UserVenue, symbol: string): Promise<Amount | null> {
    const book = (await venue.book(symbol, 1)).value;
    const bid = book.bids[0]?.price;
    const ask = book.asks[0]?.price;
    return bid !== undefined && ask !== undefined ? div(add(bid, ask), TWO, 'half-up') : null;
  }

  private async worstPrice(venue: UserVenue, symbol: string, side: 'buy' | 'sell'): Promise<Amount> {
    const bps = this.deps.values.bounds.worstPriceBps;
    if (bps === null)
      fail('quant.order_rejected', 'the worst price an order may name is not set (owner value blank), so nothing is sent', 422);
    const market = (await venue.markets(null)).value.find((m) => m.symbol === symbol);
    if (!market) fail('quant.order_rejected', `${venue.venue.displayName} lists no market ${symbol}`, 422);
    const mid = await this.mid(venue, symbol);
    if (mid === null)
      fail('quant.order_rejected', `${symbol} has no two-sided book just now, so no worst price can be set; nothing was sent`, 422);
    return side === 'buy'
      ? venueBoundPrice('buy', {
          moved: div(mul(mid, add(TEN_THOUSAND, bps), 'floor'), TEN_THOUSAND, 'floor'),
          reference: mid,
          tick: market.tickSize,
        })
      : venueBoundPrice('sell', {
          moved: div(mul(mid, sub(TEN_THOUSAND, bps), 'ceil'), TEN_THOUSAND, 'ceil'),
          reference: mid,
          tick: market.tickSize,
        });
  }

  private async place(
    principal: Principal,
    r: LiveRunRecord,
    o: Omit<LiveOrderRecord, 'userId' | 'runId' | 'state' | 'createdAt'>,
    states: readonly LiveRunState[],
  ): Promise<LiveOrderRecord> {
    const record: LiveOrderRecord = { ...o, userId: r.userId, runId: r.runId, state: 'admitted', createdAt: this.deps.now() };
    const admitted = await this.deps.store.admitOrder(record, states);
    if ('refused' in admitted) {
      if (admitted.refused === 'state')
        fail('quant.run_not_running', `run ${r.runId} is ${admitted.run.state}, so it places no order; nothing was sent`, 409);
      fail('quant.order_seq_invalid', `sequence ${o.seq} is not this run's next (${admitted.run.nextSeq}); nothing was sent`, 409, {
        nextSeq: admitted.run.nextSeq,
      });
    }
    let order: LiveOrderRecord;
    if ('existing' in admitted) {
      const e = admitted.existing;
      if (
        e.kind !== o.kind ||
        e.symbol !== o.symbol ||
        e.side !== o.side ||
        e.type !== o.type ||
        e.size !== o.size ||
        e.reduceOnly !== o.reduceOnly ||
        (o.type === 'limit' && e.price !== o.price)
      ) {
        fail('quant.order_reused', `sequence ${o.seq} was used for a different order; a new order takes the next number`, 409);
      }
      order = e;
      const stored = await this.deps.door.stored(principal, e.actionKey);
      if (stored?.signature) return this.readBackOrResend(principal, r, e, stored.signature);
      if (e.state === 'refused') fail('quant.order_rejected', `the order under sequence ${o.seq} was refused and is never sent again`, 409);
    } else order = admitted.admitted;

    const venue = await this.venue();
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      amount: order.size,
      price: order.price,
      timeInForce: order.type === 'market' || order.reduceOnly ? 'IOC' : 'GTC',
      reduceOnly: order.reduceOnly,
      clientOrderKey: order.actionKey,
      builderFee: null,
    };
    let prepared: PreparedVenueAction;
    try {
      prepared = (
        await this.deps.door.prepare(
          principal,
          { owner: r.owner, subAccount: r.subAccount, signer: { role: 'agent', address: r.agentAddress }, intent },
          { liveRun: true },
        )
      ).prepared;
    } catch (error) {
      await this.deps.store.setOrderState(r.userId, r.runId, order.seq, 'refused');
      throw this.named(error);
    }
    if (
      prepared.account.owner.toLowerCase() !== r.owner ||
      prepared.account.subAccount !== r.subAccount ||
      prepared.signer.role !== 'agent' ||
      prepared.signer.address.toLowerCase() !== r.agentAddress
    ) {
      throw new Error(`order ${order.actionKey} was prepared outside its run's sub-account; nothing is signed`);
    }
    const s = this.signerFor(r, venue);
    const base = (await venue.markets(null)).value.find((m) => m.symbol === order.symbol)?.baseAsset;
    if (base) s.marks.set(base, await this.mid(venue, order.symbol));
    let signature: VenueSignature;
    try {
      ({ signature } = await s.signer.sign(prepared, this.cap(r)));
    } catch (error) {
      await this.deps.door.abandon(principal, order.actionKey);
      await this.deps.store.setOrderState(r.userId, r.runId, order.seq, 'refused');
      if (error instanceof VenueRefusalError)
        fail(
          'quant.order_rejected',
          `the run's cap or the owner's bounds refuse this order: ${error.refusal.detail}; nothing was sent`,
          422,
          { capCode: error.refusal.code },
        );
      throw error;
    }
    const isOn = async () =>
      states.includes((await this.run(r.userId, r.runId)).state) && (await this.haltOf(r.userId, r.strategyId)) === null;
    const decision = order.reduceOnly ? undefined : await this.deps.door.byItself.decide(r.userId, switchOf(r), isOn);
    if (decision !== null) return this.send(principal, r, order, { signature, decision });
    await this.deps.door.withdrawUnsent(principal, order.actionKey);
    await this.deps.door.abandon(principal, order.actionKey);
    await this.deps.store.setOrderState(r.userId, r.runId, order.seq, 'refused');
    return fail('quant.run_not_running', `run ${r.runId} was stopped before this order left; nothing was sent`, 409);
  }

  /** `decision`: of an opening that is signed for the first time. */
  private async send(
    principal: Principal,
    r: LiveRunRecord,
    order: LiveOrderRecord,
    { signature, decision }: { readonly signature: VenueSignature; readonly decision?: Decision },
  ): Promise<LiveOrderRecord> {
    let outcome;
    try {
      outcome = (
        await this.deps.door.submit(principal, order.actionKey, signature, { liveRun: true, ...(decision && { sentBy: decision }) })
      ).outcome;
    } catch (error) {
      if (error instanceof VenueRefusalError && error.refusal.code === 'venue_down') {
        await this.deps.store.setOrderState(r.userId, r.runId, order.seq, 'unknown');
        return { ...order, state: 'unknown' };
      }
      throw this.named(error);
    }
    const cloid = (await this.deps.door.stored(principal, order.actionKey))?.prepared.venueClientOrderId ?? null;
    if (outcome.definite && cloid) this.signers.get(r.agentAddress)?.signer.settle(cloid);
    const state = outcome.definite ? (outcome.accepted ? 'accepted' : 'refused') : 'unknown';
    await this.deps.store.setOrderState(r.userId, r.runId, order.seq, state);
    if (outcome.definite && !outcome.accepted)
      fail('quant.order_rejected', refusedWords('the venue', 'the order', outcome.refusal), 422, { venueCode: outcome.refusal.code });
    return { ...order, state };
  }

  private async readBackOrResend(
    principal: Principal,
    r: LiveRunRecord,
    o: LiveOrderRecord,
    signature: VenueSignature,
  ): Promise<LiveOrderRecord> {
    const read = await this.deps.door.orderByKey(principal, o.actionKey);
    if (read.state === 'accepted' || read.state === 'refused') {
      const state = read.state;
      await this.deps.store.setOrderState(r.userId, r.runId, o.seq, state);
      if (read.venueClientOrderId) this.signers.get(r.agentAddress)?.signer.settle(read.venueClientOrderId);
      if (state === 'refused') fail('quant.order_rejected', `the venue refused the order under sequence ${o.seq}`, 422);
      return { ...o, state };
    }
    return this.send(principal, r, o, { signature });
  }

  private named(error: unknown): unknown {
    if (error instanceof VenueRefusalError && error.refusal.code !== 'venue_down') {
      return new LiveRunError('quant.order_rejected', `the venue refused the order: ${error.refusal.detail}`, 422, {
        venueCode: error.refusal.code,
      });
    }
    return error;
  }

  async manualOrder(
    principal: Principal,
    runIdRaw: unknown,
    req: Record<string, unknown>,
  ): Promise<{ run: LiveRunView; order: LiveOrderRecord }> {
    const r0 = await this.run(principal.userId, runIdRaw);
    if (!r0.liveControl) {
      fail(
        'quant.permission_denied',
        'this run was deployed without the live-control grant, so it takes no manual order; nothing was sent',
        403,
      );
    }
    const seq = seqOf(req.seq);
    const side =
      req.side === 'buy' || req.side === 'sell'
        ? req.side
        : fail('quant.live_request_invalid', 'side is buy or sell', 400, { field: 'side' });
    const type =
      req.type === 'market' || req.type === 'limit'
        ? req.type
        : fail('quant.live_request_invalid', 'type is market or limit', 400, { field: 'type' });
    const symbol =
      typeof req.symbol === 'string' && req.symbol.trim()
        ? req.symbol.trim()
        : fail('quant.live_request_invalid', 'symbol is required', 400, { field: 'symbol' });
    const size = amountOf(req.size, 'size', 'quant.live_request_invalid');
    await this.assertNotFrozen(r0, 'a manual order');
    await this.assertNotHalted(r0.userId, r0.strategyId, 'a new order');
    return this.locked(r0, async () => {
      const r = (await this.deps.store.find(r0.userId, r0.runId))!;
      const venue = await this.venue();
      const earlier = (await this.deps.store.orders(r.userId, r.runId)).find((o) => o.seq === seq);
      const price =
        type === 'limit'
          ? amountOf(req.price, 'price', 'quant.live_request_invalid')
          : (earlier?.price ?? (await this.worstPrice(venue, symbol, side)));
      const order = await this.place(
        principal,
        r,
        { seq, actionKey: liveOrderKey(r.runId, seq), kind: 'manual', block: null, symbol, side, type, size, price, reduceOnly: false },
        ['running'],
      );
      if (!earlier)
        await this.log(
          r,
          'manual_order',
          `Manual ${type} ${side} ${formatAmount(size)} ${symbol}${type === 'limit' ? ` at ${formatAmount(price)}` : ''} under sequence ${seq}: ${order.state}.`,
        );
      return { run: this.view((await this.deps.store.find(r.userId, r.runId))!, null, isTestVenue(venue.venue)), order };
    });
  }

  private async cancelOpen(principal: Principal, r: LiveRunRecord, press: string): Promise<number> {
    const venue = await this.venue();
    const open = (await venue.openOrders(this.sub(r))).value;
    const ours = new Map<string, LiveOrderRecord>();
    for (const o of await this.deps.store.orders(r.userId, r.runId)) {
      const cloid = (await this.deps.door.stored(principal, o.actionKey))?.prepared.venueClientOrderId;
      if (cloid) ours.set(cloid.toLowerCase(), o);
    }
    let cancelled = 0;
    for (const v of open) {
      const o = v.venueClientOrderId ? ours.get(v.venueClientOrderId.toLowerCase()) : undefined;
      if (!o) continue;
      const actionKey = `${press}:${o.seq}`;
      const prepared = (
        await this.deps.door.prepare(
          principal,
          {
            owner: r.owner,
            subAccount: r.subAccount,
            signer: { role: 'agent', address: r.agentAddress },
            intent: { kind: 'cancel_order', symbol: o.symbol, clientOrderKey: o.actionKey },
            actionKey,
            removesStop: true,
          },
          { liveRun: true },
        )
      ).prepared;
      const stored = await this.deps.door.stored(principal, actionKey);
      const signature = stored?.signature ?? (await this.signerFor(r, venue).signer.sign(prepared, this.cap(r))).signature;
      const sent = await this.deps.door.submit(principal, actionKey, signature, { liveRun: true });
      if (!sent.outcome.definite)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'venue_down', detail: 'the cancel was sent and its answer was lost' });
      cancelled += 1;
    }
    return cancelled;
  }

  async stop(principal: Principal, runIdRaw: unknown, req: Record<string, unknown>): Promise<LiveRunView> {
    const r0 = await this.run(principal.userId, runIdRaw);
    const seq = seqOf(req.seq);
    if (await this.deps.signals?.store.terms(r0)) {
      await this.endsStart(r0);
      // Read once more: a start can have begun to trade in just that moment.
      const now = await this.run(r0.userId, r0.runId);
      if (STOPPABLE.includes(now.state)) await this.deps.signals?.stop(now, 'user_stop', req.positions !== 'keep');
      return this.view(await this.run(r0.userId, r0.runId), null, await this.isTest());
    }
    await turnAway(this.deps.door.byItself, r0);
    return this.locked(r0, async () => {
      const r = (await this.deps.store.find(r0.userId, r0.runId))!;
      if (!STOPPABLE.includes(r.state)) return this.view(r, null, await this.isTest());
      try {
        const n = await this.cancelOpen(principal, r, liveStopKey(r.runId, seq));
        this.workers.delete(this.id(r));
        const moved = await this.endsBlocks(r, { state: 'stopped', endReason: 'user_stop', stopSeq: seq });
        if (moved.moved)
          await this.log(moved.run, 'stopped', `Stopped by you: ${n} open order${n === 1 ? '' : 's'} cancelled; the position is kept.`);
        return this.view(moved.run, null, await this.isTest());
      } catch (error) {
        if (error instanceof VenueRefusalError)
          fail(
            'quant.stop_unavailable',
            `the venue could not be reached to cancel the open orders (${error.refusal.detail}); the run is as it was`,
            503,
          );
        throw error;
      }
    });
  }

  /** The runs of this person that may trade, or that wait for a signature to, as they are written down right now. Nothing else is asked. */
  async going(principal: Principal): Promise<readonly string[]> {
    const runs = await this.deps.store.listForUser(principal.userId);
    return runs.filter(({ state }) => state === 'signing' || STOPPABLE.includes(state)).map(({ runId }) => runId);
  }

  /**
   * One that waits for a signature trades nothing yet, so it just ends. From then on nothing is signed for it (`assertMayTouch`), and what was signed
   * before can still arrive: `leftOf` tells it until that is settled and gone.
   */
  private async endsStart({ userId, runId, state }: LiveRunRecord): Promise<void> {
    if (state !== 'signing') return;
    await this.deps.store.move(userId, runId, ['signing'], {
      state: 'ended',
      endReason: 'user_stop',
      permission: 'revoked',
      stoppedAt: this.deps.now(),
    });
  }

  /** What the starts of this person left that ended before they traded. */
  async leftOf(principal: Principal, runs: readonly LiveRunRecord[]): Promise<ReadonlyMap<string, StartLeft>> {
    // A start that ended halfway asked for nothing, and nothing can be brought back by its name. So it tells of nothing, and hides nothing either.
    const begun = await this.deps.signals?.store.begun(principal.userId);
    const real = runs.filter((r) => r.plan.length > 0 || begun?.has(r.runId));
    return startsLeft({ door: this.deps.door, principal }, real, (runId, error) => this.unsaid(runId, error));
  }

  /** Every run of this person as it stands. `closes`: stop them all first, and close what they hold. Null: change nothing. */
  async all(principal: Principal, stops: { readonly closes: boolean } | null, only?: string): Promise<readonly RunNow[]> {
    const before = await this.deps.store.listForUser(principal.userId);
    const justEnded = new Set(before.filter(({ state }) => state === 'signing').map(({ runId }) => runId));
    // One that traded and is over is looked at for what may still stand on its account, and there the newest speaks for all before it.
    const mattering = (runs: readonly LiveRunRecord[], left: ReadonlyMap<string, StartLeft> | null) => {
      const seen = new Set<string>();
      const matters = runs.filter((r) => {
        if (neverBegan(r)) return left !== null && (justEnded.has(r.runId) || left.has(r.runId));
        if (r.state === 'flat') return false;
        const isFirst = !seen.has(r.subAccount);
        seen.add(r.subAccount);
        return (r.state !== 'stopped' && r.state !== 'ended') || isFirst;
      });
      return matters.filter((r) => only === undefined || r.runId === only);
    };
    const unsaid = new Set<string>();
    // All of them are stopped before anything is asked about any of them: what one of them left at an exchange that gives no answer keeps no other one
    // trading. And whatever is signed for a start is either there by then or never goes.
    if (stops)
      await Promise.all(
        mattering(before, null).map((r) =>
          this.stopsOne(principal, r, stops).catch((error: unknown) => {
            unsaid.add(r.runId);
            this.unsaid(r.runId, error);
          }),
        ),
      );
    const runs = stops ? await this.deps.store.listForUser(principal.userId) : before;
    const left = await this.leftOf(principal, runs);
    return Promise.all(
      mattering(runs, left).map((r) => this.oneOfAll(r, { left: left.get(r.runId) ?? null, isSaid: !unsaid.has(r.runId) })),
    );
  }

  /** This writes some lines and waits for nobody. A run that is sending right now looks at them before anything leaves. */
  private async stopsOne(principal: Principal, r: LiveRunRecord, { closes }: { readonly closes: boolean }): Promise<void> {
    const { userId, runId } = r;
    const signals = (await this.isSignals(r)) ? this.deps.signals : null;
    await this.endsStart(r);
    // Read once more: a start can have begun to trade in just that moment.
    const now = await this.run(userId, runId);
    if (STOPPABLE.includes(now.state)) {
      if (signals) await signals.stop(now, 'user_stop', closes);
      else await this.stop(principal, runId, { seq: 1 });
    }
    // Whatever is open, or fills later, is closed also when nobody can say now what that is.
    if (closes && signals && (await this.run(userId, runId)).state === 'stopped') await signals.store.wantFlat(r, true);
    // Also for one that is over: an earlier press may have ended before this was written.
    await this.deps.door.byItself.off(userId, switchOf(r));
  }

  private async oneOfAll(
    r: LiveRunRecord,
    { left, isSaid }: { readonly left: StartLeft | null; readonly isSaid: boolean },
  ): Promise<RunNow> {
    const { signals } = this.deps;
    const { userId, runId } = r;
    // What lies there or stands there for it couldn't be read. Then nobody knows that nothing is left, and nobody says so.
    const isUnread = left !== null && isLeftUnread(left);
    let isCertain = isSaid && !isUnread;
    let now = r;
    let wantsFlat = false;
    const isSignals = signals !== null && signals !== undefined && (await signals.store.terms(r)) !== null;
    try {
      now = await this.run(userId, runId);
      wantsFlat = isSignals && now.state === 'stopped' && (await signals.store.terms(now))?.wantsFlat === true;
    } catch (error) {
      isCertain = false;
      this.unsaid(runId, error);
    }
    const isOver = !STOPPABLE.includes(now.state) && now.state !== 'signing';
    // Asked before what is open: whatever has its answer by then is seen there.
    const isOnItsWay = isOver && (left?.arrives != null || (await this.isOnItsWay(now)));
    let open: RunNow['open'] = null;
    try {
      // It opened nothing. What is open on its account is of whoever has that since, and is told there.
      open = neverBegan(now) ? [] : signals ? await signals.holds(now) : null;
    } catch (error) {
      this.unsaid(runId, error);
    }
    const may = holdsPermission(now, this.deps.now());
    const isClosing = wantsFlat && may && (isOnItsWay || open === null || open.length > 0);
    const [trades, needsThem] = [!isOver || isOnItsWay, isOver && !may && (open?.length ?? 0) > 0];
    const isLeft = isClosing || needsThem || isUnread || (isSignals && isOver && open === null);
    return { runId, name: r.strategyName, state: now.state, trades, isOnItsWay, isCertain, isClosing, open, needsThem, isLeft, left };
  }

  /** Whether an opening of a run that is over had left before that, and may still fill. What can't be read may. */
  async isOnItsWay({ userId, runId }: Pick<LiveRunRecord, 'userId' | 'runId'>): Promise<boolean> {
    try {
      const signed = await this.deps.door.byItself.left(userId);
      if (signed.some(({ sender, id }) => sender === 'strategy' && id === runId)) return true;
      const left = (await this.deps.store.orders(userId, runId)).filter((one) => !one.reduceOnly && one.state === 'unknown');
      const may = await Promise.all(left.map((one) => mayStillLand(this.deps.door, userId, one.actionKey)));
      return may.includes(true);
    } catch (error) {
      this.unsaid(runId, error);
      return true;
    }
  }

  private unsaid(runId: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(logLine({ level: 'warn', msg: 'trade.quant_live.stop_all', runId, message }));
  }

  async liquidate(
    principal: Principal,
    runIdRaw: unknown,
    req: Record<string, unknown>,
  ): Promise<{ run: LiveRunView; orders: readonly LiveOrderRecord[] }> {
    const r0 = await this.run(principal.userId, runIdRaw);
    const seq = seqOf(req.seq);
    await this.assertNotFrozen(r0, 'a liquidation');
    const { signals } = this.deps;
    const isSignals = signals && (await signals.store.terms(r0)) !== null;
    if (isSignals && r0.state !== 'flat' && r0.state !== 'signing' && r0.state !== 'abandoned') {
      // The ticks close it and go on until it is flat, so a second press sends nothing of its own.
      if (!(await signals.stop(r0, 'liquidated', true))) await signals.store.wantFlat(r0, true);
      const run = await this.run(r0.userId, r0.runId);
      return { run: this.view(run, null, await this.isTest()), orders: await this.deps.store.orders(r0.userId, r0.runId) };
    }
    if (STOPPABLE.includes(r0.state)) await turnAway(this.deps.door.byItself, r0);
    return this.locked(r0, async () => {
      let r = (await this.deps.store.find(r0.userId, r0.runId))!;
      if (r.state === 'flat')
        return {
          run: this.view(r, null, await this.isTest()),
          orders: (await this.deps.store.orders(r.userId, r.runId)).filter((o) => o.kind === 'liquidate'),
        };
      if (r.state === 'signing' || r.state === 'abandoned')
        fail('quant.run_not_running', `run ${r.runId} never ran, so there is nothing to liquidate`, 409);
      const venue = await this.venue();
      if (STOPPABLE.includes(r.state)) {
        try {
          const n = await this.cancelOpen(principal, r, liveStopKey(r.runId, seq));
          this.workers.delete(this.id(r));
          const moved = await this.endsBlocks(r, { state: 'stopped', endReason: 'user_stop', stopSeq: seq });
          r = moved.run;
          if (moved.moved) await this.log(r, 'stopped', `Stopped to liquidate: ${n} open order${n === 1 ? '' : 's'} cancelled.`);
        } catch (error) {
          if (error instanceof VenueRefusalError)
            fail('quant.stop_unavailable', `the venue could not be reached (${error.refusal.detail}); the run is as it was`, 503);
          throw error;
        }
      }
      const done = (await this.deps.store.orders(r.userId, r.runId)).filter((o) => o.kind === 'liquidate');
      const positions = (await venue.positions(this.sub(r))).value.filter((p) => compare(p.size, ZERO) > 0);
      if (positions.length === 0 && done.length === 0)
        fail('quant.nothing_to_liquidate', 'the venue shows no open position on this run’s sub-account; nothing was sent', 409);
      const sent: LiveOrderRecord[] = [...done];
      let n = r.nextSeq;
      for (const p of positions) {
        const side = p.side === 'long' ? 'sell' : 'buy';
        const already = done.find((o) => o.symbol === p.symbol);
        if (already) {
          const stored = await this.deps.door.stored(principal, already.actionKey);
          if (stored?.signature) await this.readBackOrResend(principal, r, already, stored.signature);
          continue;
        }
        const price = await this.worstPrice(venue, p.symbol, side);
        const o = await this.place(
          principal,
          r,
          {
            seq: n,
            actionKey: liveLiquidateKey(r.runId, n),
            kind: 'liquidate',
            block: null,
            symbol: p.symbol,
            side,
            type: 'market',
            size: p.size,
            price,
            reduceOnly: true,
          },
          ['stopped', 'ended'],
        );
        sent.push(o);
        await this.log(
          r,
          'liquidate',
          `Liquidation: one reduce-only ${side} of ${formatAmount(p.size)} ${p.symbol} under sequence ${n}: ${o.state}.`,
        );
        n += 1;
        r = (await this.deps.store.find(r.userId, r.runId))!;
      }
      const left = (await venue.positions(this.sub(r))).value.filter((p) => compare(p.size, ZERO) > 0);
      if (left.length === 0) {
        const moved = await this.deps.store.move(r.userId, r.runId, ['stopped', 'ended'], { state: 'flat', endReason: 'liquidated' });
        r = moved.run;
        if (moved.moved) await this.log(r, 'flat', 'The venue shows no position: the run is flat.');
      }
      return { run: this.view(r, null, isTestVenue(venue.venue)), orders: sent };
    });
  }

  /** The end of a run of saved orders. One that trades on signals ends in `SignalRuns.stop`. Both go through the same door. */
  private endsBlocks(
    r: LiveRunRecord,
    end: { readonly state: 'stopped' | 'ended'; readonly endReason: LiveRunEndReason; readonly stopSeq?: number },
  ) {
    const { door, store, now } = this.deps;
    return ends(door.byItself, r, () => store.move(r.userId, r.runId, STOPPABLE, { ...end, stoppedAt: now() }));
  }

  private async revokePermission(r: LiveRunRecord): Promise<LiveRunRecord> {
    const moved = await this.deps.store.move(r.userId, r.runId, [r.state], { permission: 'revoked' });
    this.signers.delete(r.agentAddress);
    if (moved.moved && r.permission !== 'revoked') {
      await this.log(
        moved.run,
        'permission_revoked',
        'The account freeze revoked this run’s agent permission: INTAFACED’s key for it signs nothing more. Your wallet must sign a new permission after you unfreeze.',
      );
    }
    return moved.run;
  }

  async killProcess(principal: Principal, runIdRaw: unknown): Promise<LiveRunView> {
    const r = await this.run(principal.userId, runIdRaw);
    if (!this.deps.values.testControls || !(await this.isTest()))
      fail('quant.live_test_only', 'a process is ended on purpose only on a dev or test deployment with a TEST venue', 404);
    this.workers.delete(this.id(r));
    return this.view(r, null, true);
  }

  async tick(): Promise<void> {
    const frozen = new Map<string, boolean | null>();
    const tiers = new Map<string, Principal['tier'] | null>();
    await this.besideEachOther(await this.deps.store.listActive(), 'tick_failed', async (r) => {
      await this.locked(r, async () => {
        const run = await this.deps.store.find(r.userId, r.runId);
        if (!run || !STOPPABLE.includes(run.state)) return;
        if (!frozen.has(run.userId))
          frozen.set(run.userId, this.deps.freeze ? await this.deps.freeze.frozen(run.userId).catch(() => null) : null);
        const isFrozen = frozen.get(run.userId);
        if (isFrozen === true) return this.freezeStop(run);
        if (isFrozen !== false)
          return this.held(
            run,
            'freeze_unread',
            'The account freeze could not be read, so the run places no order and restarts nothing until it can.',
          );
        if (!tiers.has(run.userId))
          tiers.set(run.userId, this.deps.liveTier ? await this.deps.liveTier(run.userId).catch(() => null) : null);
        const tier = tiers.get(run.userId) ?? null;
        if (tier === null)
          return this.held(
            run,
            'tier_unread',
            'Your verification level could not be read, so the run places no order and restarts nothing until it can.',
          );
        const refusal = eligibility(tier, run.region);
        if (refusal)
          return this.heldFromOpening(run, tier, {
            kind: 'not_eligible',
            message: `${refusal}: the run places no order and restarts nothing while it stands.`,
          });
        let halt: HaltView | null;
        try {
          halt = this.deps.halts ? await this.deps.halts.haltOf(run.userId, run.strategyId) : null;
        } catch {
          return this.heldFromOpening(run, tier, {
            kind: 'halt_unread',
            message: 'The risk desk’s halts could not be read, so the run places no order until they can.',
          });
        }
        if (halt)
          return this.heldFromOpening(run, tier, {
            kind: 'halted',
            message: `Halted by INTAFACED's risk desk (${halt.reason}): the run places no new order. Liquidate, a reduce-only exit, still passes.`,
          });
        if (this.heldFor.get(this.id(run)) === 'halted')
          await this.log(run, 'halt_lifted', 'The risk desk restored this strategy: the run trades again.');
        this.heldFor.delete(this.id(run));
        if (await this.isSignals(run)) return await this.stepSignals(run, tier, true);
        if (this.workers.has(this.id(run)) && run.state === 'running') return this.step(run, tier);
        return this.recover(run, tier);
      });
    });
    await this.finishStopped();
  }

  /**
   * The runs of one person one after the other, and people beside each other. Whoever is still being looked at is left out until that is over: an account
   * that doesn't answer holds up what else its person has, and nobody else.
   */
  private async besideEachOther<T extends Pick<LiveRunRecord, 'userId' | 'runId'>>(
    all: readonly T[],
    failed: string,
    look: (one: T) => Promise<void>,
  ): Promise<void> {
    const people = new Map<string, T[]>();
    for (const one of all) if (!this.looking.has(one.userId)) people.set(one.userId, [...(people.get(one.userId) ?? []), one]);
    for (const userId of people.keys()) this.looking.add(userId);
    const left = people.entries();
    const worker = async () => {
      for (const [userId, runs] of left) {
        for (const one of runs)
          await look(one).catch((error: unknown) => {
            process.stderr.write(
              logLine({
                level: 'warn',
                msg: `trade.quant_live.${failed}`,
                runId: one.runId,
                message: error instanceof Error ? error.message : String(error),
              }),
            );
          });
        this.looking.delete(userId);
      }
    };
    await Promise.all(Array.from({ length: PEOPLE_AT_ONCE }, worker));
  }

  /** A permission that its person signed counts from the moment the exchange has it, also when nobody asks about it again. */
  private async stepSignals(r: LiveRunRecord, tier: Principal['tier'], mayOpen: boolean): Promise<void> {
    const { renewals } = this;
    const person = ownerPrincipal(r.userId, tier);
    const newest = (isPermissionEnding(r, this.deps.now()) && (await renewals?.taken(person, r))) || r;
    const run = (await renewals?.still(person, newest)) ?? newest;
    await this.deps.signals?.step(run, await this.hands(run, tier, mayOpen));
  }

  private readonly signalRuns = new Map<string, boolean>();

  /** What a run is never changes, so it is read once. */
  private async isSignals(r: LiveRunRecord): Promise<boolean> {
    const { signals } = this.deps;
    if (!signals) return r.plan.length === 0;
    const id = this.id(r);
    const known = this.signalRuns.get(id) ?? (await signals.store.terms(r)) !== null;
    this.signalRuns.set(id, known);
    return known;
  }

  /** It may open nothing. A run that trades on signals still closes at its limits, which only makes it hold less. */
  private async heldFromOpening(
    r: LiveRunRecord,
    tier: Principal['tier'],
    { kind, message }: { kind: string; message: string },
  ): Promise<void> {
    await this.held(r, kind, message);
    if (this.deps.signals && (await this.isSignals(r))) await this.stepSignals(r, tier, false);
  }

  private async hands(r: LiveRunRecord, tier: Principal['tier'], mayOpen: boolean): Promise<RunHands> {
    const venue = await this.venue();
    return {
      principal: ownerPrincipal(r.userId, tier),
      mayOpen,
      sign: async (prepared) => {
        const { intent } = prepared;
        const order = intent.kind === 'place_orders' ? intent.orders[0] : intent.kind === 'place_order' ? intent : undefined;
        if (!order) throw new Error(`a run signs its orders and nothing else, and this is ${intent.kind}`);
        // What closes a position is as large as the position, also when that grew past the largest order.
        const most = order.reduceOnly ? mul(order.amount, order.price, 'ceil') : (this.deps.signals?.largestOrder ?? null);
        const { worstPriceBps } = this.deps.values.bounds;
        const { signer, marks } = this.signerWithin(r, venue, { worstPriceBps, maxOrderNotional: most, markets: [order.symbol] });
        const market = (await venue.markets(null)).value.find((m) => m.symbol === order.symbol);
        if (market) marks.set(market.baseAsset, await this.mid(venue, market.symbol));
        const open = (await this.deps.signals?.store.limits(r, this.deps.now()))?.limits.maxOpen ?? r.cap;
        return (await signer.sign(prepared, { ...this.cap(r), cap: open })).signature;
      },
    };
  }

  /** What was stopped goes on until nothing of it is open. A halt or a lost level holds back no close, a freeze does: then its stop stands. */
  private async finishStopped(): Promise<void> {
    const { signals } = this.deps;
    if (!signals) return;
    await this.besideEachOther(await signals.store.unfinished(), 'finish_failed', (key) => this.finishOne(key));
    await signals.givePlacesBack().catch((error: unknown) => {
      process.stderr.write(
        logLine({ level: 'warn', msg: 'trade.quant_live.places_kept', message: error instanceof Error ? error.message : String(error) }),
      );
    });
  }

  /** The next look at one that was stopped, without waiting for its turn. */
  async finishOne({ userId, runId }: Pick<LiveRunRecord, 'userId' | 'runId'>): Promise<void> {
    const { freeze, liveTier } = this.deps;
    await this.locked({ userId, runId }, async () => {
      let run = await this.deps.store.find(userId, runId);
      if (!run || run.state !== 'stopped' || !freeze || !liveTier) return;
      // A freeze takes its permission, also where the word of it never came here. Without one it sends nothing new: it only hears what became of its
      // orders and lets its account go, so its person can close there.
      if (holdsPermission(run, this.deps.now()) && (await freeze.frozen(run.userId))) run = await this.revokePermission(run);
      await this.stepSignals(run, await liveTier(run.userId), false);
    });
  }

  private readonly heldFor = new Map<string, string>();

  private async held(r: LiveRunRecord, kind: string, message: string): Promise<void> {
    if (this.workers.has(this.id(r)) && r.state === 'running')
      await this.deps.store.beat(r.userId, r.runId, this.deps.now(), r.strategyState);
    if (this.heldFor.get(this.id(r)) === kind) return;
    this.heldFor.set(this.id(r), kind);
    await this.log(r, kind, message);
  }

  private async freezeStop(r: LiveRunRecord): Promise<void> {
    this.workers.delete(this.id(r));
    // It has nothing at the exchange but its stop, which stays. So nothing is waited for: a freeze that is lifted again starts nobody's strategy.
    if (this.deps.signals && (await this.isSignals(r))) {
      this.heldFor.delete(this.id(r));
      await this.deps.signals.stop(r, 'account_frozen', false);
      return void (await this.revokePermission(await this.run(r.userId, r.runId)));
    }
    await turnAway(this.deps.door.byItself, r);
    let n: number;
    try {
      n = await this.cancelOpen(ownerPrincipal(r.userId, 'none'), r, `algo:stop:${r.runId}:freeze`);
    } catch (error) {
      if (!(error instanceof VenueRefusalError)) throw error;
      await this.held(
        r,
        'freeze_cancel_pending',
        `The account freeze is on, but the venue could not be reached to cancel the run's open orders (${error.refusal.detail}); they are cancelled as soon as it answers. No new order is placed.`,
      );
      return;
    }
    this.heldFor.delete(this.id(r));
    const moved = await this.endsBlocks(r, { state: 'stopped', endReason: 'account_frozen' });
    if (moved.moved)
      await this.log(
        moved.run,
        'stopped',
        `Stopped by the account freeze: ${n} open order${n === 1 ? '' : 's'} cancelled; the position is kept.`,
      );
    await this.revokePermission(moved.run);
  }

  /**
   * Every run of this person ends, whatever else fails and whoever holds a lock: the look that holds it can be about to send. A run of saved orders
   * has orders at the exchange that are taken back first, so it waits for its turn, and what it was about to send is turned away until then.
   */
  async applySelfFreeze(userId: string, since: Date | null = null): Promise<{ readonly runs: number }> {
    const all = await this.deps.store.listForUser(userId);
    // The word can come late. What its person started after they lifted it is none of its business. While it isn't lifted, or nobody can say, all of them are.
    const isOver = since !== null && all.some((r) => r.createdAt > since) && (await this.isLifted(userId));
    const runs = isOver ? all.filter((r) => r.createdAt <= since) : all;
    const each = await Promise.allSettled(runs.map((r) => this.freezeRun(r)));
    const [failed] = each.filter((one) => one.status === 'rejected');
    if (failed) throw failed.reason;
    // The word of a freeze comes again until all of it is done, also when the freeze is lifted by then.
    const waiting = runs.filter((_r, at) => each[at]?.status === 'fulfilled' && each[at].value === 'waits').map(({ runId }) => runId);
    if (waiting.length > 0) throw new Error(`the freeze waits for the venue to cancel the orders of ${waiting.join(', ')}`);
    return { runs: runs.length };
  }

  private async isLifted(userId: string): Promise<boolean> {
    return this.deps.freeze ? !(await this.deps.freeze.frozen(userId).catch(() => true)) : false;
  }

  private async freezeRun({ userId, runId }: LiveRunRecord): Promise<'done' | 'waits'> {
    if ((await this.run(userId, runId)).state === 'signing') {
      const moved = await this.deps.store.move(userId, runId, ['signing'], {
        state: 'ended',
        endReason: 'account_frozen',
        permission: 'revoked',
        stoppedAt: this.deps.now(),
      });
      this.workers.delete(this.id(moved.run));
      if (moved.moved) {
        await this.log(
          moved.run,
          'permission_revoked',
          'The account freeze ended this run before it started: its agent permission is not asked for any more. Start a new run after you unfreeze.',
        );
        return 'done';
      }
    }
    // Read once more: a start can have begun to trade in just that moment.
    const run = await this.run(userId, runId);
    if (!STOPPABLE.includes(run.state)) {
      if (run.permission === 'active') await this.revokePermission(run);
      // It was closing, and from here on only its person can. Said at once, or the account would stay the run's for as long as the freeze lasts.
      if (run.state === 'stopped' && (await this.isSignals(run)) && (await this.deps.signals?.store.terms(run))?.wantsFlat)
        await this.finishOne(run);
      return 'done';
    }
    if (await this.isSignals(run)) {
      await this.freezeStop(run);
      return 'done';
    }
    await turnAway(this.deps.door.byItself, run);
    return this.locked(run, async () => {
      const now = await this.run(userId, runId);
      if (STOPPABLE.includes(now.state)) await this.freezeStop(now);
      return STOPPABLE.includes((await this.run(userId, runId)).state) ? 'waits' : 'done';
    });
  }

  private async step(r: LiveRunRecord, tier: Principal['tier']): Promise<void> {
    const ticks = r.strategyState.ticks + 1;
    if (!(await this.deps.store.beat(r.userId, r.runId, this.deps.now(), { ticks }))) return;
    const orders = await this.deps.store.orders(r.userId, r.runId);
    const principal = ownerPrincipal(r.userId, tier);
    // It was taken back before it was signed: the run was being stopped, and goes on after all. So nothing was done for that block yet.
    const isOpen = async (block: number) => {
      const tried = orders.filter((o) => o.block === block);
      if (tried.some(({ state }) => state !== 'refused')) return false;
      const answers = await Promise.all(tried.map(({ actionKey }) => this.deps.door.stored(principal, actionKey)));
      return answers.every((a) => a?.lastOutcome?.definite && !a.lastOutcome.accepted && a.lastOutcome.refusal.code === 'never_sent');
    };
    let next = 0;
    while (next < r.plan.length && !(await isOpen(next))) next += 1;
    const b = r.plan[next];
    if (!b) return;
    const venue = await this.venue();
    const price = await this.worstPrice(venue, b.symbol, b.side);
    try {
      const o = await this.place(
        principal,
        r,
        {
          seq: r.nextSeq,
          actionKey: liveOrderKey(r.runId, r.nextSeq),
          kind: 'strategy',
          block: next,
          symbol: b.symbol,
          side: b.side,
          type: 'market',
          size: b.qty,
          price,
          reduceOnly: false,
        },
        ['running'],
      );
      await this.log(
        r,
        'strategy_order',
        `Strategy block ${next + 1}: market ${b.side} ${formatAmount(b.qty)} ${b.symbol} under sequence ${o.seq}: ${o.state}.`,
      );
    } catch (error) {
      if (error instanceof LiveRunError) await this.log(r, 'strategy_order', `Strategy block ${next + 1} was not placed: ${error.code}.`);
      else throw error;
    }
  }

  private async recover(r: LiveRunRecord, tier: Principal['tier']): Promise<void> {
    const interval = this.deps.values.heartbeatMs;
    if (interval === null) return;
    const now = this.deps.now();
    const last = r.heartbeatAt ?? r.startedAt ?? r.createdAt;
    if (r.state === 'running' && now.getTime() - last.getTime() < interval) return;
    let run = r;
    if (run.state === 'running') {
      run = (await this.deps.store.move(r.userId, r.runId, ['running'], { state: 'unknown' })).run;
      await this.log(
        run,
        'unknown',
        `No heartbeat for ${Math.round((now.getTime() - last.getTime()) / 1000)} s: the run reads unknown until the venue is read.`,
      );
      return;
    }
    const principal = ownerPrincipal(run.userId, tier);
    let read = 0;
    for (const o of await this.deps.store.orders(run.userId, run.runId)) {
      if (o.state === 'refused') continue;
      const stored = await this.deps.door.stored(principal, o.actionKey);
      if (!stored?.signature) {
        await this.deps.store.setOrderState(run.userId, run.runId, o.seq, 'refused');
        continue;
      }
      const v = await this.deps.door.orderByKey(principal, o.actionKey);
      if (v.state === 'accepted' || v.state === 'refused') {
        if (v.venueClientOrderId) this.signers.get(run.agentAddress)?.signer.settle(v.venueClientOrderId);
        if (v.state !== o.state) await this.deps.store.setOrderState(run.userId, run.runId, o.seq, v.state);
      }
      read += 1;
    }
    const ordersNow = await this.deps.store.orders(run.userId, run.runId);
    await this.log(
      run,
      'reconciled',
      `Reconciler read ${read} order${read === 1 ? '' : 's'} from the venue by their client order ids; ${ordersNow.length} on record.`,
    );
    if (run.restarts >= run.restartAttempts) {
      const moved = await this.endsBlocks(run, {
        state: 'ended',
        endReason: 'attempts_exhausted',
      });
      if (moved.moved)
        await this.log(
          moved.run,
          'ended',
          `Restart attempts exhausted (${run.restarts} of ${run.restartAttempts}): the run ended and places no new order.`,
        );
      return;
    }
    const venue = await this.venue();
    const sub = this.sub(run);
    const [open, positions] = await Promise.all([venue.openOrders(sub), venue.positions(sub)]);
    const strategyState = run.statePolicy === 'keep' ? run.strategyState : { ticks: 0 };
    const restarts = run.restarts + 1;
    const moved = await this.deps.store.move(run.userId, run.runId, ['unknown'], {
      state: 'running',
      restarts,
      strategyState,
      heartbeatAt: now,
    });
    if (!moved.moved) return;
    this.workers.add(this.id(run));
    await this.log(
      moved.run,
      'restarted',
      `Restarted (${restarts} of ${run.restartAttempts}): reloaded ${open.value.length} open order${open.value.length === 1 ? '' : 's'} and ${positions.value.length} position${positions.value.length === 1 ? '' : 's'} from the venue; strategy state ${run.statePolicy === 'keep' ? `kept (${strategyState.ticks} ticks)` : 'dropped'}.`,
    );
  }

  supervise(): () => void {
    const interval = this.deps.values.heartbeatMs;
    if (!this.deps.values.enabled || interval === null) return () => undefined;
    const timer = setInterval(() => void this.tick(), Math.max(100, Math.floor(interval / 2)));
    timer.unref();
    return () => clearInterval(timer);
  }

  private view(r: LiveRunRecord, next: LiveRunView['next'], test: boolean): LiveRunView {
    return {
      runId: r.runId,
      strategyId: r.strategyId,
      strategyVersion: r.strategyVersion,
      strategyName: r.strategyName,
      owner: r.owner,
      subAccount: r.subAccount,
      agentAddress: r.agentAddress,
      asset: r.asset,
      cap: r.cap,
      plan: planOnWire(r.plan),
      state: r.state,
      endReason: r.endReason,
      permission: r.permission,
      liveControl: r.liveControl,
      nextSeq: r.nextSeq,
      stopSeq: r.stopSeq,
      health: {
        restarts: r.restarts,
        restartAttempts: r.restartAttempts,
        statePolicy: r.statePolicy,
        strategyTicks: r.strategyState.ticks,
        heartbeatAt: r.heartbeatAt,
        heartbeatMs: this.deps.values.heartbeatMs,
      },
      createdAt: r.createdAt,
      startedAt: r.startedAt,
      stoppedAt: r.stoppedAt,
      next,
      test,
    };
  }
}
