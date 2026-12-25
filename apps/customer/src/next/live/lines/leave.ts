/**
 * "Before you go" (`leave`): speaks when somebody has an unprotected trade (or a walk-away issue) at any hour,
 * not only in the evening.
 *
 * Reuses the app's existing risk calculations (`dangers`, `leaving`, `walk`, `coverOf`, `stopAway`, `usualStop`).
 * Pure function `(facts: Facts) => Line | null`: exact decimals, zero floats, honest "can't be read" instead of a guess.
 */
import { coverAll, coverOf, shareCovered, type Cover } from '../../base/cover.ts';
import { abs, cmp, div, isDec, mul, round, sign, sub } from '../../base/dec.ts';
import { waitingSize } from '../../base/distance.ts';
import { money } from '../../base/format.ts';
import { stopAway } from '../../base/offer.ts';
import { usualStop } from '../../base/usual-stop.ts';
import type { Danger, Dec, Draft, Known, Market, MarketId, Order, Position } from '../../plug.ts';
import type { Facts, Line, LineFigure, LinePress } from '../../plug/lines.ts';

const HALF = '0.5';
const TENTH = '0.1';
const USUAL_FALLBACK = '0.03';

const val = <T>(k: Known<T> | undefined): T | null => (k && (k.is === 'known' || k.is === 'old') ? k.value : null);

/** Short coin name ("BTC" from "BTC-PERP" or "xyz:NVDA-PERP"). */
const coinOf = (market: MarketId, markets: readonly Market[] | null): string =>
  markets?.find((m) => m.id === market)?.base ?? market.split(':').pop()!.split('-')[0]!;

/** Format a positive dollar figure cleanly: "$1,140" for whole dollars, "$99.56" when cents matter. */
function usd(amount: Dec): string {
  const up = cmp(amount, '0') > 0 && cmp(amount, '0.01') < 0 ? '0.01' : round(abs(amount), 2, 'ceil');
  const whole = round(up, 0, 'floor') === round(up, 0, 'ceil');
  return `$${money(up, { places: whole ? 0 : 2 })}`;
}

/** Whether a candidate stop price lies on the losing side of mark and before liquidation (when known). */
function stopIsSafe(pos: Position, stop: Dec): boolean {
  if (!isDec(stop) || sign(stop) <= 0) return false;
  const wrongSide = pos.side === 'long' ? cmp(stop, pos.mark) >= 0 : cmp(stop, pos.mark) <= 0;
  if (wrongSide) return false;
  if (pos.liquidation !== null && isDec(pos.liquidation) && sign(pos.liquidation) > 0) {
    const pastLiq = pos.side === 'long' ? cmp(stop, pos.liquidation) <= 0 : cmp(stop, pos.liquidation) >= 0;
    if (pastLiq) return false;
  }
  return true;
}

/** Propose a protective stop reusing `base/offer.ts` (`stopAway`) and `base/usual-stop.ts` (`usualStop`). */
function proposeStop(pos: Position, market: Market | undefined, equity: Dec | null, usual: Dec | null): Draft | null {
  if (market && !market.open) return null;
  if (!isDec(pos.mark) || sign(pos.mark) <= 0) return null;
  const away = stopAway(usual && isDec(usual) && sign(usual) > 0 ? usual : USUAL_FALLBACK, {
    value: pos.value,
    equity,
    room: pos.room,
  });
  const tick = market ? market.priceStep(pos.mark) : '0.01';
  const stop = usualStop(pos.mark, pos.side, away, tick);
  return stopIsSafe(pos, stop) ? { do: 'protect', market: pos.market, stop, target: 'keep' } : null;
}

/**
 * Exact dollar loss estimate for an uncovered quantity when `facts.dangers` did not already supply one.
 * Uses exact distance to liquidation when liquidation is known and within 50%; otherwise a 10% adverse move.
 */
