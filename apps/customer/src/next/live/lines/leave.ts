/**
 * "Before you go" (`leave`): speaks when somebody has an unprotected trade (or a walk-away issue) at any hour,
 * not only in the evening.
 *
 * Reuses the app's existing risk calculations (`dangers`, `leaving`, `walk`, `coverOf`, `stopAway`, `usualStop`).
 * Pure function `(facts: Facts) => Line | null`: exact decimals, zero floats, honest "can't be read" instead of a guess.
 */
import { atRate, behindEach, coinRate, rateOf, tradeAt, worthBehind } from '../../base/aside.ts';
import { shrinkButton, tightenButton } from '../../base/command/shared-words.ts';
import { behindEnd, coverAll, coverOf, shareCovered, type Cover } from '../../base/cover.ts';
import { abs, add, cmp, isDec, mul, round, sign, sub } from '../../base/dec.ts';
import { noLess, usd as written } from '../../base/cents.ts';
import { waitingSize } from '../../base/distance.ts';
import { stopAway } from '../../base/offer.ts';
import { nearId } from '../../base/one-line.ts';
import { stopAction, stopNoun } from '../../base/stop-words.ts';
import { usualStop } from '../../base/usual-stop.ts';
import { NEAR_LIQUIDATION_AGAIN } from '@intafaced/contracts/no-stop-gate';
import {
  maxRealLossForPosition,
  nearSteps,
  nearLiquidationLine,
  unprotectedLine,
  offeredStop,
  standsAlone,
  worstDayEnds,
} from '../../base/worst-day.ts';
import type { Danger, Dec, Draft, Known, Market, MarketId, Order, Position } from '../../plug.ts';
import type { Facts, Line, LineFigure, LinePress } from '../../plug/lines.ts';

const USUAL_FALLBACK = '0.03';

const val = <T>(k: Known<T> | undefined): T | null => (k && (k.is === 'known' || k.is === 'old') ? k.value : null);

/** Short coin name ("BTC" from "BTC-PERP" or "xyz:NVDA-PERP"). */
const coinOf = (market: MarketId, markets: readonly Market[] | null): string =>
  markets?.find((m) => m.id === market)?.base ?? market.split(':').pop()!.split('-')[0]!;

/** Format a positive dollar figure cleanly: "$1,140" for whole dollars, "$99.56" when cents matter. */
const usd = (amount: Dec): string => written(noLess(abs(amount)), { bare: true });

/** Whether a candidate stop price lies on the losing side of mark and before liquidation (when known). */
function stopIsSafe(pos: Position, stop: Dec): boolean {
  if (!isDec(stop) || sign(stop) <= 0) return false;
  const wrongSide = pos.side === 'long' ? cmp(stop, pos.mark) >= 0 : cmp(stop, pos.mark) <= 0;
  if (wrongSide) return false;
  return pos.liquidation === null || !isDec(pos.liquidation) || sign(pos.liquidation) <= 0 || !behindEnd(pos.side, stop, pos.liquidation);
}

/** Propose a protective stop reusing `base/offer.ts` (`stopAway`) and `base/usual-stop.ts` (`usualStop`). */
function proposeStop(pos: Position, market: Market | undefined, behind: Dec | null, rate: Dec | null, usual: Dec | null): Draft | null {
  if (market && !market.open) return null;
  if (!isDec(pos.mark) || sign(pos.mark) <= 0) return null;
  const away = stopAway(usual && isDec(usual) && sign(usual) > 0 ? usual : USUAL_FALLBACK, {
    value: atRate(pos.value, rate) ?? pos.value,
    equity: rate === null ? null : behind,
    room: pos.room,
  });
  const tick = market ? market.priceStep(pos.mark) : '0.01';
  const stop = usualStop(pos.mark, pos.side, away, tick);
  return stopIsSafe(pos, stop) ? { do: 'protect', market: pos.market, stop, target: 'keep' } : null;
}

interface UnprotectedCandidate {
  readonly rank: number; // 0 = known unprotected, 1 = unread stops
  readonly stake: Dec;
  readonly market: MarketId;
  readonly line: Line;
  /** The same trade near its liquidation. Null: it isn't, or what it could lose isn't known. */
  readonly near?: Line | null;
}

