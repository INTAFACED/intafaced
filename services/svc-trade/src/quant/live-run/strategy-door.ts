import type { z } from 'zod';
import type { AssistantReview } from '@intafaced/contracts/identity-assistant-procedures';
import { matchesReview, type ReviewRead } from './assistant-review.js';
import type { Principal } from '@intafaced/auth';
import {
  add,
  compare,
  div,
  formatAmount,
  isNegative,
  max,
  min,
  mul,
  parseAmount,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import type {
  strategyRunLimitsSchema,
  strategyRunResultSchema,
  strategyRunSchema,
  strategyRunSignedSchema,
  strategyRunsNowSchema,
  strategyRunStartedSchema,
  STRATEGY_RUNS_BRING_BACK,
  STRATEGY_RUNS_NEW_ALERT_KEY,
  STRATEGY_RUNS_RENEW,
  STRATEGY_RUNS_START,
} from '@intafaced/contracts/trade-strategy-runs-procedures';
import {
  hasSubAccountReads,
  isTestVenue,
  subAccountTransferAssetOf,
  venueClientOrderId,
  VenueRefusalError,
  widestStopAlone,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenuePosition,
  type VenueIntent,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { CLOSE_PREFIX, HOME_PREFIX, movesMoney, type AccountBeside, type AccountMove, type AccountUse } from '../../venue/account-use.js';
import { AccountUsedError, type UserVenueDoor, UserVenueDoorError } from '../../venue/user-venue-door.js';
import type { StoredVenueAction } from '../../venue/prepared-action-store.js';
import type { EverythingNow, EverythingOff } from './everything-off.js';
import type { LabTests, NotNamed, Tested, TestStands } from './lab-tests.js';
import { ALERT_PATH, alertMessage, newAlertKey } from './alerts.js';
import { COPY_STILL_CLOSING, LiveRunError, type LiveRunCode, type LiveRuns } from './live-runs.js';
import { copiedOf, didForTrades, tradesOf, type DidForTrade } from './run-result.js';
import type { RunLimits } from './run-limits.js';
import { holdsPermission, isPermissionEnding } from './run-permission.js';
import { runLimitsSchema } from './signal-start.js';
import { ENDED_BECAUSE, type Held, type SignalRuns } from './signal-runs.js';
import { startOf, type SignalStore } from './signal-store.js';
import { neverBegan, PERMISSION_BACK, startLeftOut, type StartLeft } from './start-left.js';
import { runOfTerms, saysYesTo, shownOf, type AskStands, type Shown } from './trader-stands.js';
import { liveApproveKey, liveFundKey, type LiveRunRecord, type LiveRunStore } from './store.js';

type StartInput = z.output<(typeof STRATEGY_RUNS_START)['input']>;
type IdeaStart = Exclude<StartInput, { source: 'trader' }>;
type TraderStart = Extract<StartInput, { source: 'trader' }>;
/** What a run is started with, wherever its orders come from. `signal`: as `signalStartOf` reads it. */
interface Asked {
  readonly runId: string;
  readonly owner: string;
  readonly money: string;
  readonly signal: Readonly<Record<string, unknown>>;
  /** The one market it trades. Null: whatever its trader trades. */
  readonly symbol: string | null;
}
/** What its person is told before they say yes, and whether that yes is still missing. */
interface Told {
  readonly test: Started['test'];
  /** Only where a trader is followed. */
  readonly follow: Pick<Started, 'follow'>;
  readonly needsYes: boolean;
  /** The strategy as it was tested, for the run to keep. Null: there is none, or the run has it. */
  readonly strategy: unknown;
  /** The copy of the same trader that stands already. Null: there is none. */
  readonly stands: string | null;
}
const NOTHING_TOLD: Told = { test: null, follow: {}, needsYes: false, strategy: null, stands: null };
type Signed = z.output<typeof strategyRunSignedSchema>;
type Started = z.input<typeof strategyRunStartedSchema>;
type RunOut = z.input<typeof strategyRunSchema>;
type ToSign = NonNullable<Started['sign']>;

/** What a run is stored under where a strategy has no number of its own. */
const STRATEGY = 'signals';
const OPEN_ACCOUNT = 'own:sub-account:run:';
const AGREE_FEE = 'run-fee:';
/** Takes the permission back that somebody gave for a start that never traded. */
/** The exchange moves whole millionths of a dollar. */
const [MILLION, ONE] = [parseAmount('1000000'), parseAmount('1')];
/** A move that is offered for a signature can be sent for this long at least. */
const OFFERED_FOR_MS = 60 * 60_000;
/** An order lasts minutes, and by then its price is another one. This much is left for reading and signing it. */
const CLOSE_OFFERED_FOR_MS = 60_000;
const endOf = ({ expiresAtMs }: PreparedVenueAction): number => expiresAtMs ?? Infinity;
const isOnItsWay = (error: unknown): boolean => error instanceof UserVenueDoorError && error.code === 'idempotency.in_progress';
/** Another call sends this very signature right now: what became of it is asked afterwards. */
const unlessOnItsWay = (error: unknown): null => {
  if (isOnItsWay(error)) return null;
  throw error;
};
const LAST_SIGNALS = 20;
const LAST_WORDS = 50;
/** Of a copy: what it did about so many of the trader's last trades. The app shows fewer. */
const LAST_COPIED = 20;
/** So often a result is read until all of it is of one moment. */
const RESULT_READS = 3;
const HUNDRED = parseAmount('100');

/**
 * How far the exchange's clock may be from ours, and how old its word about an account may be. Two clocks never agree to the second, so this only
 * finds a word that is far too old. Whether it is from before a move or after it, the exchange's own two times say.
 */
const CLOCKS_APART_MS = 60_000;
/** How long the exchange's figures may lack a move that it took. */
const ARRIVES_WITHIN_MS = 60_000;

const movable = (value: Amount): Amount => {
  const whole = mul(value, MILLION);
  return div(whole - (whole % ONE), MILLION, 'floor');
};

export interface StrategyDoorDeps {
  readonly door: UserVenueDoor;
  readonly live: LiveRuns;
  readonly runs: LiveRunStore;
  readonly everything: EverythingOff;
  /** Null: nothing here can hold a strategy. Switched off (`isOn`), none starts, and all of them can still be stopped and their money brought home. */
  readonly signals: SignalRuns | null;
  /** Null: there is no lab here, so no run takes a test over. */
  readonly lab: LabTests | null;
  /** Null or left out: nobody can be followed here. */
  readonly follows?: AskStands | null;
  readonly review?: ReviewRead | null;
  /** Whom our fee goes to. Null: there is none. */
  readonly builder: string | null;
  readonly asset: string | null;
  readonly now: () => Date;
}

function refuse(code: LiveRunCode, message: string, status: number): never {
  throw new LiveRunError(code, message, status);
}
const TEST_SAYS: Readonly<Record<Exclude<TestStands['is'], 'may_run'>, readonly [LiveRunCode, string, number]>> = {
  not_theirs: ['quant.live_request_invalid', 'that test is not one of yours', 400],
  unfinished: ['quant.test_unfinished', 'that test has no result yet. Nothing was started', 409],
  without_real_costs: [
    'quant.test_without_real_costs',
    'that test left out a cost that every real trade pays, so its result says nothing about a run. Test it with real costs first. Nothing was started',
    409,
  ],
  without_trades: [
    'quant.test_without_trades',
    'nothing was traded in that test, so it says nothing about a run. Nothing was started',
    409,
  ],
  broken: [
    'quant.test_broken',
    'the lab found that test broken: it knew prices from later, or gave another result the second time. Its result says nothing about a run. Nothing was started',
    409,
  ],
  made_up_prices: [
    'quant.test_on_made_up_prices',
    'that test ran on made-up prices, so its result says nothing about a run. Test it on the real market first. Nothing was started',
    409,
  ],
  unread: ['quant.test_unread', 'the lab did not answer, so that test can’t be looked at. Nothing was started. Try again in a moment', 503],
};

/** No answer says nothing about the job: it may stand exactly as it was reviewed. */
const REVIEW_UNREAD = [
  'quant.test_unread',
  'nobody can say right now whether that job still stands as you reviewed it. Nothing was started. Try again in a moment',
  503,
] as const;
const MOVE_NOT_ANSWERED = [
  'quant.live_plan_unavailable',
  'the exchange has not said yet whether the last move went through. Ask again in a moment',
  503,
] as const;
const IN_USE_NOW = [
  'quant.live_plan_unavailable',
  'money is moving on the account for this run just now. Nothing was started. Ask again in a moment',
  503,
] as const;

const FOLLOW_SAYS: Readonly<Record<'not_theirs' | 'unread' | 'borrows', readonly [LiveRunCode, string, number]>> = {
  not_theirs: [
    'quant.follow_not_theirs',
    'that trader isn’t yours to follow any more. Begin with a new look at them. Nothing was started',
    409,
  ],
  borrows: [
    'quant.follow_not_theirs',
    'that look at the trader still counts with borrowed money, and a copy trades with your own money only. Begin with a new look at them. Nothing was started',
    409,
  ],
  unread: [
    'quant.follow_unread',
    'nobody can say right now what you agreed to about that trader. Nothing was started. Try again in a moment',
    503,
  ],
};

const NOT_SAID: Readonly<Record<NotNamed, string>> = { interval: 'how long a candle is', size: 'what one trade is worth' };

/** The one answer that says a start is over for good. */
const IS_OVER = 'quant.run_not_signing';
const GOES_ON: ReadonlySet<LiveRunRecord['state']> = new Set(['signing', 'running', 'unknown']);
const NOT_TAKEN = [
  IS_OVER,
  'the exchange did not take what you signed for this start, so nothing of it trades. Start it again as a new one',
  409,
] as const;
const GIVEN_AWAY = [
  IS_OVER,
  'the account you opened for this start went to another strategy meanwhile, so nothing was started and no money moved. Start it again as a new one',
  409,
] as const;
const OTHER_MONEY = [
  IS_OVER,
  'the money on the account for this start changed meanwhile, so it would get more or less than you said. Nothing moved. Start it again as a new one',
  409,
] as const;
const OPEN_THERE = [
  IS_OVER,
  'something is open or ordered on the account for this start that isn’t its own, so it ended and trades nothing. Start it again as a new one',
  409,
] as const;
const OTHER_MONEY_THERE = [
  IS_OVER,
  'the money on the account for this start isn’t what you said any more, so it is over and nothing trades. You can bring home what lies there. Start it again as a new one',
  409,
] as const;
const MONEY_UNREAD = [
  'quant.live_plan_unavailable',
  'nobody can say yet whether just the money you said is on the account for this run, so nothing trades. Ask again in a moment',
  503,
] as const;
const NOT_ANSWERED = [
  'quant.live_plan_unavailable',
  'the exchange has not said yet whether it took what you signed. Ask again in a moment, there is nothing new to sign',
  503,
] as const;
const STILL_USED = [
  'quant.signal_account_in_use',
  'a strategy still trades on that account, closes something, or waits to hear what became of an order. Stop it if you haven’t, or ask again in a moment',
  409,
] as const;
/** Null: nobody uses the account, so its money can go. */
const refusalOf = (all: readonly AccountUse[]): readonly [LiveRunCode, string, number] | null => {
  const uses = all.filter(({ is }) => is !== 'permission');
  if (uses.length === 0) return null;
  return uses.some(({ is }) => is === 'run') ? STILL_USED : MOVE_NOT_ANSWERED;
};
const NOTHING_THERE = [
  'quant.signal_account_in_use',
  'what that would close is not open any more, so nothing was sent. Ask again for what is there now',
  409,
] as const;
/** When the last of these was signed. Whatever was made ready before that is no longer sent (`assertMayTouch`), so it isn't offered either. */
const lastSentOf = (asked: readonly StoredVenueAction[]): number =>
  Math.max(0, ...asked.map(({ signature, sentAt, createdAt }) => (signature ? (sentAt ?? createdAt).getTime() : 0)));
const STILL_OPEN = ['quant.signal_account_in_use', 'something is still open on that account. Close it first', 409] as const;

const limitsOut = (limits: RunLimits): z.input<typeof strategyRunLimitsSchema> => ({
  maxOrder: formatAmount(limits.maxOrder),
  maxOpen: formatAmount(limits.maxOpen),
  maxLeverage: formatAmount(limits.maxLeverage),
  dailyLoss: formatAmount(limits.dailyLoss),
  totalLoss: formatAmount(limits.totalLoss),
  ordersPerMinute: limits.ordersPerMinute,
  markets: [...limits.markets],
});
const permissionOut = (r: LiveRunRecord, now: Date) =>
  r.permissionUntil && {
    until: r.permissionUntil.toISOString(),
    isOver: !holdsPermission(r, now),
    mayRenew: isPermissionEnding(r, now),
  };
const oneHeld = ({ symbol, side, size, stop }: Held) => ({
  symbol,
  side,
  size: formatAmount(size),
  stop: stop && { at: formatAmount(stop.at), loss: formatAmount(stop.loss) },
});
const heldOut = (open: readonly Held[] | null) => open && open.map(oneHeld);

/** The one verdict that needs no yes. */
const NOTHING_AGAINST_IT = 'nothing_against_it';
/** Trades worth this many times more than the tested ones, in dollars or against the money, are another thing than what was tested. */
const FAR = parseAmount('2');
const isSizeFar = (tested: Tested, { money, orderValue }: { readonly money: Amount; readonly orderValue: Amount }): boolean => {
  const most = mul(tested.orderValue, FAR);
  return compare(orderValue, most) > 0 || compare(mul(orderValue, tested.money, 'ceil'), mul(most, money, 'floor')) > 0;
};
const isSame = (one: string, other: string): boolean => compare(parseAmount(one), parseAmount(other)) === 0;
const testOut = (
  tested: Tested,
  { testId, money, orderValue, yes }: Pick<IdeaStart, 'testId' | 'money' | 'orderValue' | 'yes'>,
): NonNullable<Started['test']> => {
  const said = yes?.testId === testId ? yes : null;
  const isFar = isSizeFar(tested, { money: parseAmount(money), orderValue: parseAmount(orderValue) });
  const isVerdictFine = tested.verdict === NOTHING_AGAINST_IT || said?.verdict === tested.verdict;
  // A yes that names amounts counts for just those, also below twice the tested ones: that is what they were shown.
  const isSizeFine = said?.size ? isSame(said.size.money, money) && isSame(said.size.orderValue, orderValue) : !isFar;
  return {
    verdict: tested.verdict,
    says: tested.says,
    needsYes: !isVerdictFine || !isSizeFine,
    isSizeFar: isFar,
    money: formatAmount(tested.money),
    orderValue: formatAmount(tested.orderValue),
    takeProfitPercent: tested.takeProfitPercent && formatAmount(parseAmount(tested.takeProfitPercent)),
  };
};

/** The typed data exactly as the wallet has to sign it. */
const toSign = (step: ToSign['step'], actionKey: string, { digest, typedData }: PreparedVenueAction): ToSign => ({
  step,
  actionKey,
  digest,
  typedData: JSON.parse(JSON.stringify(typedData, (_name, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))),
});

/** Null: nobody refused anything, something broke. */
const refusedBecause = (error: unknown): string | null => {
  if (error instanceof VenueRefusalError) return error.refusal.detail;
  return error instanceof LiveRunError || error instanceof UserVenueDoorError ? error.message : null;
};

/** What an account is looked for: whose, for which start, and how much it may hold. */
interface GivenFor {
  readonly venue: UserVenue;
  readonly main: UserVenueAccount;
  readonly money: Amount;
  readonly held: HeldFor;
}

interface AskedAs {
  readonly region: string;
  readonly forwarded: Readonly<Record<string, string>>;
}

/** The start that an account is being given to. */
interface HeldFor {
  readonly store: SignalStore;
  readonly userId: string;
  readonly runId: string;
  readonly at: Date;
}

/** What the app and the lab ask about strategies that trade by themselves. */
export class StrategyDoor {
  constructor(private readonly deps: StrategyDoorDeps) {}

  /**
   * One step nearer to a run that trades, and the next thing to sign. The run is named by the one who asks, so the same call again finds what the
   * first one did: the account it opened, the money it moved, the run it started.
   */
  async start(principal: Principal, input: StartInput, as: AskedAs): Promise<Started> {
    try {
      return await this.oneStep(principal, input, as);
    } catch (error) {
      const why = refusedBecause(error);
      const run = why === null ? null : await this.deps.runs.find(principal.userId, input.runId.toLowerCase()).catch(() => null);
      if (why === null || !run) throw error;
      // Its number is given up only for a start that is over. Whatever can lift keeps it, or the next number would move the money once more.
      if (!GOES_ON.has(run.state)) return refuse(IS_OVER, why, 409);
      if (error instanceof LiveRunError && error.code === IS_OVER) return refuse(...NOT_ANSWERED);
      throw error;
    }
  }

  private async oneStep(principal: Principal, input: StartInput, { region, forwarded }: AskedAs): Promise<Started> {
    const { signed } = input;
    const { signals } = this.deps;
    if (!signals?.isOn || !this.deps.asset)
      return refuse('quant.signal_runs_off', 'strategies that trade by themselves are switched off here; nothing was stored', 409);
    // Version 8 belongs to jobs, including before the first signature has left the wallet.
    const job = input.source === 'trader' ? undefined : input.assistantJob;
    if ((input.runId[14] === '8') !== Boolean(job))
      return refuse('quant.live_request_invalid', 'open the original proposal in Your AI to continue this run', 409);
    let checks: AssistantReview['checks'];
    let checkedWarning: { verdict: string; says: string } | undefined;
    if (input.source !== 'trader' && job) {
      const review = await this.deps.review?.(principal.userId, job).catch(() => 'unread' as const);
      if (review === 'unread') return refuse(...REVIEW_UNREAD);
      if (review === 'over') {
        // Nobody can go on with it any more, so what it moved is free to come home. The same as "Take it back".
        const waits = await this.deps.runs.find(principal.userId, input.runId.toLowerCase());
        if (waits?.state === 'signing') await this.deps.live.all(principal, { closes: true }, waits.runId);
        if (!waits || waits.state === 'signing')
          return refuse(IS_OVER, 'this job is over, so its start ended too and trades nothing. What it moved can come back', 409);
      }
      if (
        !review ||
        review === 'over' ||
        !matchesReview(review, input) ||
        !review.checks ||
        review.checks[0]?.testId !== input.testId ||
        review.checks.some((c) => c.verdict === 'broken' || !c.realCosts || c.trades < 1)
      )
        return refuse(
          'quant.live_request_invalid',
          'this job ended or differs from what you reviewed. Open Your AI and check the proposal',
          409,
        );
      checks = review.checks;
      const caution = checks.filter((c) => c.verdict !== 'nothing_against_it' || c.net.startsWith('-')).at(-1);
      if (caution)
        checkedWarning = {
          verdict: caution.verdict === 'nothing_against_it' ? 'lost_money' : caution.verdict,
          says:
            (caution.kind === 'final' ? 'Final check' : 'First test') +
            ' · ' +
            caution.net +
            ' dollars after costs. Review this warning before starting.',
        };
    }
    if (input.source !== 'trader' && input.endsAt && Date.parse(input.endsAt) <= this.deps.now().getTime())
      return refuse('quant.live_request_invalid', 'the end you chose has passed. Review a new end before starting', 409);
    const runId = input.runId.toLowerCase();
    let run = await this.deps.runs.find(principal.userId, runId);
    // One press on two devices is one start. What decides is the step that stores it; this only saves a signature.
    const stands = run ? null : await signals.sameAs({ ...input, userId: principal.userId, runId });
    const alreadyFollowed = input.source === 'trader' ? { alreadyFollowed: true } : {};
    if (stands?.isOver) return refuse(...COPY_STILL_CLOSING);
    if (stands) return { run: await this.get(principal, stands.runId), sign: null, test: null, ...alreadyFollowed };
    // Before the first step too: no account opens and no fee is agreed to for somebody who froze theirs.
    if (!run || run.state === 'signing') await this.deps.live.assertNotFrozen(principal, 'a start');
    const { told, asked } =
      input.source === 'trader'
        ? await this.toFollow(principal, input, { signals, run })
        : await this.toTrade(input, { signals, run, forwarded, checks, checkedWarning });
    const { test, follow, strategy } = told;
    if (told.stands !== null) return { run: await this.get(principal, told.stands), sign: null, test: null, ...alreadyFollowed };
    // What the lab holds against it, trades far larger than its own, and whom a run follows on which terms, are told first, and take a yes to just that.
    // Until then nothing is signed, sent or stored.
    if (told.needsYes) return { run: run && (await this.get(principal, runId)), sign: null, test, ...follow };
    const money = parseAmount(asked.money);
    if (run && strategy !== null) await signals.store.keepStrategy(run, strategy);
    if (signed) {
      const at = { venue: await this.deps.door.venue(), money };
      let movesSeen: number | undefined;
      if (signed.actionKey === liveApproveKey(STRATEGY, runId))
        movesSeen = await this.assertExactly(principal, runId, { ...at, step: 'let_it_trade' });
      // The same signature once more is the question what became of the move, and moves nothing new.
      if (signed.actionKey === liveFundKey(STRATEGY, runId) && !(await this.deps.door.stored(principal, signed.actionKey))?.signature)
        movesSeen = await this.assertExactly(principal, runId, { ...at, step: 'move_money' });
      await this.sign(principal, runId, { ...signed, movesSeen });
      run = await this.deps.runs.find(principal.userId, runId);
    }
    const owner = input.owner.toLowerCase();
    const venue = await this.deps.door.venue();
    const main: UserVenueAccount = { venueId: venue.venue.id, owner, subAccount: null };
    const held: HeldFor = { store: signals.store, userId: principal.userId, runId, at: this.deps.now() };
    const place = run ? { subAccount: run.subAccount } : await this.accountFor(principal, { venue, main, runId, money, held });
    // A permission counts for one account. When an earlier try made one ready and died, and that account isn't to be had any more, this start is over.
    const permission = run ? null : (await this.deps.door.stored(principal, liveApproveKey(STRATEGY, runId)))?.prepared.account.subAccount;
    if (permission && ('sign' in place || place.subAccount !== permission.toLowerCase())) {
      if (!('sign' in place)) await signals.store.letGo({ venueId: main.venueId, subAccount: place.subAccount }, held);
      return refuse(...GIVEN_AWAY);
    }
    if ('sign' in place) return { run: null, sign: place.sign, test, ...follow };
    const { subAccount } = place;
    const begins = () => this.begin(principal, { ...asked, subAccount }, { region, venue });
    const view = await begins().catch(async (error: unknown) => {
      await signals.store.letGo({ venueId: main.venueId, subAccount }, held);
      if (error instanceof LiveRunError && error.code === 'quant.test_already_runs') return String(error.detail.runId);
      throw error;
    });
    if (typeof view === 'string') return { run: await this.get(principal, view), sign: null, test, ...follow, ...alreadyFollowed };
    if (strategy !== null) await signals.store.keepStrategy({ userId: principal.userId, runId }, strategy);
    const waits = view.next && !view.next.signed ? view.next : null;
    if (waits) {
      const fee = await this.feeToAgree(principal, { venue, account: { ...main, subAccount }, runId, symbol: asked.symbol });
      if (fee) return { run: await this.get(principal, runId), sign: fee, test, ...follow };
    }
    // One that was signed and has no answer yet goes out once more as it is. It can only count once, and the press that brought it sent it just now.
    if (view.next?.signed && view.next.actionKey !== signed?.actionKey) await this.again(principal, view.next.actionKey);
    const { next } = view.next?.signed ? await begins() : view;
    if (next?.signed) return refuse(...NOT_ANSWERED);
    const asks = { venue, money };
    if (next?.actionKey === liveApproveKey(STRATEGY, runId)) await this.assertExactly(principal, runId, { ...asks, step: 'let_it_trade' });
    if (next?.actionKey === liveFundKey(STRATEGY, runId)) await this.assertExactly(principal, runId, { ...asks, step: 'move_money' });
    return {
      run: await this.get(principal, runId),
      sign: next && toSign(next.actionKey.startsWith('algo:fund:') ? 'move_money' : 'let_it_trade', next.actionKey, next.prepared),
      test,
      ...follow,
    };
  }

  /** A strategy of ours, or alerts: one market, one size, and what the lab says about the test behind it. */
  private async toTrade(
    input: IdeaStart,
    {
      signals,
      run,
      forwarded,
      checks,
      checkedWarning,
    }: {
      signals: SignalRuns;
      run: LiveRunRecord | null;
      forwarded: AskedAs['forwarded'];
      checks: AssistantReview['checks'];
      checkedWarning: { verdict: string; says: string } | undefined;
    },
  ): Promise<{ readonly told: Told; readonly asked: Asked }> {
    const { runId, owner, money, name, symbol, intervalMs, orderValue, stopPercent, source, testId, beside, limits, endsAt } = input;
    // A start can end between the run and the strategy it follows. The next one brings it, before anybody signs.
    const lacksIt = run?.state === 'signing' && source === 'strategy' && (await signals.store.strategy(run)) === null;
    const tested = !run || lacksIt || (checks && run.state === 'signing') ? await this.mayTakeOver(input, forwarded, checks) : null;
    if (!run || run.state === 'signing') await this.assertStopHolds(input);
    const test = tested && testOut(checkedWarning ? { ...tested, ...checkedWarning } : tested, input);
    return {
      told: { ...NOTHING_TOLD, test, needsYes: test?.needsYes ?? false, strategy: tested?.strategy ?? null },
      asked: {
        runId: runId.toLowerCase(),
        owner: owner.toLowerCase(),
        money,
        symbol,
        signal: { name, symbol, intervalMs, orderValue, stopPercent, source, testId, beside, limits, ...(endsAt && { endsAt }) },
      },
    };
  }

  /** A trader, on the terms its person was shown. Once the run stands it keeps those, and nobody is asked again. */
  private async toFollow(
    principal: Principal,
    { runId, owner, name, source, followId, yes }: TraderStart,
    { signals, run }: { readonly signals: SignalRuns; readonly run: LiveRunRecord | null },
  ): Promise<{ readonly told: Told; readonly asked: Asked }> {
    const { largestOrder: most } = signals;
    if (!this.deps.follows || most === null)
      return refuse('quant.signal_runs_off', 'nobody can be followed here yet; nothing was stored', 409);
    const asOf = (shown: Shown, maxOrder: Amount): Asked => {
      const terms = runOfTerms(shown, { maxOrder });
      return {
        runId: runId.toLowerCase(),
        owner: owner.toLowerCase(),
        money: terms.money,
        symbol: null,
        signal: { name, source, followId, ...terms },
      };
    };
    const terms = run && (await signals.store.terms(run));
    if (terms && (terms.source !== 'trader' || terms.followId !== followId))
      return refuse('quant.live_run_reused', `run ${runId} was started with other terms; a new run needs a new id`, 409);
    const kept = run && (await signals.store.strategy(run));
    if (run && kept) return { told: NOTHING_TOLD, asked: asOf(shownOf(kept), (await signals.store.firstLimits(run))?.maxOrder ?? most) };
    const stands = await this.deps.follows({ followId, userId: principal.userId });
    if (stands.is !== 'may_run') return refuse(...FOLLOW_SAYS[stands.is]);
    const { shown } = stands;
    // Each device can have made a follow of its own. Whoever it names decides, by their whole address.
    const other = run
      ? null
      : await signals.sameAs({ source, followId, trader: shown.trader, userId: principal.userId, runId: runId.toLowerCase() });
    if (other?.isOver) return refuse(...COPY_STILL_CLOSING);
    if (other) return { told: { ...NOTHING_TOLD, stands: other.runId }, asked: asOf(shown, most) };
    const needsYes = yes?.followId !== followId || !saysYesTo(yes, shown);
    return { told: { ...NOTHING_TOLD, needsYes, follow: { follow: { followId, ...shown, needsYes } } }, asked: asOf(shown, most) };
  }

  /**
   * Whether the money that the person said is there, counting what their next signature would still bring. A cent more or less is different. Less than the
   * exchange can move at all, a millionth, is no difference: nobody could make it exact.
   *
   * `unknown`: an answer from before the last move there, or an old one, says nothing about now, and neither does one while a move has no answer.
   * That ends by itself: a move is answered or can't go through any more, and the next reading is a new one. `movesSeen`: how many moves it counts, so
   * that nothing is signed on it once there is another one.
   */
  private async moneyOn(
    principal: Principal,
    run: LiveRunRecord,
    { venue, money }: { readonly venue: UserVenue; readonly money: Amount },
  ): Promise<{ readonly is: 'exactly'; readonly movesSeen: number } | { readonly is: 'unknown' | 'different' | 'open' }> {
    const { door, signals, now } = this.deps;
    if (!venue.accountSummary || !signals) return { is: 'unknown' };
    const key = liveFundKey(STRATEGY, run.runId);
    const answer = (await door.stored(principal, key))?.signature ? await door.answerOfMove(principal, key) : null;
    // The start itself trades on nothing yet, so what is on its way there is asked about too.
    const uses = await signals.store.uses(run, now());
    await this.askForAnswers(
      principal,
      uses.filter(({ is }) => is !== 'run'),
    );
    if (answer === 'open' || (await signals.store.uses(run, now())).some(movesMoney)) return { is: 'unknown' };
    const account = { venueId: run.venueId, owner: run.owner, subAccount: run.subAccount };
    // Nobody trades there by hand from the moment this start stood. What was signed right before that has its answer first, and then it is seen here.
    if (await signals.store.isTradedByHand(run, now())) return { is: 'unknown' };
    const [read, positions, orders] = await Promise.all([
      venue.accountSummary(account),
      venue.positions(account),
      venue.openOrders(account),
    ]);
    if (positions.value.length > 0 || orders.value.length > 0) return { is: 'open' };
    const moves = await signals.store.movesOf(run);
    const move = await door.stored(principal, key);
    // Another press signed it while this one was reading.
    if ((move?.signature ?? null) !== null && answer === null) return { is: 'unknown' };
    if (!(await this.isAfter(moves, { venue, reportedAt: read.reportedAt ?? null }))) return { is: 'unknown' };
    const amount = move?.prepared.intent.kind === 'sub_account_transfer' ? move.prepared.intent.amount : ZERO;
    const isWhole = (there: Amount) => movable(max(sub(there, money), sub(money, there))) === ZERO;
    const { equity } = read.value;
    if (isWhole(move && answer === null ? add(equity, amount) : equity)) return { is: 'exactly', movesSeen: moves.length };
    // The exchange took the move, and its figures can come a little after that. What still lacks a while later isn't coming.
    const last = Math.max(0, ...moves.map(({ at }) => at.getTime()));
    if (answer === 'made' && isWhole(add(equity, amount)) && now().getTime() - last <= ARRIVES_WITHIN_MS) return { is: 'unknown' };
    return { is: 'different' };
  }

  /**
   * Whether the exchange's figures are from after each of these moves. Its clock and ours are never held against each other for that: it says itself
   * when it made a move, and when its figures are from. Where it says neither, they are only believed once the move is long over.
   */
  private async isAfter(
    moves: readonly AccountMove[],
    { venue, reportedAt }: { readonly venue: UserVenue; readonly reportedAt: Date | null },
  ): Promise<boolean> {
    const asked = this.deps.now().getTime();
    if (reportedAt && Math.abs(asked - reportedAt.getTime()) >= CLOCKS_APART_MS) return false;
    const from = (reportedAt ?? new Date(asked)).getTime();
    const close = moves.filter(({ at }) => from - at.getTime() < CLOCKS_APART_MS);
    if (close.length === 0) return true;
    if (!reportedAt || !hasSubAccountReads(venue)) return false;
    const made = await Promise.all(
      close.map(({ owner, nonce }) =>
        venue.transfer({ venueId: venue.venue.id, owner, subAccount: null }, nonce).catch((error: unknown) => {
          if (error instanceof VenueRefusalError) return null;
          throw error;
        }),
      ),
    );
    return made.every((one) => one?.value != null && one.value.settledAt <= reportedAt);
  }

  /**
   * Asked before each signature that follows from the money: the one that moves it, and the one that lets the run trade with it. Its answer goes along
   * with that signature.
   */
  private async assertExactly(
    principal: Principal,
    runId: string,
    { venue, money, step }: { readonly venue: UserVenue; readonly money: Amount; readonly step: 'move_money' | 'let_it_trade' },
  ): Promise<number | undefined> {
    const run = await this.deps.runs.find(principal.userId, runId);
    if (run?.state !== 'signing') return undefined;
    const there = await this.moneyOn(principal, run, { venue, money });
    if (there.is === 'exactly') return there.movesSeen;
    if (there.is === 'unknown') return refuse(...MONEY_UNREAD);
    // Over, and with it its account is nobody's: what lies there can come home, and the next start gets just what was said.
    const { moved } = await this.deps.runs.move(principal.userId, runId, ['signing'], { state: 'abandoned' });
    if (moved && there.is === 'open') refuse(...OPEN_THERE);
    if (moved && step === 'move_money') refuse(...OTHER_MONEY);
    if (moved) refuse(...OTHER_MONEY_THERE);
    return undefined;
  }

  /** Said before anybody signs or says yes: in some markets the exchange would close a trade by force before its stop is met. */
  private async assertStopHolds({
    symbol,
    stopPercent,
    orderValue,
  }: Pick<IdeaStart, 'symbol' | 'stopPercent' | 'orderValue'>): Promise<void> {
    const market = (await (await this.deps.door.venue()).markets(null)).value.find((one) => one.symbol === symbol);
    const widest = market ? widestStopAlone(market, parseAmount(orderValue)) : null;
    if (widest === null || compare(parseAmount(stopPercent), widest) <= 0) return;
    const name = symbol.replace(/-PERP$/, '');
    const wide = `${name} trades on isolated margin, so liquidation can come before a stop loss at ${stopPercent}%`;
    const way =
      widest === ZERO
        ? 'No stop loss is certain to trigger before liquidation. Choose another market'
        : `A stop loss works there up to ${formatAmount(widest)}% away`;
    refuse('quant.stop_too_wide', `${wide}. ${way}. Nothing was started`, 409);
  }

  /** What was tested. Null: signals come from outside, and no test of it was named. */
  private async mayTakeOver(
    { testId, source, named, symbol, intervalMs, stopPercent }: Omit<IdeaStart, 'signed' | 'yes'>,
    forwarded: Readonly<Record<string, string>>,
    checks?: AssistantReview['checks'],
  ): Promise<Tested | null> {
    if (testId === null) {
      if (source === 'strategy') refuse('quant.live_request_invalid', 'a strategy of ours starts from a finished test of it', 400);
      return null;
    }
    const stands: TestStands = this.deps.lab ? await this.deps.lab(testId, forwarded, checks) : { is: 'unread' };
    if (stands.is !== 'may_run') {
      const [code, message, status] = TEST_SAYS[stands.is];
      return refuse(code, message, status);
    }
    const { tested } = stands;
    const open = tested.notNamed.filter((one) => !named.includes(one));
    if (open.length > 0)
      refuse(
        'quant.test_not_named',
        `you never said ${open.map((one) => NOT_SAID[one]).join(' or ')}; the test filled it in. Choose it yourself first. Nothing was started`,
        409,
      );
    if (
      symbol !== `${tested.coin}-PERP` ||
      intervalMs !== tested.intervalMs ||
      compare(parseAmount(stopPercent), parseAmount(tested.stopPercent)) !== 0
    )
      refuse(
        'quant.test_differs',
        `that test was made on ${tested.coin}, on candles of ${tested.intervalMs / 60_000} minutes, with a stop at ${tested.stopPercent}%. Test what you want to run first. Nothing was started`,
        409,
      );
    // With a strategy of ours the lab takes the profit there too. With alerts nobody here could.
    if (source === 'alert' && tested.takeProfitPercent !== null)
      refuse(
        'quant.test_differs',
        `that test took its profit at ${tested.takeProfitPercent}%, and a run on alerts knows no such target. Test it without one first. Nothing was started`,
        409,
      );
    return tested;
  }

  private async sign(
    principal: Principal,
    runId: string,
    { actionKey, signature, movesSeen }: Signed & { readonly movesSeen: number | undefined },
  ): Promise<void> {
    const sent: VenueSignature = { ...signature, signedBy: signature.signedBy.toLowerCase() };
    const run = await this.deps.runs.find(principal.userId, runId);
    // Sent again after the run began, or after it ended: that signature did its work, or has none left to do.
    const isPast = run !== null && run.state !== 'signing';
    if (actionKey === `${OPEN_ACCOUNT}${runId}` || actionKey === `${AGREE_FEE}${runId}`) {
      const { door } = this.deps;
      const outcome = isPast
        ? (await door.stored(principal, actionKey))?.lastOutcome
        : (await door.submit(principal, actionKey, sent)).outcome;
      if (outcome?.definite && !outcome.accepted) await this.notTaken(principal, runId, outcome.refusal.detail);
      return;
    }
    if (run === null || isPast) return;
    const after = await this.deps.live.submit(principal, runId, actionKey, sent, movesSeen).catch((error: unknown) => {
      if (!(error instanceof AccountUsedError)) throw error;
      if (error.by === null) return refuse(IS_OVER, error.message, 409);
      return refuse(...(refusalOf([error.by]) ?? MOVE_NOT_ANSWERED));
    });
    if (after.state === 'abandoned')
      refuse(
        'quant.run_not_signing',
        'the exchange did not take that signature, so this run is over and sent nothing. Start it again',
        409,
      );
  }

  /** What was refused can't be signed for again under this number. The start ends with it, and the next one finds its account and its money. */
  private async notTaken(principal: Principal, runId: string, why?: string): Promise<never> {
    if (await this.deps.runs.find(principal.userId, runId))
      await this.deps.runs.move(principal.userId, runId, ['signing'], { state: 'abandoned' });
    const [code, message, status] = NOT_TAKEN;
    return refuse(code, why === undefined ? message : `${message}. It said: ${why}`, status);
  }

  private async again(principal: Principal, actionKey: string): Promise<void> {
    const stored = await this.deps.door.stored(principal, actionKey);
    if (stored?.signature && stored.lastOutcome?.definite !== true)
      await this.deps.door.submit(principal, actionKey, stored.signature, { liveRun: true });
  }

  /** What the exchange said to something they signed. Without an answer the same signature goes out once more, and they are never asked for a second one. */
  private async answerTo(
    principal: Principal,
    { businessKey, signature }: StoredVenueAction,
  ): Promise<{ readonly is: 'taken' | 'refused' | 'open'; readonly venueRef: string | null }> {
    const { door } = this.deps;
    const answered = signature && (await door.submit(principal, businessKey, signature).catch(unlessOnItsWay));
    if (!answered?.outcome.definite) return { is: 'open', venueRef: null };
    const { outcome } = answered;
    return outcome.accepted ? { is: 'taken', venueRef: outcome.venueRef ?? null } : { is: 'refused', venueRef: null };
  }

  /** An account of theirs that no strategy uses and nothing is open on, or a new one to sign for. */
  private async accountFor(
    principal: Principal,
    { venue, main, runId, money, held }: { venue: UserVenue; main: UserVenueAccount; runId: string; money: Amount; held: HeldFor },
  ): Promise<{ readonly subAccount: string } | { readonly sign: ToSign }> {
    if (!hasSubAccountReads(venue))
      return refuse('quant.live_sub_account_unknown', `${venue.venue.displayName} has no accounts beside yours`, 422);
    const key = `${OPEN_ACCOUNT}${runId}`;
    const { door, signals } = this.deps;
    const name = `run ${runId.slice(0, 8)}`;
    const asked = await door.stored(principal, key);
    if (asked?.signature) {
      const outcome = await this.answerTo(principal, asked);
      const itsOwn = { venue, main, money, held };
      if (outcome.is === 'taken' && outcome.venueRef) return this.openedFor(principal, itsOwn, outcome.venueRef.toLowerCase());
      if (outcome.is === 'refused') return refuse(...NOT_TAKEN);
      // It went through, and only its answer got lost: then it stands in the exchange's own list under the name it was given.
      const [listed, own] = await Promise.all([venue.subAccounts(main), door.ownSubAccounts(principal, main)]);
      const opened = listed.value.find((one) => one.name.trim() === name && own.has(one.subAccount.toLowerCase()));
      return opened ? this.openedFor(principal, itsOwn, opened.subAccount.toLowerCase()) : refuse(...NOT_ANSWERED);
    }
    if (!asked) {
      const free = await this.freeAccount(principal, { venue, main, money, held });
      if (free) return { subAccount: free };
    }
    if (!signals) return refuse('quant.signal_runs_off', 'strategies are switched off here', 409);
    const intent: VenueIntent = { kind: 'create_sub_account', name, subAccountKey: key };
    const { prepared } = await door.prepare(principal, {
      owner: main.owner,
      subAccount: null,
      signer: { role: 'owner', address: main.owner },
      intent,
    });
    return { sign: toSign('open_account', key, prepared) };
  }

  /** The account that this start opened. Until its answer was known another start may have been given it: then this one takes any other, or is over. */
  private async openedFor(principal: Principal, given: GivenFor, subAccount: string): Promise<{ readonly subAccount: string }> {
    const { main, held } = given;
    const uses = await held.store.uses({ userId: principal.userId, venueId: main.venueId }, held.at);
    const others = uses.filter((one) => one.subAccount === subAccount && !(one.is === 'start' && one.who === startOf(held.runId)));
    if (others.length === 0 && (await this.mayHave(given, subAccount)).fits)
      return (await this.holdFor(held, { ...main, subAccount })) === 'held' ? { subAccount } : refuse(...IN_USE_NOW);
    const free = await this.freeAccount(principal, given);
    if (free) return { subAccount: free };
    return others.some(({ is }) => is === 'move' || is === 'start') ? refuse(...IN_USE_NOW) : refuse(...GIVEN_AWAY);
  }

  private holdFor({ store, ...by }: HeldFor, account: AccountBeside) {
    return store.hold(account, by);
  }

  /** Nothing is open there, and it holds no more than was asked for. */
  private async mayHave({ venue, main, money }: GivenFor, id: string) {
    if (!venue.accountSummary) return { id, equity: ZERO, fits: false };
    const account = { ...main, subAccount: id };
    const [positions, orders, summary] = await Promise.all([
      venue.positions(account),
      venue.openOrders(account),
      venue.accountSummary(account),
    ]);
    const { equity } = summary.value;
    const isEmpty = positions.value.length === 0 && orders.value.length === 0;
    return { id, equity, fits: isEmpty && !isNegative(equity) && compare(equity, money) <= 0 };
  }

  /** The one with the most money of those that don't hold more than was asked for, so that a run never gets more than its person said. */
  private async freeAccount(principal: Principal, given: GivenFor): Promise<string | null> {
    const { venue, main, held } = given;
    const { door, signals } = this.deps;
    if (!hasSubAccountReads(venue) || !signals) return null;
    const mine = { userId: principal.userId, venueId: main.venueId };
    const uses = await signals.store.uses(mine, held.at);
    const [listed, own] = await Promise.all([
      venue.subAccounts(main),
      door.ownSubAccounts(principal, main),
      this.askForAnswers(principal, uses),
    ]);
    const busy = new Set((await signals.store.uses(mine, held.at)).map((one) => one.subAccount));
    const idle = listed.value.map((one) => one.subAccount.toLowerCase()).filter((id) => own.has(id) && !busy.has(id));
    const read = await Promise.all(idle.map((id) => this.mayHave(given, id)));
    const fits = read.filter((one) => one.fits);
    // One that somebody is at by now is left alone, and the next one is as good.
    for (const { id } of fits.toSorted((x, y) => compare(y.equity, x.equity)))
      if ((await this.holdFor(held, { ...main, subAccount: id })) === 'held') return id;
    return null;
  }

  private async begin(
    principal: Principal,
    { runId, owner, subAccount, money, signal }: Asked & { readonly subAccount: string },
    { region, venue }: { readonly region: string; readonly venue: UserVenue },
  ) {
    return this.deps.live.start(
      principal,
      {},
      {
        runId,
        strategyId: STRATEGY,
        strategyVersion: 1,
        restartAttempts: 0,
        statePolicy: 'keep',
        owner,
        subAccount,
        fund: await this.fundOf(principal, {
          venue,
          runId,
          account: { venueId: venue.venue.id, owner, subAccount },
          money: parseAmount(money),
        }),
        signal,
      },
      region,
    );
  }

  /** What is missing to the money they said. Once the run stands it is what was asked for then. */
  private async fundOf(
    principal: Principal,
    { venue, runId, account, money }: { venue: UserVenue; runId: string; account: UserVenueAccount; money: Amount },
  ): Promise<string | null> {
    const move = (await this.deps.door.stored(principal, liveFundKey(STRATEGY, runId)))?.prepared.intent;
    const moved = move?.kind === 'sub_account_transfer' ? move : null;
    if ((await this.deps.runs.find(principal.userId, runId)) || !venue.accountSummary) return moved && formatAmount(moved.amount);
    const { equity } = (await venue.accountSummary(account)).value;
    // More came in since it was picked. The next press looks for one that fits.
    if (compare(equity, money) > 0) refuse(...IN_USE_NOW);
    const missing = movable(sub(money, equity));
    // An earlier try ended before the run stood, and its move stays as it was made ready. Somebody else can have had that account since, or this try
    // got another one.
    if (moved && (moved.amount !== missing || moved.subAccount.toLowerCase() !== account.subAccount?.toLowerCase())) refuse(...OTHER_MONEY);
    return compare(missing, ZERO) > 0 ? formatAmount(missing) : null;
  }

  /** Our fee has to be allowed on the account that trades, or the exchange would refuse every order of the run. */
  private async feeToAgree(
    principal: Principal,
    { venue, account, runId, symbol }: { venue: UserVenue; account: UserVenueAccount; runId: string; symbol: string | null },
  ): Promise<ToSign | null> {
    const { door, builder } = this.deps;
    const fee = builder === null ? null : await this.largestFee(venue, symbol);
    if (builder === null || !fee?.carries) return null;
    const isAgreed = async () => compare((await venue.builderFeeApproval(account, builder)).value, fee.feeBps) >= 0;
    if (await isAgreed()) return null;
    const asked = await door.stored(principal, `${AGREE_FEE}${runId}`);
    if (asked?.signature) {
      const { is } = await this.answerTo(principal, asked);
      if (await isAgreed()) return null;
      return is === 'refused' ? this.notTaken(principal, runId) : refuse(...NOT_ANSWERED);
    }
    const { actionKey, prepared } = await door.prepare(principal, {
      owner: account.owner,
      subAccount: account.subAccount,
      signer: { role: 'owner', address: account.owner },
      intent: { kind: 'approve_builder_fee', builder, maxFeeBps: fee.feeBps },
      actionKey: `${AGREE_FEE}${runId}`,
    });
    return toSign('app_fee', actionKey, prepared);
  }

  /** Of one market, or of the one where it is the largest: they agree to it once. A market whose fee nobody published is none that a run can trade. */
  private async largestFee(venue: UserVenue, symbol: string | null) {
    const { door } = this.deps;
    if (symbol !== null) return door.builderFeeFor(symbol, 'buy', 'perpetual');
    const markets = (await venue.markets(null)).value.filter((one) => one.kind === 'perpetual');
    const fees = await Promise.all(markets.map((one) => door.builderFeeFor(one.symbol, 'buy', 'perpetual')));
    const carried = fees.flatMap((fee) => (fee?.carries ? [fee] : []));
    return carried.toSorted((x, y) => compare(y.feeBps, x.feeBps))[0] ?? null;
  }

  // Watching

  async list(principal: Principal): Promise<{ runs: RunOut[]; asOf: string }> {
    const { signals } = this.deps;
    // Count time spent waiting for a read against its freshness, even when nothing changed.
    const asOf = this.deps.now().toISOString();
    if (!signals) return { runs: [], asOf };
    const all = await this.standing(principal);
    const left = await this.deps.live.leftOf(principal, all);
    return {
      runs: (await Promise.all(all.map((r) => this.view(signals, r, { all, left: left.get(r.runId) ?? null })))).filter(
        (one) => one !== null,
      ),
      asOf,
    };
  }

  async get(principal: Principal, runId: string): Promise<RunOut> {
    const { signals } = this.deps;
    const all = await this.standing(principal);
    const r = all.find((one) => one.runId === runId.toLowerCase());
    const left = r && (await this.deps.live.leftOf(principal, all)).get(r.runId);
    return (
      (signals && r && (await this.view(signals, r, { all, left: left ?? null }))) ||
      refuse('quant.run_not_found', 'you have no such run', 404)
    );
  }

  private async standing({ userId }: Principal): Promise<readonly LiveRunRecord[]> {
    const [all, stand] = await Promise.all([this.deps.runs.listForUser(userId), this.deps.signals?.store.standing(userId)]);
    return all.filter((one) => stand?.has(one.runId));
  }

  private async view(
    signals: SignalRuns,
    r: LiveRunRecord,
    { all, left }: { readonly all: readonly LiveRunRecord[]; readonly left: StartLeft | null },
  ): Promise<RunOut | null> {
    const [terms, limits] = [await signals.store.terms(r), await signals.store.limits(r, this.deps.now())];
    if (!terms || !limits) return null;
    // Whatever stands on an account now belongs to the newest run on it. One that never began can have got its money before it ended, so the newest of
    // all tells what is there too, unless another one still runs there. It hides nothing of that other one, and what is open is only the other one's.
    const here = all.filter((one) => one.subAccount === r.subAccount && one.venueId === r.venueId);
    const mayHold = (one: LiveRunRecord) => one.startedAt !== null || (one.runId === r.runId && r.state === 'signing');
    const isUsed = here.some((one) => one.state === 'running' || one.state === 'unknown');
    const holder = here.find(mayHold);
    const isNewest = holder?.runId === r.runId || (!isUsed && here[0]?.runId === r.runId);
    const state = r.state === 'signing' ? 'waiting' : r.state === 'running' || r.state === 'unknown' ? 'running' : 'over';
    const unread = (what: string) => (error: unknown) => {
      process.stderr.write(
        `${JSON.stringify({ level: 'warn', msg: `trade.strategy_door.${what}`, runId: r.runId, message: error instanceof Error ? error.message : String(error) })}\n`,
      );
      return null;
    };
    const isOnItsWay = state === 'over' && (left?.arrives != null || (await this.deps.live.isOnItsWay(r)));
    const now = this.deps.now();
    const later = here.filter((one) => one.createdAt > r.createdAt);
    const isTrader = terms.source === 'trader';
    const [venue, open, figures, worth, madeInAll, asked, events, alertKeySince, endWords, did] = await Promise.all([
      this.deps.door.venue(),
      isNewest && (!holder || holder.runId === r.runId) ? signals.holds(r).catch(unread('holds')) : [],
      isNewest ? signals.figures(r).catch(unread('figures')) : null,
      isNewest ? signals.worth(r).catch(unread('worth')) : null,
      signals.madeInAll(r, later).catch(unread('made_in_all')),
      signals.store.signals(r, LAST_SIGNALS),
      this.deps.runs.events(r.userId, r.runId),
      signals.store.alertKeySince(r),
      r.endReason && signals.store.endWords(r),
      isTrader ? this.didFor(signals, r, terms.followId) : null,
    ]);
    return {
      runId: r.runId,
      name: r.strategyName,
      state,
      trades: state !== 'over' || isOnItsWay,
      isOnItsWay,
      isClosing: state === 'over' && terms.wantsFlat && holdsPermission(r, now),
      open: heldOut(open),
      needsThem: state === 'over' && !holdsPermission(r, now) && (open?.length ?? 0) > 0,
      ...(left && { left: startLeftOut(left) }),
      permission: state === 'running' ? permissionOut(r, now) : null,
      ended: r.endReason && { why: r.endReason, words: endWords ?? ENDED_BECAUSE[r.endReason] },
      symbol: isTrader ? null : terms.symbol,
      intervalMs: isTrader ? null : terms.intervalMs,
      orderValue: isTrader ? null : formatAmount(terms.orderValue),
      stopPercent: formatAmount(terms.stopPercent),
      source: terms.source,
      testId: isTrader ? null : terms.testId,
      followId: isTrader ? terms.followId : null,
      traderAddress: isTrader ? terms.trader : null,
      ...(did && { did: did.map((one) => ({ ...one, size: one.size === null ? null : formatAmount(one.size) })) }),
      ...(isTrader && { sees: state === 'running' ? signals.sees(r) : null }),
      ...(!isTrader && terms.endsAt && { endsAt: terms.endsAt.toISOString() }),
      alertKeySince: alertKeySince?.toISOString() ?? null,
      account: r.subAccount,
      limits: limitsOut(limits.limits),
      limitsWaiting: limits.waiting && { limits: limitsOut(limits.waiting.limits), from: limits.waiting.effectiveAt.toISOString() },
      made: figures && {
        today: formatAmount(figures.today),
        total: formatAmount(figures.total),
        worth: formatAmount(figures.worth),
        asOf: figures.asOf.toISOString(),
      },
      worth: worth === null ? null : formatAmount(worth),
      madeInAll: madeInAll === null ? null : formatAmount(madeInAll),
      startedAt: r.startedAt?.toISOString() ?? null,
      stoppedAt: r.stoppedAt?.toISOString() ?? null,
      signals: asked.map(({ candle, target, outcome, quote }) => ({
        candle: candle.toISOString(),
        target,
        outcome,
        ...(quote && { quote }),
      })),
      log: events
        .slice(-LAST_WORDS)
        .toReversed()
        .map(({ at, detail }) => ({ at: at.toISOString(), words: detail })),
      test: isTestVenue(venue.venue),
    };
  }

  private async didFor(signals: SignalRuns, r: LiveRunRecord, followId: string): Promise<readonly DidForTrade[]> {
    const { orders, notes } = await signals.store.lastCopied(r, LAST_COPIED);
    const since = orders.at(-1)?.createdAt;
    const venue = await this.deps.door.venue();
    const read = since && (await venue.fills({ venueId: r.venueId, owner: r.owner, subAccount: r.subAccount }, since).catch(() => null));
    return didForTrades(followId, {
      orders,
      notes,
      fills: since ? (read?.value ?? null) : [],
      nameOf: (key) => venueClientOrderId(r.venueId, key),
    });
  }

  async result(principal: Principal, runId: string): Promise<z.input<typeof strategyRunResultSchema>> {
    const { signals } = this.deps;
    const all = await this.deps.runs.listForUser(principal.userId);
    const r = all.find((one) => one.runId === runId.toLowerCase());
    const terms = r && signals ? await signals.store.terms(r) : null;
    if (!r || !signals || !terms) return refuse('quant.run_not_found', 'you have no such run', 404);
    const venue = await this.deps.door.venue();
    const account: UserVenueAccount = { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
    const from = r.startedAt ?? r.createdAt;
    // The account may have gone to a later run. What was traded until then is this one's.
    const later = all
      .filter((one) => one.subAccount === r.subAccount && one.startedAt !== null && one.createdAt > r.createdAt)
      .toSorted((x, y) => +x.createdAt - +y.createdAt);
    const until = later[0]?.startedAt ?? null;
    const isMine = (at: Date) => at >= from && (until === null || at < until);
    if (!venue.fundingPayments || !venue.ownMoves)
      return refuse('quant.live_plan_unavailable', 'the exchange does not say what was paid', 503);
    const [baseline, moves, skipped] = await Promise.all([signals.baselineOf(r, later), venue.ownMoves(account), signals.store.skipped(r)]);
    /** What its account made, and what the exchange lists for it. */
    const once = async () => {
      const before = await signals.madeInAll(r, later);
      const [fills, funding, positions] = await Promise.all([
        venue.fills(account, from),
        venue.fundingPayments?.(account, from),
        later.length === 0 ? venue.positions(account) : null,
      ]);
      const [did, held] = [fills.value.filter((one) => isMine(one.filledAt)), (funding?.value ?? []).filter((one) => isMine(one.periodAt))];
      const trades = tradesOf(did);
      const paid = held.reduce((sum, one) => add(sum, one.amount), ZERO);
      const markOf = (symbol: string) => positions?.value.find((one) => one.symbol === symbol)?.markPrice ?? ZERO;
      const listed = trades.reduce((sum, one) => add(add(sum, one.flow), mul(one.held, markOf(one.symbol))), paid);
      return { did, held, trades, paid, listed, before, made: await signals.madeInAll(r, later) };
    };
    let read = await once();
    // A price that moved, or a trade, between the first and the last of them: then they are of two moments.
    for (let again = 1; again < RESULT_READS && read.before !== read.made; again += 1) read = await once();
    const { trades, paid, listed } = read;
    // What the account really made or lost is what counts. The trades explain it, and whatever they don't is said.
    const net = read.made ?? listed;
    const closed = trades.flatMap((one) => (one.net === null ? [] : [one.net]));
    // With what the account had made before it, so that the start is what stood there when the run began.
    const money = moves.value
      .filter((one) => one.movedAt <= from)
      .reduce((sum, one) => (one.direction === 'in' ? add(sum, one.amount) : sub(sum, one.amount)), baseline);
    return {
      runId: r.runId,
      testId: terms.source === 'trader' ? null : terms.testId,
      from: r.startedAt?.toISOString() ?? null,
      to: (r.stoppedAt ?? this.deps.now()).toISOString(),
      money: formatAmount(money),
      net: formatAmount(net),
      netPercent: compare(money, ZERO) > 0 ? formatAmount(div(mul(net, HUNDRED), money, 'half-up')) : '0',
      funding: formatAmount(paid),
      settled: formatAmount(trades.reduce((sum, one) => add(sum, one.settled), ZERO)),
      unexplained: formatAmount(sub(net, listed)),
      trades: trades.map((one, at) => ({
        n: at + 1,
        symbol: one.symbol,
        side: one.side,
        size: formatAmount(one.size),
        openedAt: one.openedAt.toISOString(),
        openPrice: formatAmount(one.openPrice),
        closedAt: one.closedAt?.toISOString() ?? null,
        closePrice: one.closePrice === null ? null : formatAmount(one.closePrice),
        fees: formatAmount(one.fees),
        settled: formatAmount(one.settled),
        net: one.net === null ? null : formatAmount(one.net),
      })),
      won: closed.filter((one) => compare(one, ZERO) > 0).length,
      lost: closed.filter((one) => compare(one, ZERO) <= 0).length,
      skipped: skipped.map(({ why, times }) => ({ why, times })),
      copied:
        terms.source === 'trader'
          ? copiedOf({
              followId: terms.followId,
              money,
              fills: read.did,
              funding: read.held,
              orders: await signals.store.ordersOf(r),
              notes: await signals.store.copied(r),
              nameOf: (key) => venueClientOrderId(r.venueId, key),
              end: r.endReason,
            })
          : null,
    };
  }

  // Changing and stopping

  async limits(principal: Principal, runId: string, asked: z.output<typeof strategyRunLimitsSchema>): Promise<RunOut> {
    const { signals } = this.deps;
    if (!signals?.isOn) return refuse('quant.signal_runs_off', 'strategies are switched off here', 409);
    const r = await this.deps.runs.find(principal.userId, runId.toLowerCase());
    if (!r) return refuse('quant.run_not_found', 'you have no such run', 404);
    const read = runLimitsSchema.safeParse(asked);
    if (!read.success) return refuse('quant.live_request_invalid', read.error.issues[0]?.message ?? 'not limits', 400);
    const most = signals.largestOrder;
    if (most === null || compare(read.data.maxOrder, most) > 0)
      return refuse(
        'quant.signal_order_bound',
        `the largest order a strategy may send here is ${most === null ? 'not set' : `$${formatAmount(most)}`}`,
        422,
      );
    if (!(await signals.store.changeLimits(r, read.data, this.deps.now())))
      return refuse('quant.run_not_found', 'you have no such run', 404);
    return this.get(principal, runId);
  }

  /** What to sign so that it goes on after its permission ends, and with `signed` it does. Its trades, its limits and its account stay as they are. */
  async renew(
    principal: Principal,
    { runId, signed }: z.output<(typeof STRATEGY_RUNS_RENEW)['input']>,
  ): Promise<z.input<(typeof STRATEGY_RUNS_RENEW)['output']>> {
    const { signals, runs, live } = this.deps;
    if (!signals?.isOn) return refuse('quant.signal_runs_off', 'strategies are switched off here', 409);
    const id = runId.toLowerCase();
    if (!(await signals.store.terms({ userId: principal.userId, runId: id })) || !(await runs.find(principal.userId, id)))
      return refuse('quant.run_not_found', 'you have no such run', 404);
    const asked = await live.renew(principal, id, signed);
    return { run: await this.get(principal, id), sign: asked && toSign('let_it_trade', asked.actionKey, asked.prepared) };
  }

  /** The key is shown this once. Whoever lost the answer asks again, and the key they never saw is worth nothing from then on. */
  async newAlertKey(principal: Principal, runId: string): Promise<z.input<(typeof STRATEGY_RUNS_NEW_ALERT_KEY)['output']>> {
    const { signals, runs, now } = this.deps;
    if (!signals?.isOn) return refuse('quant.signal_runs_off', 'strategies are switched off here', 409);
    const r = await runs.find(principal.userId, runId.toLowerCase());
    const terms = r && (await signals.store.terms(r));
    if (!r || !terms) return refuse('quant.run_not_found', 'you have no such run', 404);
    if (terms.source !== 'alert') return refuse('quant.live_request_invalid', 'a strategy of ours decides for this run, not an alert', 400);
    if (!['signing', 'running', 'unknown'].includes(r.state))
      return refuse('quant.run_not_running', 'this run is over and takes no more alerts', 409);
    const { key, sha256 } = newAlertKey();
    await signals.store.setAlertKey(r, sha256, now());
    return { key, path: ALERT_PATH, message: alertMessage(key) };
  }

  async endAlertKey(principal: Principal, runId: string): Promise<RunOut> {
    const id = runId.toLowerCase();
    await this.deps.signals?.store.endAlertKey({ userId: principal.userId, runId: id });
    return this.get(principal, id);
  }

  async stop(principal: Principal, runId: string, positions: 'close' | 'keep'): Promise<RunOut> {
    const id = runId.toLowerCase();
    await this.deps.live.all(principal, { closes: positions === 'close' }, id);
    return this.get(principal, id);
  }

  async now(principal: Principal, forwarded: Readonly<Record<string, string>>): Promise<z.input<typeof strategyRunsNowSchema>> {
    return this.everythingOut(await this.deps.everything.now(principal, forwarded));
  }

  async stopEverything(
    principal: Principal,
    positions: 'close' | 'keep',
    forwarded: Readonly<Record<string, string>>,
  ): Promise<z.input<typeof strategyRunsNowSchema>> {
    return this.everythingOut(await this.deps.everything.stop(principal, { closes: positions === 'close' }, forwarded));
  }

  private everythingOut({
    isOff,
    tradesNothing,
    hasAssistantAccess,
    runs,
    others,
    unread,
    stillActs,
  }: EverythingNow): z.input<typeof strategyRunsNowSchema> {
    const largest = this.deps.signals?.largestOrder ?? null;
    return {
      canStart: largest !== null,
      canFollow: largest !== null && Boolean(this.deps.follows),
      largestOrder: largest === null ? null : formatAmount(largest),
      isOff,
      tradesNothing,
      ...(hasAssistantAccess && { hasAssistantAccess }),
      runs: runs.map(({ runId, name, trades, isOnItsWay, isClosing, isCertain, open, needsThem, left }) => ({
        runId,
        name,
        trades,
        isOnItsWay,
        isClosing,
        isCertain,
        open: heldOut(open),
        needsThem,
        ...(left && { left: startLeftOut(left) }),
      })),
      others: others.map((one) => ({ ...one })),
      unread: [...unread],
      stillActs: stillActs.map((one) =>
        one.kind === 'wallet_orders' ? { ...one, orders: [...one.orders], ofOtherApps: [...one.ofOtherApps] } : { ...one },
      ),
    };
  }

  /**
   * The money of a run that is over goes back to their own account. Whoever asks again gets the same move, not a second one. What is still open there
   * is closed first when they say so, one position to a signature: a run can have lost its permission before it could close, and then nobody else can.
   */
  async bringBack(
    principal: Principal,
    { runId, signed, closes }: z.output<(typeof STRATEGY_RUNS_BRING_BACK)['input']>,
  ): Promise<z.input<(typeof STRATEGY_RUNS_BRING_BACK)['output']>> {
    const { signals, door, asset } = this.deps;
    const r = await this.deps.runs.find(principal.userId, runId.toLowerCase());
    const terms = r && signals ? await signals.store.terms(r) : null;
    if (!signals || !asset || !r || !terms) return refuse('quant.run_not_found', 'you have no such run', 404);
    // It was told to close and can't. That is noted on its next look, and until then the account would still be its own.
    if (closes && terms.wantsFlat && !holdsPermission(r, this.deps.now())) await this.deps.live.finishOne(r);
    const venue = await door.venue();
    const account = { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
    if (signed && !(await this.askedOf(principal, account)).some(({ businessKey }) => businessKey === signed.actionKey))
      return refuse('quant.live_request_invalid', 'that signature is for something else', 400);
    await this.sendHome(principal, { store: signals.store, venue, account, closes }, signed);
    // What is there is read first, and whose it is after it: whatever began in between is seen, and nothing is offered of what is somebody's.
    if (!venue.accountSummary) return refuse('quant.live_plan_unavailable', 'the exchange does not say what is there', 503);
    const [positions, { value }] = await Promise.all([venue.positions(account), venue.accountSummary(account)]);
    const uses = await signals.store.uses(account, this.deps.now());
    const isClosed = positions.value.length === 0;
    const isUsed = refusalOf(closes && !isClosed ? uses.filter((one) => !movesMoney(one)) : uses);
    if (isUsed) return refuse(...isUsed);
    if (!isClosed) return closes ? this.closing(principal, r, { signals, venue }) : refuse(...STILL_OPEN);
    const asked = await this.askedOf(principal, account);
    const moves = asked.filter(({ businessKey }) => businessKey.startsWith(HOME_PREFIX));
    const lastSent = lastSentOf(asked);
    // What is still owed there, an hour's funding for one, stays behind: the exchange takes no move that is larger than what may leave.
    const amount = movable(min(value.equity, value.withdrawable ?? value.equity));
    if (compare(amount, ZERO) <= 0) return this.permissionBack(principal, r, account);
    // The same question gets the same move, for as long as it fits and can still be sent, and nothing went out after it was made ready.
    const same = moves.find(
      ({ signature, lastOutcome, prepared, createdAt }) =>
        !signature &&
        lastOutcome === null &&
        createdAt.getTime() >= lastSent &&
        prepared.intent.kind === 'sub_account_transfer' &&
        prepared.intent.amount === amount &&
        endOf(prepared) > this.deps.now().getTime() + OFFERED_FOR_MS,
    );
    if (same) return { amount: formatAmount(amount), sign: this.unnamed(same.businessKey, same.prepared) };
    const prefix = `${HOME_PREFIX}${r.runId}:`;
    const key = `${prefix}${moves.filter(({ businessKey }) => businessKey.startsWith(prefix)).length + 1}`;
    const { prepared } = await door.prepare(principal, {
      owner: r.owner,
      subAccount: null,
      signer: { role: 'owner', address: r.owner },
      intent: {
        kind: 'sub_account_transfer',
        subAccount: r.subAccount,
        direction: 'out_of_sub_account',
        asset: subAccountTransferAssetOf(venue.venue, asset),
        amount,
        moveKey: key,
      },
    });
    return { amount: formatAmount(amount), sign: this.unnamed(key, prepared) };
  }

  /**
   * Nothing lies there any more. The permission of a start that never traded goes as well, also one that arrived after the start was over. We never sign
   * with it. Whoever gave it still finds it at the exchange, so they can take it back, where the exchange offers that.
   */
  private async permissionBack(
    principal: Principal,
    r: LiveRunRecord,
    account: UserVenueAccount & AccountBeside,
  ): Promise<z.input<(typeof STRATEGY_RUNS_BRING_BACK)['output']>> {
    const { door, live, runs } = this.deps;
    const nothing = { amount: null, sign: null };
    if (!neverBegan(r)) return nothing;
    const read = async () => (await live.leftOf(principal, await runs.listForUser(principal.userId))).get(r.runId);
    let left = await read();
    const prefix = `${PERMISSION_BACK}${r.runId}:`;
    const asked = await door.storedByPrefix(principal, prefix);
    const sent = left?.permission ? asked.find(({ signature, lastOutcome }) => signature && !lastOutcome?.definite) : undefined;
    if (sent?.signature) {
      await door.submit(principal, sent.businessKey, sent.signature).catch(unlessOnItsWay);
      if ((await door.answerOfMove(principal, sent.businessKey)) === 'open') return refuse(...NOT_ANSWERED);
      left = await read();
    }
    if (!left) return nothing;
    // No reason to turn this down: the money is home, and the run stays listed with this.
    if (left.arrives !== null) return { ...nothing, permission: 'arrives' };
    if (left.permission === null) return { ...nothing, permission: 'unread' };
    if (!left.permission) return nothing;
    const same = asked.find(
      ({ signature, lastOutcome, prepared }) =>
        !signature && lastOutcome === null && endOf(prepared) > this.deps.now().getTime() + OFFERED_FOR_MS,
    );
    const takesBack = { agent: r.agentAddress };
    if (same) return { ...nothing, sign: this.unnamed(same.businessKey, same.prepared), takesBack };
    const actionKey = `${prefix}${asked.length + 1}`;
    try {
      const { prepared } = await door.prepare(principal, {
        owner: account.owner,
        subAccount: account.subAccount,
        signer: { role: 'owner', address: account.owner },
        intent: { kind: 'revoke_agent', agentAddress: r.agentAddress },
        actionKey,
      });
      return { ...nothing, sign: this.unnamed(actionKey, prepared), takesBack };
    } catch (error) {
      if (error instanceof VenueRefusalError && error.refusal.code === 'not_offered') return { ...nothing, permission: 'stays' };
      throw error;
    }
  }

  private async closing(
    principal: Principal,
    r: LiveRunRecord,
    { signals, venue }: { readonly signals: SignalRuns; readonly venue: UserVenue },
  ): Promise<z.input<(typeof STRATEGY_RUNS_BRING_BACK)['output']>> {
    const { door } = this.deps;
    const account = { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
    const [open, held] = [(await venue.positions(account)).value, await signals.holds(r)];
    const position = open.find(({ symbol }) => held.some((one) => one.symbol === symbol));
    const shown = held.find((one) => one.symbol === position?.symbol);
    if (!position || !shown) return refuse('quant.live_plan_unavailable', 'what is open there changed just now. Ask again', 503);
    const closing = oneHeld({ ...shown, size: position.size });
    const asked = await this.askedOf(principal, account);
    const closes = asked.filter(({ businessKey }) => businessKey.startsWith(CLOSE_PREFIX));
    const lastSent = lastSentOf(asked);
    // The same question gets the same order, for as long as it fits and can still be sent, and nothing went out after it was made ready.
    for (const { signature, lastOutcome, prepared, businessKey, createdAt } of closes.toReversed())
      if (
        !signature &&
        lastOutcome === null &&
        createdAt.getTime() >= lastSent &&
        endOf(prepared) > this.deps.now().getTime() + CLOSE_OFFERED_FOR_MS
      )
        if (await signals.stillCloses(position, prepared)) return { amount: null, sign: this.unnamed(businessKey, prepared), closing };
    const prefix = `${CLOSE_PREFIX}${r.runId}:`;
    const key = `${prefix}${closes.filter(({ businessKey }) => businessKey.startsWith(prefix)).length + 1}`;
    const { prepared } = await door.prepare(principal, {
      owner: r.owner,
      subAccount: r.subAccount,
      signer: { role: 'owner', address: r.owner },
      intent: await signals.closedByThem(r, position, key),
    });
    return { amount: null, sign: this.unnamed(key, prepared), closing };
  }

  /** What a signature for this account can be for: a move home, an order that closes, or the end of a permission. */
  private async askedOf(principal: Principal, account: UserVenueAccount & AccountBeside): Promise<readonly StoredVenueAction[]> {
    const { door } = this.deps;
    const [closes, ends] = await Promise.all([CLOSE_PREFIX, PERMISSION_BACK].map((one) => door.storedByPrefix(principal, one)));
    const isHere = ({ prepared: { venueId, account: of } }: StoredVenueAction) =>
      venueId === account.venueId &&
      of.owner.toLowerCase() === account.owner.toLowerCase() &&
      of.subAccount?.toLowerCase() === account.subAccount.toLowerCase();
    return [...(await this.movesHome(principal, account)), ...[...(closes ?? []), ...(ends ?? [])].filter(isHere)];
  }

  /** Every move home from this account, whichever of its runs it was asked for. The money there is one sum. */
  private async movesHome(principal: Principal, account: UserVenueAccount & AccountBeside): Promise<readonly StoredVenueAction[]> {
    const isFrom = (one: string) => one.toLowerCase() === account.subAccount.toLowerCase();
    return (await this.deps.door.storedByPrefix(principal, HOME_PREFIX)).filter(
      ({ prepared: { venueId, account: main, intent } }) =>
        intent.kind === 'sub_account_transfer' &&
        isFrom(intent.subAccount) &&
        venueId === account.venueId &&
        main.owner.toLowerCase() === account.owner.toLowerCase(),
    );
  }

  /** What the exchange says by now about every move that nobody knows the end of, on accounts that no run trades on. */
  private async askForAnswers(principal: Principal, uses: readonly AccountUse[]): Promise<void> {
    const ofRuns = new Set(uses.filter(({ is }) => is === 'run').map(({ subAccount }) => subAccount));
    await Promise.all(
      uses
        .filter(({ is, subAccount }) => (is === 'move' || is === 'permission') && !ofRuns.has(subAccount))
        .map(({ who }) => this.deps.door.answerOfMove(principal, who)),
    );
  }

  /**
   * One move at a time. What had no answer yet goes out once more as it is, and only when it has one a new signature goes out. Whether the account is
   * still free for it is asked once more in the step that stores that signature (`assertMayTouch`): it can be older than the strategy that trades
   * there now, and the money under that one stays. Money that was on its way there for a run that is over is never sent for again. An order that closes
   * waits for no move: that can take days to be answered, and the price doesn't wait.
   */
  private async sendHome(
    principal: Principal,
    {
      store,
      venue,
      account,
      closes,
    }: {
      readonly store: SignalStore;
      readonly venue: UserVenue;
      readonly account: UserVenueAccount & AccountBeside;
      readonly closes: boolean;
    },
    signed: Signed | null,
  ): Promise<void> {
    const { door, now } = this.deps;
    const others = async () => (await store.uses(account, now())).filter(({ who }) => who !== signed?.actionKey);
    let uses = await others();
    if (!uses.some(({ is }) => is === 'run')) {
      await this.askForAnswers(principal, uses);
      uses = await others();
      const again = uses.filter(({ is, who }) => is === 'move' && (who.startsWith(HOME_PREFIX) || who.startsWith(CLOSE_PREFIX)));
      if (again.length > 0) {
        for (const { who } of again) {
          const stored = await door.stored(principal, who);
          if (stored?.signature) await door.submit(principal, who, stored.signature).catch(unlessOnItsWay);
        }
        await this.askForAnswers(principal, again);
        uses = await others();
      }
    }
    const isClose = signed ? signed.actionKey.startsWith(CLOSE_PREFIX) : closes;
    const isUsed = refusalOf(isClose ? uses.filter((one) => !movesMoney(one)) : uses);
    if (isUsed) return refuse(...isUsed);
    if (!signed) return;
    const isOpen = await this.isOpenFor(principal, signed.actionKey, (await venue.positions(account)).value);
    if (isOpen !== null) return refuse(...isOpen);
    try {
      const { outcome } = await door.submit(principal, signed.actionKey, signed.signature);
      if (outcome.definite && !outcome.accepted) throw new VenueRefusalError(outcome.refusal);
    } catch (error) {
      if (error instanceof AccountUsedError && error.by === null) return refuse('quant.signal_account_in_use', error.message, 409);
      if (error instanceof AccountUsedError) return refuse(...(refusalOf(error.by ? [error.by] : []) ?? MOVE_NOT_ANSWERED));
      if (isOnItsWay(error)) return refuse(...MOVE_NOT_ANSWERED);
      throw error;
    }
    if ((await door.answerOfMove(principal, signed.actionKey)) === 'open') return refuse(...MOVE_NOT_ANSWERED);
  }

  /** Money goes home once nothing is open, and an order that closes goes while there is something for it to close. Null: it may go. */
  private async isOpenFor(
    principal: Principal,
    actionKey: string,
    open: readonly UserVenuePosition[],
  ): Promise<readonly [LiveRunCode, string, number] | null> {
    if (!actionKey.startsWith(CLOSE_PREFIX)) return open.length > 0 ? STILL_OPEN : null;
    const stored = await this.deps.door.stored(principal, actionKey);
    // Sent before: then it only hears what became of it.
    if (!stored || stored.signature) return null;
    const { intent } = stored.prepared;
    const isThere = ({ symbol, side }: UserVenuePosition) =>
      intent.kind === 'place_order' && symbol === intent.symbol && (side === 'long') === (intent.side === 'sell');
    return open.some(isThere) ? null : NOTHING_THERE;
  }

  private unnamed(actionKey: string, prepared: PreparedVenueAction) {
    const { step: _step, ...rest } = toSign('move_money', actionKey, prepared);
    return rest;
  }
}
