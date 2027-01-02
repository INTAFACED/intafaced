/**
 * Pure SAFE MONEY decision engine (`live/lines/safe/`).
 *
 * Implements the three SAFE MONEY moments as pure deterministic functions `(facts) => Line | null`:
 *   1. `start`: set "How much money must stay safe?" (pre-filled from bills, or any figure), and honestly report
 *      what truly lies outside trading — offering a safe withdrawal only when proven not to bring any forced close nearer.
 *   2. `loss`: calm sentence + "Leave it" as the first button when moving money into trading dips below safe money,
 *      with deliberate slower Hold (`2.5s` calm, `5s` after a loss). Never blocks; never touches closing or withdrawing.
 *   3. `win`: after a realized win, offer to sweep a third to safe money ONLY when proven to leave every open trade
 *      as far from a forced close as it was. If that can't be shown, say nothing.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { centsDown, centsUp } from '../../../base/cents.ts';
import { forBills } from '../../../base/safe-short.ts';
import { PAR_ASSETS } from '../../../../features/money/screen/standing.ts';
import { utcDay } from '../../../../shared/time.ts';
import type { Time } from '../../../plug.ts';
import type { Facts, Line, LineFigure, MoneyMove, Silence, Speaker } from '../../../plug/lines.ts';
import {
  SAFE_DIP_AFTER_LOSS_HOLD_MS,
  SAFE_DIP_HOLD_MS,
  SAFE_NORMAL_HOLD_MS,
  type SafeMoneyStatus,
  type SafeMoveCheck,
  type SafeWinOffer,
} from '../../../plug/safe-money.ts';
import { chooseLine, EMPTY_SILENCE, lineId } from '../index.ts';
import {
  computeMaxSafeWithdrawal,
  computeSafeOutsideCash,
  formatDec,
  formatUsd,
  minBig,
  parseExactDec,
  SCALE,
  resolveSafeTarget,
  verifyWithdrawalPreservesLiquidation,
} from './math.ts';
import type { SafeAccountFacts, SafeDraftMoveFact } from './types.ts';

const DAY_MS = 86_400_000;
/** Matches `PAUSE = 30` min tilt window in `live/reading/habits.ts`. */
const RECENT_LOSS_WINDOW_MS = 30 * 60_000;
/** Minimum realized win ($50) and minimum withdrawal ($10) before offering a win sweep (avoids noisy tiny prompts). */
const MIN_WIN_OFFER = 50n * SCALE;
const MIN_WIN_MOVE = 10n * SCALE;

const utcDayStart = (now: Time): Time => Math.floor(now / DAY_MS) * DAY_MS;

// ---------------------------------------------------------------- unified status (for Money UI + lines)