function findMatchingDanger(dangers: readonly Danger[] | null, market: MarketId): Danger | null {
  if (!dangers) return null;
  return (
    dangers.find((d) => !d.draft && d.market === market && (d.kind === 'stop fired' || d.kind === 'late stop' || d.kind === 'no stop')) ??
    null
  );
}

function fixForPosition(
  pos: Position,
  cover: Cover,
  kindTag: 'no-stop' | 'late-stop' | 'part-stop',
  danger: Danger | null,
  facts: Facts,
  market: Market | undefined,
  behind: Dec | null,
  rate: Dec | null,
  usual: Dec | null,
  worstDay: import('../../plug/lines.ts').WorstDayMove | null,
): LinePress {
  if (cover.is === 'fired') return { open: 'desk', market: pos.market };
  // They chose the price already: what is missing is that the exchange holds it.
  if (cover.is === 'unsure' && cover.why === 'server') return { do: 'protect', market: pos.market, stop: cover.at, target: 'keep' };
  const walk = val(facts.walk) ?? val(facts.leaving)?.walk ?? null;
  const tested = walk?.is === 'not yet' && walk.fix && 'market' in walk.fix && walk.fix.market === pos.market ? walk.fix : null;
  const jointStop = walk?.stops?.[pos.market] ?? facts.stops?.[pos.market] ?? walk?.named?.[pos.market] ?? null;
  // For bare trades under the forced-close sentence, prefer the judge-verified wide stop worked out jointly across
  // all trades on the same money (`min(0.5 × worst day, 0.85 × room)` shrunk by one common factor until the judge
  // agrees). When none exists or the judge has not run, fall back to `offeredStop` (alone) or today's proposal.
  if (kindTag === 'no-stop' && (!market || market.open)) {
    if (jointStop !== null) return { do: 'protect', market: pos.market, stop: jointStop, target: 'keep' };
    const tick = market ? market.priceStep(pos.mark) : '0.01';
    const stop = offeredStop({
      side: pos.side,
      mark: pos.mark,
      liquidation: pos.liquidation,
      room: pos.room,
      worstDay,
      tick,
      alone: standsAlone(pos, val(facts.positions)),
      tested: tested?.do === 'protect' ? tested.stop : null,
    });
    if (stop !== null) return { do: 'protect', market: pos.market, stop, target: 'keep' };
  }
  if (danger?.fix) return danger.fix;
  if (tested) return tested;
  const leavingFix = val(facts.leaving)?.fix ?? null;
  if (leavingFix && 'market' in leavingFix && leavingFix.market === pos.market) return leavingFix;
  if (cover.is === 'part') {
    const rest = coverAll(pos);
    if (rest) return rest;
  }
  return proposeStop(pos, market, behind, rate, usual) ?? { open: 'stop', market: pos.market };
}

/**
 * What the loss is worked out from comes in several answers: the coin's year, the worth of the account, and the most this trade can lose. With one of
 * them still on its way the same trade would be told with another loss a moment later. One that can't be read is an answer too.
 */
const lossComes = (market: MarketId, { account, dangers, worstDay }: Facts): boolean =>
  account.is === 'loading' || dangers.is === 'loading' || (worstDay !== undefined && worstDay[market] === undefined);