function fallbackCost(pos: Position, bareSize: Dec): Dec | null {
  if (!isDec(bareSize) || sign(bareSize) <= 0 || !isDec(pos.mark) || sign(pos.mark) <= 0) return null;
  const bareValue = mul(bareSize, pos.mark, 'ceil');
  if (pos.liquidation !== null && isDec(pos.liquidation) && sign(pos.liquidation) > 0) {
    const gap = pos.side === 'long' ? sub(pos.mark, pos.liquidation) : sub(pos.liquidation, pos.mark);
    if (sign(gap) > 0) {
      const share = div(gap, pos.mark, 'ceil');
      if (cmp(share, HALF) <= 0) {
        const liqLoss = mul(gap, bareSize, 'ceil');
        if (pos.marginMode === 'isolated' && isDec(pos.margin) && sign(pos.margin) > 0) {
          return cmp(liqLoss, pos.margin) > 0 ? pos.margin : liqLoss;
        }
        return liqLoss;
      }
    }
  }
  return mul(bareValue, TENTH, 'ceil');
}

interface UnprotectedCandidate {
  readonly rank: number; // 0 = known unprotected, 1 = unread stops
  readonly stake: Dec;
  readonly market: MarketId;
  readonly line: Line;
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
  danger: Danger | null,
  facts: Facts,
  market: Market | undefined,
  equity: Dec | null,
  usual: Dec | null,
): LinePress {
  if (cover.is === 'fired') return { open: 'desk', market: pos.market };
  if (danger?.fix) return danger.fix;
  const walk = val(facts.walk) ?? val(facts.leaving)?.walk ?? null;
  if (walk?.is === 'not yet' && walk.fix && 'market' in walk.fix && walk.fix.market === pos.market) return walk.fix;
  const leavingFix = val(facts.leaving)?.fix ?? null;
  if (leavingFix && 'market' in leavingFix && leavingFix.market === pos.market) return leavingFix;
  if (cover.is === 'part') {
    const rest = coverAll(pos);
    if (rest) return rest;
  }
  return proposeStop(pos, market, equity, usual) ?? { open: 'stop', market: pos.market };
}