export function assessSafeStatus(facts: SafeAccountFacts, precomputedBound?: ReturnType<typeof computeMaxSafeWithdrawal>): SafeMoneyStatus {
  const outsideRes = computeSafeOutsideCash(facts.haveFresh, facts.copied, facts.places, facts.holdings, facts.gaps);
  const singleBalanceExchange = facts.accountMode === 'unified' || facts.accountMode === 'portfolio_margin';
  const withdrawBound = precomputedBound ?? computeMaxSafeWithdrawal(facts);
  const outsideSafe = outsideRes.status === 'known' ? outsideRes.amount : null;

  if (facts.settingUnreadReason) {
    return {
      configured: false,
      explicitTarget: null,
      billsTotal: null,
      target: null,
      suggestedFromBills: null,
      extraCushion: '0',
      outsideSafe: outsideSafe === null ? null : formatDec(outsideSafe),
      inTransitToSafe: formatDec(outsideRes.inTransitToSafe),
      shortfall: null,
      covered: false,
      singleBalanceExchange,
      maxSafeWithdraw: withdrawBound.known && withdrawBound.max !== null ? formatDec(withdrawBound.max) : null,
      moveOffer: null,
      unknownReason: facts.settingUnreadReason,
    };
  }

  const targetRes = resolveSafeTarget(facts.explicitTarget, facts.bills, facts.now);
  const effectiveTarget = targetRes.status === 'known' ? targetRes.effectiveTarget : null;

  let shortfall: bigint | null = null;
  let covered = false;
  if (effectiveTarget !== null && outsideSafe !== null) {
    if (outsideSafe >= effectiveTarget) {
      shortfall = 0n;
      covered = true;
    } else {
      shortfall = effectiveTarget - outsideSafe;
      covered = false;
    }
  }

  let moveOffer: SafeMoneyStatus['moveOffer'] = null;
  if (
    shortfall !== null &&
    shortfall > 0n &&
    withdrawBound.known &&
    withdrawBound.max !== null &&
    withdrawBound.max > 0n &&
    facts.withdrawWay &&
    !facts.withdrawWay.off
  ) {
    const fee = parseExactDec(facts.withdrawWay.fee, true);
    const least = facts.withdrawWay.least === null ? 0n : parseExactDec(facts.withdrawWay.least, true);
    const remainingShortfall = shortfall > outsideRes.inTransitToSafe ? shortfall - outsideRes.inTransitToSafe : 0n;

    if (fee !== null && least !== null && remainingShortfall > 0n) {
      const grossCents = centsUp(remainingShortfall + fee);
      let offer: bigint;
      if (grossCents <= withdrawBound.max) {
        offer = grossCents;
      } else {
        offer = centsDown(withdrawBound.max);
      }

      const arrives = offer - fee;
      const coversAll = arrives >= remainingShortfall;
      if (
        offer > 0n &&
        offer >= least &&
        arrives > 0n &&
        offer <= withdrawBound.max &&
        verifyWithdrawalPreservesLiquidation(facts, offer, withdrawBound)
      ) {
        moveOffer = {
          amount: formatDec(offer),
          fee: formatDec(fee),
          arrives: formatDec(arrives),
          draft: {
            do: 'move',
            asset: 'USDC',
            amount: formatDec(offer),
            from: 'trading',
            to: facts.withdrawWay.to,
          },
          coversAll,
        };
      }
    }
  }

  const unknownReason =
    targetRes.status === 'unknown'
      ? targetRes.reason
      : targetRes.status === 'known' && outsideRes.status === 'unknown'
        ? outsideRes.reason
        : null;

  return {
    configured: targetRes.status === 'known',
    explicitTarget: targetRes.explicitTarget === null ? null : formatDec(targetRes.explicitTarget),
    billsTotal: targetRes.billsTotal === null ? null : formatDec(targetRes.billsTotal),
    target: effectiveTarget === null ? null : formatDec(effectiveTarget),
    suggestedFromBills: targetRes.suggestedFromBills === null ? null : formatDec(targetRes.suggestedFromBills),
    extraCushion: formatDec(targetRes.extraCushion),
    outsideSafe: outsideSafe === null ? null : formatDec(outsideSafe),
    ...(outsideRes.cents === undefined ? {} : { outsideCents: formatDec(outsideRes.cents) }),
    inTransitToSafe: formatDec(outsideRes.inTransitToSafe),
    shortfall: shortfall === null ? null : formatDec(shortfall),
    covered,
    singleBalanceExchange,
    maxSafeWithdraw: withdrawBound.known && withdrawBound.max !== null ? formatDec(withdrawBound.max) : null,
    moveOffer,
    unknownReason,
  };
}

// ---------------------------------------------------------------- Moment 1: start (set figure OR honest shortfall)

/**
 * At the start:
 * - If safe money is unset and the person has money in the app, ask: `"How much money must stay safe?" [Keep safe]`.
 * - If safe money is set and money outside trading is unreadable, say so honestly (`unread: true`).
 * - If safe money is set and `outsideSafe < target`, report honestly how much really lies outside trading, and
 *   offer to move what's missing ONLY when proven safe (leaving every open trade as far from a forced close as it was).
 * - If `outsideSafe >= target` (covered) or explicitly set to `$0`: quiet (`null`).
 */