function positionCandidate(
  pos: Position,
  facts: Facts,
  dangers: readonly Danger[] | null,
  markets: readonly Market[] | null,
  behind: Dec | null,
  /** What one of the coin that this trade counts in is worth in dollars. Null: not known, and then no amount of it is said. */
  rate: Dec | null,
  shared: Dec | null,
  usual: Dec | null,
  quietBareMarkets: Set<MarketId>,
  stillRead: Set<MarketId>,
  unjudged: Set<MarketId>,
): UnprotectedCandidate | null {
  if (!isDec(pos.size) || sign(pos.size) <= 0) return null;
  const cover = coverOf(pos);
  const danger = findMatchingDanger(dangers, pos.market);
  // Fully covered position with no unprotected danger -> calm.
  if (cover.is === 'whole' && !danger) return null;

  const coin = coinOf(pos.market, markets);
  const market = markets?.find((m) => m.id === pos.market);

  // Never say "has no stop" when stops couldn't be read (`guardsRead === 'unknown' || guardsRead === 'old'`).
  if (cover.is === 'unread') {
    // Right after an order of theirs the list is only on its way. After a close the trade itself is gone a moment later.
    if (pos.guardsCome) {
      stillRead.add(pos.market);
      return null;
    }
    unjudged.add(pos.market);
    const stake = (isDec(pos.value) && sign(pos.value) > 0 && atRate(pos.value, rate)) || '0';
    return {
      rank: 1,
      stake,
      market: pos.market,
      line: {
        id: `leave:${pos.market}:unread`,
        moment: 'leave',
        urgency: 'unprotected',
        words: `${coin} ${stopNoun(pos.side)} can’t be read right now.`,
        button: null,
        press: null,
        stake,
        until: null,
        unread: true,
        market: pos.market,
      },
    };
  }

  if (cover.is === 'fired' || danger?.kind === 'stop fired') {
    const leftSize = pos.fired && isDec(pos.fired.left) && sign(pos.fired.left) > 0 ? pos.fired.left : pos.size;
    const left =
      danger?.cost !== null && danger?.cost !== undefined && isDec(danger.cost) && sign(danger.cost) > 0
        ? danger.cost
        : isDec(pos.mark) && sign(pos.mark) > 0
          ? mul(leftSize, pos.mark, 'ceil')
          : pos.value;
    const cost = isDec(left) ? atRate(left, rate, 'ceil') : null;
    if (cost === null || sign(cost) <= 0) {
      return {
        rank: 0,
        stake: '0',
        market: pos.market,
        line: {
          id: `leave:${pos.market}:stop-fired`,
          moment: 'leave',
          urgency: 'unprotected',
          words: `${coin} ${stopNoun(pos.side)} fired and is still closing. No price is guaranteed.`,
          button: 'Check trade',
          press: { open: 'desk', market: pos.market },
          stake: '0',
          until: null,
          unread: true,
          market: pos.market,
        },
      };
    }
    const figures: readonly LineFigure[] = [{ name: 'remaining_value', amount: cost, unit: 'USDC' }];
    return {
      rank: 0,
      stake: cost,
      market: pos.market,
      line: {
        id: `leave:${pos.market}:stop-fired`,
        moment: 'leave',
        urgency: 'unprotected',
        words: `${coin} ${stopNoun(pos.side)} fired with ${usd(cost)} still open. No price is guaranteed.`,
        button: 'Check trade',
        press: { open: 'desk', market: pos.market },
        stake: cost,
        until: null,
        figures,
        market: pos.market,
      },
    };
  }

  if (lossComes(pos.market, facts)) {
    stillRead.add(pos.market);
    return null;
  }

  const bareSize = cover.is === 'part' ? cover.bare : pos.size;
  const kindTag = cover.is === 'late' || danger?.kind === 'late stop' ? 'late-stop' : cover.is === 'part' ? 'part-stop' : 'no-stop';
  const button = kindTag === 'late-stop' ? stopAction(true, pos.side) : kindTag === 'part-stop' ? 'Cover it' : stopAction(false, pos.side);
  const worstDay = facts.worstDay?.[pos.market] ?? null;

  // Shared `no_stop_prod_wd_liq` rule: bare trades without a stop speak proactively
  // ONLY when the coin's worst day this year (or explicit 10% fallback) would force-close the trade, or nobody knows whether it would.
  // Partial stops, late stops, fired stops, unreadable marks, and unread guards keep speaking as before.
  let endUnknown = false;
  if (kindTag === 'no-stop' && isDec(pos.mark) && sign(pos.mark) > 0) {
    const worstDayMove = pos.side === 'long' ? (worstDay?.down ?? null) : (worstDay?.up ?? null);
    const ends = worstDayEnds({
      side: pos.side,
      mark: pos.mark,
      liquidation: pos.noLiquidation ? 'none' : pos.liquidation,
      room: pos.room,
      worstDayMove,
    });
    endUnknown = ends === 'unknown';
    // One that has a stop comes here too, when nobody can tell whether it works. Then nobody says that it has none.
    if (ends === 'survives' || (endUnknown && cover.is !== 'none')) {
      quietBareMarkets.add(pos.market);
      if (endUnknown) unjudged.add(pos.market);
      return null;
    }
  }

  const press = fixForPosition(pos, cover, kindTag, danger, facts, market, behind, rate, usual, worstDay);

  // Cap at the true liquidation ceiling when `dangers` computed one, and at account equity / isolated margin.
  const liqCap =
    danger && danger.when?.startsWith('at worst') && danger.cost !== null && isDec(danger.cost) && sign(danger.cost) > 0
      ? danger.cost
      : null;
  // Without that price nobody knows what a bad day takes: the move alone could be far too little.
  const own = tradeAt(pos, rate);
  const maxLoss = endUnknown || !own ? null : maxRealLossForPosition(own, bareSize, shared, liqCap && atRate(liqCap, rate, 'ceil'));
  const estimate = unprotectedLine({
    coin,
    side: pos.side,
    bareSize,
    mark: own?.mark ?? pos.mark,
    // It stands, so nobody says that there is none.
    kind: cover.is === 'unsure' && kindTag === 'no-stop' ? (cover.why === 'server' ? 'server-stop' : 'unsure-stop') : kindTag,
    ...(cover.is === 'part' ? { coveredShare: shareCovered(cover, pos.size) } : {}),
    maxLoss,
    worstDay,
    ...(kindTag === 'no-stop' && !endUnknown ? { wouldClose: true } : {}),
  });

  if (estimate.cost === null) {
    return {
      rank: 0,
      stake: '0',
      market: pos.market,
      line: {
        id: `leave:${pos.market}:${kindTag}`,
        moment: 'leave',
        urgency: 'unprotected',
        words: estimate.words,
        button,
        press,
        stake: '0',
        until: null,
        unread: true,
        market: pos.market,
      },
    };
  }

  const figureName = estimate.source === 'worst-day' ? 'worst_day_cost' : 'ten_pct_move_cost';
  const line: Line = {
    id: `leave:${pos.market}:${kindTag}`,
    moment: 'leave',
    urgency: 'unprotected',
    words: estimate.words,
    button,
    press,
    stake: estimate.cost,
    until: null,
    figures: [{ name: figureName, amount: estimate.cost, unit: 'USDC' }],
    market: pos.market,
  };
  const near =
    (kindTag === 'no-stop' && cover.is === 'none') || kindTag === 'late-stop'
      ? nearLiquidationLine({
          coin,
          side: pos.side,
          bareSize,
          mark: own?.mark ?? pos.mark,
          maxLoss,
          late: kindTag === 'late-stop',
          room: pos.room,
        })
      : null;
  return {
    rank: 0,
    stake: estimate.cost,
    market: pos.market,
    line,
    near: near && {
      ...line,
      id: nearId(line.id, near.step),
      words: near.words,
      stake: near.cost,
      figures: [{ name: 'liquidation_cost', amount: near.cost, unit: 'USDC' }],
    },
  };
}