function positionCandidate(
  pos: Position,
  facts: Facts,
  dangers: readonly Danger[] | null,
  markets: readonly Market[] | null,
  equity: Dec | null,
  usual: Dec | null,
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
    const stake = isDec(pos.value) && sign(pos.value) > 0 ? pos.value : '0';
    return {
      rank: 1,
      stake,
      market: pos.market,
      line: {
        id: `leave:${pos.market}:unread`,
        moment: 'leave',
        urgency: 'unprotected',
        words: `${coin} stops can’t be read right now.`,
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
    const cost =
      danger?.cost !== null && danger?.cost !== undefined && isDec(danger.cost) && sign(danger.cost) > 0
        ? danger.cost
        : isDec(pos.mark) && sign(pos.mark) > 0
          ? mul(leftSize, pos.mark, 'ceil')
          : pos.value;
    if (!isDec(cost) || sign(cost) <= 0) {
      return {
        rank: 0,
        stake: '0',
        market: pos.market,
        line: {
          id: `leave:${pos.market}:stop-fired`,
          moment: 'leave',
          urgency: 'unprotected',
          words: `${coin} stop fired and is still closing. No price is guaranteed.`,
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
        words: `${coin} stop fired with ${usd(cost)} still open. No price is guaranteed.`,
        button: 'Check trade',
        press: { open: 'desk', market: pos.market },
        stake: cost,
        until: null,
        figures,
        market: pos.market,
      },
    };
  }

  const press = fixForPosition(pos, cover, danger, facts, market, equity, usual);
  const bareSize = cover.is === 'part' ? cover.bare : pos.size;

  // Reuse `danger.cost` first. If `danger` explicitly reports `cost: null`, stay honest instead of inventing one.
  const cost: Dec | null = danger
    ? danger.cost !== null && isDec(danger.cost) && sign(danger.cost) > 0
      ? danger.cost
      : null
    : fallbackCost(pos, bareSize);

  const kindTag = cover.is === 'late' || danger?.kind === 'late stop' ? 'late-stop' : cover.is === 'part' ? 'part-stop' : 'no-stop';
  const button = kindTag === 'late-stop' ? 'Move stop' : kindTag === 'part-stop' ? 'Cover it' : 'Add a stop';

  if (cost === null) {
    const words =
      kindTag === 'late-stop'
        ? `${coin} stop comes after liquidation. What that could cost can’t be read right now.`
        : kindTag === 'part-stop' && cover.is === 'part'
          ? `${coin} stop only covers ${shareCovered(cover, pos.size)}. What the rest could cost can’t be read right now.`
          : `${coin} has no stop. What a bad night could cost can’t be read right now.`;
    return {
      rank: 0,
      stake: '0',
      market: pos.market,
      line: {
        id: `leave:${pos.market}:${kindTag}`,
        moment: 'leave',
        urgency: 'unprotected',
        words,
        button,
        press,
        stake: '0',
        until: null,
        unread: true,
        market: pos.market,
      },
    };
  }

  const words =
    kindTag === 'late-stop'
      ? `${coin} stop comes after liquidation. A bad move could cost you ${usd(cost)}.`
      : kindTag === 'part-stop' && cover.is === 'part'
        ? `${coin} stop only covers ${shareCovered(cover, pos.size)}. The rest could cost you ${usd(cost)}.`
        : `${coin} has no stop. A bad night could cost you ${usd(cost)}.`;

  return {
    rank: 0,
    stake: cost,
    market: pos.market,
    line: {
      id: `leave:${pos.market}:${kindTag}`,
      moment: 'leave',
      urgency: 'unprotected',
      words,
      button,
      press,
      stake: cost,
      until: null,
      figures: [{ name: 'bad_night_cost', amount: cost, unit: 'USDC' }],
      market: pos.market,
    },
  };
}

/** Exact dollar stake of waiting entry orders that could open a position while away. */
function waitingEntryStake(orders: readonly Order[], facts: Facts): Dec | null {
  const quotes = val(facts.quotes);
  let total: Dec = '0';
  for (const order of orders) {
    if (order.closesOnly || order.role === 'stop' || order.role === 'target') continue;
    const rem = waitingSize(order);
    const px = order.price ?? order.trigger ?? quotes?.[order.market]?.mark ?? null;
    if (!isDec(rem) || sign(rem) <= 0 || !px || !isDec(px) || sign(px) <= 0) continue;
    const notional = mul(rem, px, 'ceil');
    total = round(sub(total, `-${notional}`), 8, 'ceil');
  }
  return sign(total) > 0 ? total : null;
}

/**
 * Pure speaker for "Before you go" (`leave`).
 * Speaks at any hour when an open trade is unprotected or the walk-away judge flags an issue; silent when calm.
 */
export function leave(facts: Facts): Line | null {
  if (facts.mode === 'watching') return null;

  const positions = val(facts.positions);
  const dangers = val(facts.dangers);
  const markets = val(facts.markets);
  const account = val(facts.account);
  const equity =
    account && !account.unread?.includes('equity') && isDec(account.equity) && sign(account.equity) > 0 ? account.equity : null;
  const usual = val(facts.usualStop);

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
  const candidates: UnprotectedCandidate[] = [];
  for (const pos of positions) {
    const candidate = positionCandidate(pos, facts, dangers, markets, equity, usual);
    if (candidate) candidates.push(candidate);
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.rank - b.rank || cmp(b.stake, a.stake) || (a.market < b.market ? -1 : a.market > b.market ? 1 : 0));
    return candidates[0]!.line;
  }

  // All open positions have whole stops (or none are open). Check the night's walk-away judge (`live/risk/walk.ts`).
  const walk = val(facts.walk) ?? val(facts.leaving)?.walk ?? null;
  if (!walk) return null;

  if (walk.is === 'not yet') {
    const fix = walk.fix;
    const market = fix && 'market' in fix && typeof fix.market === 'string' ? fix.market : null;
    const orders = val(facts.orders) ?? [];
    let stake: Dec | null = null;
    if (fix?.do === 'cancel') {
      const targetIds = fix.orders === 'all' ? null : new Set(fix.orders);
      const matched = orders.filter((o) => (targetIds ? targetIds.has(o.id) : !fix.market || o.market === fix.market));
      stake = waitingEntryStake(matched, facts);
    }
    if (stake === null) {
      const posStake = positions.reduce<Dec>((acc, p) => (isDec(p.value) && sign(p.value) > 0 ? sub(acc, `-${p.value}`) : acc), '0');
      if (sign(posStake) > 0) stake = posStake;
    }
    const button = fix?.do === 'cancel' ? 'Cancel waiting' : fix?.do === 'protect' ? 'Add a stop' : 'Check trades';
    const press: LinePress = fix ?? { open: 'walk', ...(market ? { market } : {}) };
    if (stake === null || sign(stake) <= 0) {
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