export function safeStartLine(facts: SafeAccountFacts, precomputedStatus?: SafeMoneyStatus): Line | null {
  if (!facts.signedIn || facts.mode === 'watching') return null;

  // Offline or account preference couldn't be read -> say honestly rather than acting as if nothing were set.
  if (facts.settingUnreadReason) {
    return {
      id: lineId('start', 'safe-money-unread'),
      moment: 'start',
      urgency: 'safe-money',
      words: 'Your safe money can’t be checked right now.',
      button: null,
      press: null,
      stake: '0',
      until: null,
      unread: true,
    };
  }

  // Stay completely silent while account balances are still loading.
  if (!facts.haveFresh) return null;

  const targetRes = resolveSafeTarget(facts.explicitTarget, facts.bills, facts.now);

  // Malformed saved bill or corrupted saved target -> honest unknown.
  if (targetRes.status === 'unknown') {
    return {
      id: lineId('start', 'safe-money-unread'),
      moment: 'start',
      urgency: 'safe-money',
      words: 'Your safe money can’t be checked right now.',
      button: null,
      press: null,
      stake: '0',
      until: null,
      unread: true,
    };
  }

  // Everybody who has set no safe money (and no active bills) sees silence on Home/Desk/Phone/ASK.
  // Money's Safe money pane always offers "How much money must stay safe?" when unset.
  if (targetRes.status === 'unset') return null;

  const status = precomputedStatus ?? assessSafeStatus(facts);
  const target = parseExactDec(status.target, true);
  if (target === null || target === 0n) return null;
  const bills = forBills(status);

  // Target is set (> 0), but balances outside trading couldn't be read -> honest unknown, never guess 0.
  if (status.outsideSafe === null) {
    return {
      id: lineId('start', 'safe-outside-unread'),
      moment: 'start',
      urgency: 'safe-money',
      words: `The ${bills ? 'money for your bills' : 'safe money'} outside trading is unknown right now.`,
      button: null,
      press: null,
      stake: formatDec(target),
      until: null,
      unread: true,
      figures: [{ name: 'safe target', amount: formatDec(target), unit: 'USDC' }],
    };
  }

  if (status.covered) return null;

  const outside = parseExactDec(status.outsideSafe, true)!;
  const shortfall = parseExactDec(status.shortfall, true)!;
  const inTransit = parseExactDec(status.inTransitToSafe, true) ?? 0n;
  const inTrading = parseExactDec(facts.inTradingValue, true);
  const targetStr = formatUsd(target, 'ceil');
  const shortStr = formatUsd(shortfall, 'ceil');

  const figures: LineFigure[] = [
    { name: 'safe target', amount: formatDec(target), unit: 'USDC' },
    { name: 'outside trading', amount: formatDec(outside), unit: 'USDC' },
    { name: 'shortfall', amount: formatDec(shortfall), unit: 'USDC' },
  ];

  // When a shortfall cannot be safely moved right now (or is already on its way out), stay silent
  // rather than showing a dead-end sentence without a way out. Money's pane still reports status honestly.
  const offer = status.moveOffer;
  if (!offer) return null;

  const offerAmt = parseExactDec(offer.amount, true)!;
  const offerStr = formatUsd(offerAmt, 'floor');
  const remainingShortfall = shortfall > inTransit ? shortfall - inTransit : 0n;
  const tradingHoldsShortfall = inTransit === 0n && inTrading !== null && inTrading >= shortfall;

  let words: string;
  if (tradingHoldsShortfall) {
    const lead = bills
      ? `${outside === 0n ? `The ${targetStr}` : shortStr} for your bills is still in trading.`
      : outside === 0n
        ? `Your ${targetStr} safe money is still in trading.`
        : `${shortStr} of your safe money is still in trading.`;
    const ask = offer.coversAll ? 'Move it out?' : `Move ${offerStr} out now?`;
    words = `${lead} ${ask}`;
  } else if (inTransit > 0n) {
    const transitStr = formatUsd(inTransit, 'floor');
    const remStr = formatUsd(remainingShortfall, 'ceil');
    const ask = offer.coversAll ? 'Move the rest out?' : `Move ${offerStr} out now?`;
    words = `${remStr} ${bills ? 'for your bills' : 'of your safe money'} is still short (${transitStr} is on its way out). ${ask}`;
  } else {
    words = `${bills ? `Money outside trading is ${shortStr} short for your bills` : `Your safe money is ${shortStr} short`}. Move ${offerStr} out of trading?`;
  }

  return {
    id: lineId('start', 'safe-shortfall'),
    moment: 'start',
    urgency: 'safe-money',
    words,
    button: `Move ${offerStr}`,
    press: offer.draft,
    stake: formatDec(shortfall),
    until: null,
    figures: [
      ...figures,
      ...(inTransit > 0n ? [{ name: 'on its way', amount: formatDec(inTransit), unit: 'USDC' as const }] : []),
      { name: 'move', amount: offer.amount, unit: 'USDC' },
      { name: 'fee', amount: offer.fee, unit: 'USDC' },
      { name: 'arrives', amount: offer.arrives, unit: 'USDC' },
    ],
  };
}