/** A trade lacks a part of its protection, and what it could lose is still being read: its sentence follows in a moment. */
export function leaveComes(facts: Facts): boolean {
  const positions = facts.mode === 'watching' ? null : val(facts.positions);
  return !!positions?.some((pos) => isDec(pos.size) && sign(pos.size) > 0 && coverOf(pos).is !== 'whole' && lossComes(pos.market, facts));
}

/** Exact dollar stake of waiting entry orders that could open a position while away. Undefined: one of them counts in a coin whose rate isn't known. */
function waitingEntryStake(orders: readonly Order[], facts: Facts, rateAt: (order: Order) => Dec | null): Dec | null | undefined {
  const quotes = val(facts.quotes);
  let total: Dec = '0';
  for (const order of orders) {
    if (order.closesOnly || order.role === 'stop' || order.role === 'target') continue;
    const rem = waitingSize(order);
    const px = order.price ?? order.trigger ?? quotes?.[order.market]?.mark ?? null;
    if (!isDec(rem) || sign(rem) <= 0 || !px || !isDec(px) || sign(px) <= 0) continue;
    const notional = atRate(mul(rem, px, 'ceil'), rateAt(order), 'ceil');
    // A sum that leaves one of them out would be too small.
    if (notional === null) return undefined;
    total = round(sub(total, `-${notional}`), 8, 'ceil');
  }
  return sign(total) > 0 ? total : null;
}