// ---------------------------------------------------------------- Moment 3: after a loss / dipping into safe money

function isAfterLoss(facts: SafeAccountFacts): boolean {
  if (!facts.recentTrades || facts.recentTrades.length === 0) return false;
  const dayStart = utcDayStart(facts.now);
  let netToday = 0n;
  let sawToday = false;
  for (const t of facts.recentTrades) {
    const res = parseExactDec(t.result, false);
    if (res === null) continue;
    if (t.closedAt <= facts.now && facts.now - t.closedAt <= RECENT_LOSS_WINDOW_MS && res < 0n) {
      return true;
    }
    if (t.closedAt >= dayStart && t.closedAt <= facts.now) {
      netToday += res;
      sawToday = true;
    }
  }
  return sawToday && netToday < 0n;
}

const CLEAR_MOVE: SafeMoveCheck = {
  is: 'clear',
  dipAmount: null,
  outsideBefore: null,
  outsideAfter: null,
  afterLoss: false,
  holdMs: SAFE_NORMAL_HOLD_MS,
  line: null,
  why: null,
};

/**
 * Check an in-progress money transfer against the safe-money figure.
 *
 * Hard invariants:
 * - Withdrawals (`from === 'trading'` / `to !== 'trading'`) and closes are NEVER warned, blocked, or slowed (`holdMs = 650`).
 * - Deposits into trading that keep `outsideAfter >= target` stay completely quiet (`holdMs = 650`).
 * - Deposits into trading that go below `target` return one calm sentence + `"Leave it"` as the first button,
 *   and slow Hold deliberately (`2.5s` calm, `5s` after a loss) while NEVER blocking the person from moving their own money.
 */
export function checkSafeMove(facts: SafeAccountFacts, draft: SafeDraftMoveFact | null | undefined): SafeMoveCheck {
  if (!facts.signedIn || facts.mode === 'watching' || !draft) return CLEAR_MOVE;
  // Never touch withdrawals, outside-to-outside moves, sends to somebody, or non-par assets.
  if (draft.do !== 'move' || draft.to !== 'trading' || draft.from === 'trading') return CLEAR_MOVE;
  if (!PAR_ASSETS.has(coinName(draft.asset))) return CLEAR_MOVE;

  const moveAmt = parseExactDec(draft.amount, true);
  if (moveAmt === null || moveAmt <= 0n) return CLEAR_MOVE;

  const afterLoss = isAfterLoss(facts);
  if (facts.settingUnreadReason) {
    const holdMs = afterLoss ? SAFE_DIP_AFTER_LOSS_HOLD_MS : SAFE_DIP_HOLD_MS;
    return {
      is: 'unknown',
      dipAmount: null,
      outsideBefore: null,
      outsideAfter: null,
      afterLoss,
      holdMs,
      line: {
        id: lineId('loss', 'safe-target-unread'),
        moment: 'loss',
        urgency: 'safe-money',
        words: 'Your safe money can’t be checked right now. Still move this to trading?',
        button: 'Cancel move',
        press: { open: 'dismiss' },
        stake: formatDec(moveAmt),
        until: null,
        unread: true,
      },
      why: facts.settingUnreadReason,
    };
  }

  const targetRes = resolveSafeTarget(facts.explicitTarget, facts.bills, facts.now);
  if (targetRes.status === 'unset') return CLEAR_MOVE;

  if (targetRes.status === 'unknown') {
    const holdMs = afterLoss ? SAFE_DIP_AFTER_LOSS_HOLD_MS : SAFE_DIP_HOLD_MS;
    return {
      is: 'unknown',
      dipAmount: null,
      outsideBefore: null,
      outsideAfter: null,
      afterLoss,
      holdMs,
      line: {
        id: lineId('loss', 'safe-target-unread'),
        moment: 'loss',
        urgency: 'safe-money',
        words: 'Your safe money can’t be checked right now. Still move this to trading?',
        button: 'Cancel move',
        press: { open: 'dismiss' },
        stake: formatDec(moveAmt),
        until: null,
        unread: true,
      },
      why: targetRes.reason,
    };
  }

  const target = targetRes.effectiveTarget!;
  if (target === 0n) return CLEAR_MOVE;

  const outsideRes = computeSafeOutsideCash(facts.haveFresh, facts.copied, facts.places, facts.holdings, facts.gaps);
  if (outsideRes.status === 'unknown' || outsideRes.amount === null) {
    const holdMs = afterLoss ? SAFE_DIP_AFTER_LOSS_HOLD_MS : SAFE_DIP_HOLD_MS;
    return {
      is: 'unknown',
      dipAmount: null,
      outsideBefore: null,
      outsideAfter: null,
      afterLoss,
      holdMs,
      line: {
        id: lineId('loss', 'safe-outside-unread'),
        moment: 'loss',
        urgency: 'safe-money',
        words: 'Your balance outside trading can’t be read right now. Still move this to trading?',
        button: 'Cancel move',
        press: { open: 'dismiss' },
        stake: formatDec(moveAmt),
        until: null,
        unread: true,
      },
      why: outsideRes.reason,
    };
  }

  const outsideBefore = outsideRes.amount;
  const outsideAfter = outsideBefore - moveAmt;
  if (outsideAfter >= target) {
    return {
      is: 'clear',
      dipAmount: null,
      outsideBefore: formatDec(outsideBefore),
      outsideAfter: formatDec(outsideAfter),
      afterLoss: false,
      holdMs: SAFE_NORMAL_HOLD_MS,
      line: null,
      why: null,
    };
  }

  // Exact amount of this transfer coming out of safe money: min(moveAmt, target - outsideAfter).
  const dipAmount = minBig(moveAmt, target - outsideAfter);
  const dipStr = formatUsd(dipAmount, 'ceil');
  const moveStr = formatUsd(moveAmt, 'floor');
  const words = forBills({
    explicitTarget: targetRes.explicitTarget === null ? null : formatDec(targetRes.explicitTarget),
    target: formatDec(target),
  })
    ? dipAmount === moveAmt
      ? `Your bills need this ${dipStr}. Move it to trading anyway?`
      : `Your bills need ${dipStr} of this ${moveStr}. Move it to trading anyway?`
    : dipAmount === moveAmt
      ? `You kept this ${dipStr} out of trading. Move it to trading anyway?`
      : `You kept ${dipStr} of this ${moveStr} out of trading. Move it to trading anyway?`;
  const holdMs = afterLoss ? SAFE_DIP_AFTER_LOSS_HOLD_MS : SAFE_DIP_HOLD_MS;

  const line: Line = {
    id: lineId('loss', 'safe-transfer'),
    moment: 'loss',
    urgency: 'safe-money',
    words,
    button: 'Cancel move',
    press: { open: 'dismiss' },
    stake: formatDec(dipAmount),
    until: null,
    figures: [
      { name: 'from safe money', amount: formatDec(dipAmount), unit: 'USDC' },
      { name: 'safe target', amount: formatDec(target), unit: 'USDC' },
      { name: 'outside before', amount: formatDec(outsideBefore), unit: 'USDC' },
      { name: 'outside after', amount: formatDec(outsideAfter < 0n ? 0n : outsideAfter), unit: 'USDC' },
    ],
  };

  return {
    is: 'dip',
    dipAmount: formatDec(dipAmount),
    outsideBefore: formatDec(outsideBefore),
    outsideAfter: formatDec(outsideAfter < 0n ? 0n : outsideAfter),
    afterLoss,
    holdMs,
    line,
    why: null,
  };
}