interface Told {
  /** The worst first. */
  readonly trades: readonly UnprotectedCandidate[];
  readonly quiet: ReadonlySet<MarketId>;
  readonly stillRead: ReadonlySet<MarketId>;
  /** Nobody can say right now whether these still lack what they lacked: something about them is being read, or can't be. */
  readonly unjudged: ReadonlySet<MarketId>;
}

/** What is to be said about each open trade that lacks a part of its protection. */
function toldOf(facts: Facts, positions: readonly Position[]): Told {
  const dangers = val(facts.dangers);
  const markets = val(facts.markets);
  const account = val(facts.account);
  const usual = val(facts.usualStop);
  const shared = behindEach(account, positions);
  const candidates: UnprotectedCandidate[] = [];
  const quiet = new Set<MarketId>();
  const stillRead = new Set<MarketId>();
  const unjudged = new Set<MarketId>();
  for (const pos of positions) {
    const behind = account && worthBehind(account, pos.market);
    const candidate = positionCandidate(
      pos,
      facts,
      dangers,
      markets,
      behind,
      rateOf(account, pos),
      shared[pos.market] ?? null,
      usual,
      quiet,
      stillRead,
      unjudged,
    );
    if (candidate) candidates.push(candidate);
  }
  candidates.sort((a, b) => a.rank - b.rank || cmp(b.stake, a.stake) || (a.market < b.market ? -1 : a.market > b.market ? 1 : 0));
  return { trades: candidates, quiet, stillRead, unjudged: new Set([...stillRead, ...unjudged]) };
}

/**
 * Every trade that lacks a part of its protection, in the order `leave` names them: whoever puts the first one off hears of the next. `near` is what
 * is said about the same trade once it comes near its liquidation all the same. A trade that is missing in `trades` no longer lacks anything, unless it
 * is `unjudged`.
 */
export function leaveEach(facts: Facts): Pick<Told, 'trades' | 'unjudged'> {
  const positions = facts.mode === 'watching' ? null : val(facts.positions);
  return positions ? toldOf(facts, positions) : { trades: [], unjudged: new Set() };
}

/**
 * What is put away together with a sentence about one trade: every step toward liquidation it is past already, so that Later at 4% isn't answered
 * with "under 5%". The steps it hasn't reached yet stay open.
 */
export function nearPast(id: string, room: Dec | null): readonly string[] {
  const first = /^(leave:.+:(?:no|late)-stop)(?::near-[\d.]+)?$/.exec(id)?.[1];
  return first && room !== null && isDec(room)
    ? nearSteps()
        .filter((step) => cmp(room, step) < 0)
        .map((step) => nearId(first, step))
    : [];
}

/** The steps of a trade that stay put away: until it is well away from liquidation, and as long as nobody knows how far it is. */
export const nearKept = (line: Line, room: Dec | null): readonly string[] =>
  room !== null && isDec(room) && cmp(room, NEAR_LIQUIDATION_AGAIN) >= 0 ? [] : nearSteps().map((step) => nearId(line.id, step));

/**
 * Pure speaker for "Before you go" (`leave`).
 * Speaks at any hour when an open trade is unprotected or the walk-away judge flags an issue; silent when calm.
 */