export function safeLossLine(facts: SafeAccountFacts): Line | null {
  return checkSafeMove(facts, facts.moveDraft).line;
}

// ---------------------------------------------------------------- Moment 4: after a win

const NO_WIN: SafeWinOffer = {
  is: 'none',
  winAmount: null,
  moveAmount: null,
  fee: null,
  arrivesAmount: null,
  maxSafeWithdraw: null,
  line: null,
  why: null,
};

/**
 * After a realized win: offer to move a third away to safe money ONLY when proven that withdrawing it
 * leaves every open trade as far from a forced close as it was. If that can't be shown, say nothing.
 */
export function assessSafeWin(facts: SafeAccountFacts, precomputedBound?: ReturnType<typeof computeMaxSafeWithdrawal>): SafeWinOffer {
  if (!facts.signedIn || facts.mode === 'watching') return NO_WIN;
  if (facts.recentTrades === null) {
    return { ...NO_WIN, is: 'unknown', why: 'Closed trades haven’t loaded yet.' };
  }
  // Profit from before the last withdrawal has had its offer. Until that is read, all of the day's would be told as new.
  if (facts.lastWithdrawalToSafeAt === undefined) {
    return { ...NO_WIN, is: 'unknown', why: 'What left trading hasn’t loaded yet.' };
  }

  const dayStart = utcDayStart(facts.now);
  const windowStart = Math.max(dayStart, facts.winHandledAt ?? 0, facts.lastWithdrawalToSafeAt ?? 0);

  let netWin = 0n;
  let latestClosedAt = -1;
  let latestResult: bigint | null = null;
  for (const t of facts.recentTrades) {
    if (t.closedAt <= windowStart || t.closedAt > facts.now) continue;
    const res = parseExactDec(t.result, false);
    if (res === null) {
      return { ...NO_WIN, is: 'unknown', why: 'A closed trade result couldn’t be read.' };
    }
    netWin += res;
    if (t.closedAt >= latestClosedAt) {
      latestClosedAt = t.closedAt;
      latestResult = res;
    }
  }

  // Only offer after an actual net realized win where the latest closed trade won.
  if (latestResult === null || latestResult <= 0n || netWin < MIN_WIN_OFFER) {
    return NO_WIN;
  }

  // Must mathematically prove withdrawing leaves every open trade as far from a forced close as it was.
  const bound = precomputedBound ?? computeMaxSafeWithdrawal(facts);
  if (!bound.known || bound.max === null) {
    return { ...NO_WIN, is: 'unknown', why: bound.why };
  }
  if (bound.max <= 0n || !facts.withdrawWay || facts.withdrawWay.off) {
    return { ...NO_WIN, maxSafeWithdraw: formatDec(bound.max), why: bound.why };
  }

  const fee = parseExactDec(facts.withdrawWay.fee, true);
  const least = facts.withdrawWay.least === null ? 0n : parseExactDec(facts.withdrawWay.least, true);
  if (fee === null || least === null) {
    return { ...NO_WIN, is: 'unknown', why: 'Withdrawal fee couldn’t be read.' };
  }

  const thirdOfWin = centsDown(netWin / 3n);
  const maxCents = centsDown(bound.max);
  const moveAmount = minBig(thirdOfWin, maxCents);
  const arrives = moveAmount - fee;

  if (
    moveAmount < MIN_WIN_MOVE ||
    moveAmount < least ||
    arrives <= 0n ||
    fee * 5n > moveAmount ||
    moveAmount > bound.max ||
    !verifyWithdrawalPreservesLiquidation(facts, moveAmount, bound)
  ) {
    return { ...NO_WIN, winAmount: formatDec(netWin), maxSafeWithdraw: formatDec(bound.max) };
  }

  // Realized profit uses the same nearest-cent (`half-up`) rounding as Home, Desk, Trading, and Month by month (`madeBy`);
  // the proposed move stays rounded down (`floor`) so it can never exceed what is available.
  const winStr = formatUsd(netWin, 'half-up');
  const moveStr = formatUsd(moveAmount, 'floor');
  const press: MoneyMove = {
    do: 'move',
    asset: 'USDC',
    amount: formatDec(moveAmount),
    from: 'trading',
    to: facts.withdrawWay.to,
  };
  const dayKey = utcDay(dayStart);
  const dest = facts.withdrawWay.to === 'spending' ? 'spending' : 'wallet';
  const line: Line = {
    id: lineId('win', dayKey),
    moment: 'win',
    urgency: 'win',
    words: `Move ${moveStr} of your ${winStr} profit from trading to your ${dest}?`,
    button: `Move ${moveStr}`,
    press,
    stake: formatDec(moveAmount),
    until: dayStart + DAY_MS,
    figures: [
      { name: 'made', amount: formatDec(netWin), unit: 'USDC' },
      { name: 'move', amount: formatDec(moveAmount), unit: 'USDC' },
      { name: 'fee', amount: formatDec(fee), unit: 'USDC' },
      { name: 'arrives', amount: formatDec(arrives), unit: 'USDC' },
    ],
  };

  return {
    is: 'offer',
    winAmount: formatDec(netWin),
    moveAmount: formatDec(moveAmount),
    fee: formatDec(fee),
    arrivesAmount: formatDec(arrives),
    maxSafeWithdraw: formatDec(bound.max),
    line,
    why: null,
  };
}