export function leave(facts: Facts): Line | null {
  if (facts.mode === 'watching') return null;

  const positions = val(facts.positions);
  const markets = val(facts.markets);
  const account = val(facts.account);

  // If positions failed to load while the person is explicitly leaving, say so honestly instead of staying falsely quiet.
  if (positions === null) {
    if (facts.leavingNow && facts.positions.is === 'unknown') {
      return {
        id: 'leave:positions:unread',
        moment: 'leave',
        urgency: 'unprotected',
        words: 'Your open trades can’t be read right now.',
        button: null,
        press: null,
        stake: '0',
        until: null,
        unread: true,
      };
    }
    return null;
  }

  // Evaluate every open position for missing, partial, late, fired, or unreadable stops.
  const { trades, quiet: quietBareMarkets, stillRead } = toldOf(facts, positions);
  if (trades[0]) return trades[0].line;
  if (stillRead.size > 0) return null;

  // All open positions either have whole stops or were intentionally kept quiet by `no_stop_prod_wd_liq`.
  // Check the night's walk-away judge (`live/risk/walk.ts`), without re-emitting a silenced bare-stop trade.
  const judged = val(facts.walk) ?? val(facts.leaving)?.walk ?? null;
  // A trade that is kept quiet here never hides what else is missing.
  const walk = judged?.bare?.some((id) => quietBareMarkets.has(id)) ? (judged.other ?? null) : judged;
  if (!walk) return null;

  if (walk.is === 'not yet') {
    const fix = walk.fix;
    const market = fix && 'market' in fix && typeof fix.market === 'string' ? fix.market : null;
    if (fix?.do === 'protect' && market !== null && quietBareMarkets.has(market)) return null;
    if (
      fix === null &&
      [...quietBareMarkets].some((id) => {
        const c = coinOf(id, markets);
        return (
          walk.line.startsWith(`${c} has no stop`) ||
          walk.line.startsWith(`${c} has no auto-sell`) ||
          walk.line.startsWith(`${c} has no auto-close`) ||
          walk.line.startsWith(`Your ${c} trade has no stop loss`) ||
          walk.line.startsWith(`Your ${c} trade has no auto-`)
        );
      })
    )
      return null;
    const orders = val(facts.orders) ?? [];
    let stake: Dec | null | undefined = null;
    if (fix?.do === 'cancel') {
      const targetIds = fix.orders === 'all' ? null : new Set(fix.orders);
      const matched = orders.filter((o) => (targetIds ? targetIds.has(o.id) : !fix.market || o.market === fix.market));
      stake = waitingEntryStake(matched, facts, (order) => coinRate(account, order));
    }
    if (stake === null && walk.fixLoss && isDec(walk.fixLoss) && sign(walk.fixLoss) > 0) {
      stake = walk.fixLoss;
    }
    if (stake === null) {
      // Null as soon as one of them counts in a dollar whose rate isn't known: the line then stands without a sum.
      const all = positions.reduce<Dec | null>((sum, p) => {
        if (!isDec(p.value) || sign(p.value) <= 0) return sum;
        const value = atRate(p.value, rateOf(account, p));
        return sum === null || value === null ? null : add(sum, value);
      }, '0');
      if (all !== null && sign(all) > 0) stake = all;
    }
    const targetPos = market ? positions.find((p) => p.market === market) : undefined;
    const button =
      fix?.do === 'cancel'
        ? 'Cancel waiting'
        : fix?.do === 'close'
          ? shrinkButton(coinOf(fix.market, markets), fix.share)
          : fix?.do === 'protect' && walk.fixLoss && isDec(walk.fixLoss) && sign(walk.fixLoss) > 0
            ? tightenButton(
                coinOf(fix.market, markets),
                walk.fixLoss,
                walk.fixLossCount ?? Math.max(walk.tighten?.length ?? 1, positions.length),
                walk.tighten?.length ?? 1,
              )
            : fix?.do === 'protect'
              ? stopAction(false, targetPos?.side)
              : 'Check trades';
    const press: LinePress = fix ?? { open: 'walk', ...(market ? { market } : {}) };
    if (stake == null || sign(stake) <= 0) {
      return {
        id: `leave:walk:${market ?? 'account'}`,
        moment: 'leave',
        urgency: 'unprotected',
        words: walk.line || 'Something on your account still needs a check before you leave.',
        button,
        press,
        stake: '0',
        until: null,
        unread: true,
        market,
      };
    }
    return {
      id: `leave:walk:${market ?? 'account'}`,
      moment: 'leave',
      urgency: 'unprotected',
      words: walk.line || `Orders waiting on your account put ${usd(stake)} at stake while you’re away.`,
      button,
      press,
      stake,
      until: null,
      figures: [{ name: 'at_stake', amount: stake, unit: 'USDC' }],
      market,
    };
  }

  if (walk.is === 'cant tell' && facts.leavingNow && positions.length > 0) {
    return {
      id: 'leave:walk:unread',
      moment: 'leave',
      urgency: 'unprotected',
      words: walk.line || 'Your account can’t be checked before you leave right now.',
      button: null,
      press: null,
      stake: '0',
      until: null,
      unread: true,
    };
  }

  return null;
}