export function safeWinLine(facts: SafeAccountFacts): Line | null {
  return assessSafeWin(facts).line;
}

// ---------------------------------------------------------------- single SAFE MONEY picker

/**
 * Pure SAFE MONEY dispatcher: picks at most ONE line among `loss`, `start`, and `win`
 * using ONE LINE's canonical arbitrator (`chooseLine`), respecting exact urgency and 3-ignore silence.
 */
export function safeLine(facts: SafeAccountFacts, silence: Silence = EMPTY_SILENCE): Line | null {
  const bound = computeMaxSafeWithdrawal(facts);
  const status = assessSafeStatus(facts, bound);
  return chooseLine([safeLossLine(facts), safeStartLine(facts, status), assessSafeWin(facts, bound).line], facts.now, silence);
}

// ---------------------------------------------------------------- ONE LINE `Speaker` adapters (`plug/lines.ts`)

/**
 * Convert ONE LINE's shared `Facts` snapshot (`plug/lines.ts`) into conservative `SafeAccountFacts`.
 * Without full venue margin tiers or holdings, conservative defaults apply (never guesses safe cash or safe withdrawals).
 */
export function factsToSafeFacts(facts: Facts): SafeAccountFacts {
  const account = facts.account.is === 'known' ? facts.account.value : null;
  const bills = facts.bills && (facts.bills.is === 'known' || facts.bills.is === 'old') ? facts.bills.value : [];
  const positions = facts.positions.is === 'known' ? facts.positions.value : null;
  const orders = facts.orders.is === 'known' ? facts.orders.value : null;
  const trades = facts.trades && (facts.trades.is === 'known' || facts.trades.is === 'old') ? facts.trades.value : null;
  const places = facts.places && facts.places.is === 'known' ? facts.places.value : null;
  const gaps = facts.gaps && facts.gaps.is === 'known' ? facts.gaps.value : null;
  const moneyDraft = facts.moneyDraft ?? null;

  const outsidePlaces = places?.filter((p) => !p.aside && p.where !== 'trading') ?? [];
  const allOutsideEmpty =
    places !== null &&
    gaps !== null &&
    outsidePlaces.length > 0 &&
    outsidePlaces.every((p) => p.read === 'known' && parseExactDec(p.value, true) === 0n);

  return {
    now: facts.now,
    signedIn: facts.mode !== 'watching',
    mode: facts.mode ?? 'test',
    explicitTarget: facts.safeMoney ?? null,
    bills,
    // `Facts` does not carry `holdings` (needed to exclude volatile coins from wallet): only prove empty outside when value === 0.
    haveFresh: allOutsideEmpty,
    copied: false,
    places,
    holdings: allOutsideEmpty ? [] : null,
    gaps,
    accountMode: null,
    tradingStays: false,
    tradingWithdrawable: account && !account.unread?.includes('withdrawable') ? account.withdrawable : null,
    inTradingValue: account?.inTrading ?? account?.equity ?? null,
    mainCrossPoolEquity: null,
    positions: positions
      ? positions.map((p) => {
          const parsedLev = parseExactDec(p.leverage, true);
          const levInt = parsedLev !== null && parsedLev >= SCALE ? Number(parsedLev / SCALE) : 1;
          return {
            symbol: p.market,
            side: p.side,
            size: p.size,
            markPrice: p.mark,
            marginMode: p.marginMode,
            leverage: levInt,
            margin: p.margin,
            unrealisedPnl: p.profit,
            liquidationPrice:
              p.liquidation !== null
                ? { known: true, value: p.liquidation }
                : p.noLiquidation
                  ? { known: false, none: true }
                  : { known: false },
          };
        })
      : null,
    orders: orders
      ? orders.map((o) => ({
          id: o.id,
          symbol: o.market,
          side: o.side,
          kind: o.kind === 'stop' ? 'stop' : o.kind === 'target' ? 'target' : 'limit',
          remaining: typeof o.filled === 'string' ? o.size : o.filled.remaining,
          price: o.price ?? o.trigger ?? '0',
          reduceOnly: o.closesOnly,
          lockedMargin: null,
          ...(o.waitsFor ? { waitsForEntry: true } : {}),
        }))
      : null,
    markets: [],
    withdrawWay: null,
    recentTrades: trades,
    winHandledAt: null,
    lastWithdrawalToSafeAt: null,
    moveDraft: moneyDraft
      ? {
          do: moneyDraft.do,
          asset: moneyDraft.asset,
          amount: moneyDraft.amount === 'all' ? (facts.moneyPreview?.amount ?? null) : moneyDraft.amount,
          from: moneyDraft.from,
          to: moneyDraft.to,
        }
      : null,
  };
}

/** ONE LINE `Speaker` for `start` (safe-money prompt & honest shortfall). */
export const safeStartSpeaker: Speaker = (facts) => {
  if (facts.safeMoneyAsked && facts.safeMoney == null) return null;
  return safeStartLine(factsToSafeFacts(facts));
};

/** ONE LINE `Speaker` for `loss` (calm dip warning on transfers into trading). */
export const safeLossSpeaker: Speaker = (facts) => safeLossLine(factsToSafeFacts(facts));

/** ONE LINE `Speaker` for `win` (safe sweep after a realized win). */
export const safeWinSpeaker: Speaker = (facts) => safeWinLine(factsToSafeFacts(facts));

/** All three SAFE MONEY speakers for ONE LINE's arbitrator. */
export const safeSpeakers: readonly Speaker[] = [safeLossSpeaker, safeStartSpeaker, safeWinSpeaker];
