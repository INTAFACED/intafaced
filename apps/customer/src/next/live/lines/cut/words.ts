/**
 * Plain-English one-line + button + review-sentence formatter for BEST CUT (`moment: 'open'`, `urgency: 'forced'`).
 *
 * Leads with the real drop/rise that force-sells/force-closes the trade(s) right now (never hiding an 8.8% cliff behind
 * a 24.2% past day), cites the real historical worst day and date as the reason ("SOL force-sells on an 8.8% drop.
 * On 4 December it fell 24.2%. Sell $52,307?"), and explains on the review screen in plain words what the press buys
 * ("Now an 8.8% drop force-sells SOL. After this, a 24.8% drop does.").
 */
import { dec, SCALE, ZERO, type Scaled } from '../../../../data/decimal.ts';
import type { Dec, MarketId, Time } from '../../../plug.ts';
import type { Line, LineFigure } from '../../../plug/lines.ts';
import { lineId } from '../speakers.ts';
import { coinOf } from '../../orders/words.ts';
import { cash, pct } from '../../risk/words.ts';
import type { FallBasis, OrdinaryFallDirection } from './ordinary-fall.ts';
import type { BestCutResult, PoolCutPlan, PoolDropBenefit, SingleTradeCut } from './solver.ts';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export interface FallLabel {
  /** Exact adverse move share, e.g. `"0.242"` for 24.2%. */
  readonly headlineMove: Dec;
  readonly direction: OrdinaryFallDirection;
  readonly basis?: FallBasis;
  /** UTC ms timestamp of the real past day/window start (formatted as e.g. `"4 December"`). */
  readonly dateMs?: Time;
}

export interface CutWordsOptions {
  /** Headline move description from `worstDayTogether` / `worstWeekTogether` / `ordinaryFall`. */
  readonly fall?: FallLabel | null;
  /** Exact before/after liquidation drop benefit computed by `poolLiquidationDrop`. */
  readonly benefit?: PoolDropBenefit | null;
  /** When true (e.g. while initial history is still loading), stay silent instead of showing an unread notice. */
  readonly quietOnUnknown?: boolean;
}

function articleFor(numText: string): 'A' | 'An' {
  return numText.startsWith('8') || numText.startsWith('11') || numText.startsWith('18') ? 'An' : 'A';
}

function formatTenthsPct(shareDec: Dec, mode: 'nearest' | 'floor'): string | null {
  const share = dec(shareDec);
  if (share === null || share <= ZERO) return null;
  const tenths = mode === 'floor' ? (share * 1000n) / SCALE : (share * 1000n + SCALE / 2n) / SCALE;
  if (tenths <= 0n) return '0.1%';
  const whole = tenths % 10n === 0n;
  return whole ? `${tenths / 10n}%` : `${tenths / 10n}.${tenths % 10n}%`;
}

function dayMonthUtc(ms: Time | undefined): string | null {
  if (ms === undefined || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const month = MONTHS[d.getUTCMonth()];
  return month ? `${d.getUTCDate()} ${month}` : null;
}

/** Format a fall share cleanly: "A 10% drop", "An 8% drop", "An 18.7% rise" (floored to 0.1% so it never exceeds afterDrop). */
function fallLead(fall: FallLabel | null | undefined): string {
  const fallback =
    fall?.basis === 'worst-day' ? 'Last year’s worst day' : fall?.basis === 'worst-week' ? 'Last year’s worst week' : 'A bad move';
  if (!fall) return fallback;
  const numText = formatTenthsPct(fall.headlineMove, 'floor');
  if (!numText) return fallback;
  const noun = fall.direction === 'drop' ? 'drop' : fall.direction === 'rise' ? 'rise' : 'move';
  return `${articleFor(numText)} ${numText} ${noun}`;
}

function tradesAffected(symbols: readonly MarketId[]): string {
  if (symbols.length === 1) return coinOf(symbols[0]!);
  if (symbols.length === 2) return 'both trades';
  return `all ${symbols.length} trades`;
}

function exactSharePct(shareDec: Dec): string {
  const s = dec(shareDec);
  if (s === null || s <= ZERO) return '0%';
  if (s >= SCALE) return 'all';
  // Round up to 0.1% / 1% conservatively so the shown share never understates the cut.
  const bpsUp = (s * 10_000n + SCALE - 1n) / SCALE;
  if (bpsUp % 100n === 0n) return `${bpsUp / 100n}%`;
  const tenthsUp = (bpsUp + 9n) / 10n;
  return tenthsUp % 10n === 0n ? `${tenthsUp / 10n}%` : `${tenthsUp / 10n}.${tenthsUp % 10n}%`;
}

function forcedVerb(direction: OrdinaryFallDirection | undefined, plural: boolean): string {
  if (direction === 'drop') return plural ? 'force-sell' : 'force-sells';
  return plural ? 'force-close' : 'force-closes';
}

function forcedBaseVerb(direction: OrdinaryFallDirection | undefined): string {
  return direction === 'drop' ? 'force-sell' : 'force-close';
}

/** Lead sentence naming the real move that force-sells/force-closes the trade(s) right now (never hiding e.g. 8.8% behind 24.2%). */
function realDangerLead(savesSymbols: readonly MarketId[], benefit: PoolDropBenefit): string {
  const beforePct = formatTenthsPct(benefit.beforeDrop, 'nearest');
  const single = savesSymbols.length === 1;
  const coin = single ? coinOf(savesSymbols[0]!) : null;

  if (!beforePct) {
    if (single) return `${coin} is at forced close right now.`;
    if (savesSymbols.length === 2) return 'Both trades are at forced close right now.';
    return `All ${savesSymbols.length} trades are at forced close right now.`;
  }

  const art = articleFor(beforePct).toLowerCase();
  const noun = benefit.direction === 'rise' ? 'rise' : benefit.direction === 'drop' ? 'drop' : 'move';
  const verb = forcedVerb(benefit.direction, !single);
  const subject = single ? coin : savesSymbols.length === 2 ? 'Both trades' : `All ${savesSymbols.length} trades`;
  return `${subject} ${verb} on ${art} ${beforePct} ${noun}.`;
}

/** Historical reason sentence naming the actual past worst day and date (e.g. "On 4 December it fell 24.2%."). */
function pastReasonSentence(savesSymbols: readonly MarketId[], fall: FallLabel | null | undefined): string | null {
  if (!fall) return null;
  const movePct = formatTenthsPct(fall.headlineMove, 'floor');
  if (!movePct) return null;
  const single = savesSymbols.length === 1;
  const dateStr = dayMonthUtc(fall.dateMs);
  const pastVerb = fall.direction === 'drop' ? 'fell' : fall.direction === 'rise' ? 'rose' : 'moved';

  if (dateStr && (fall.basis === undefined || fall.basis === 'worst-day')) {
    return `On ${dateStr} ${single ? 'it' : 'they'} ${pastVerb} ${movePct}.`;
  }
  if (fall.basis === 'worst-day') {
    const noun = fall.direction === 'drop' ? 'drop' : fall.direction === 'rise' ? 'rise' : 'move';
    return `${single ? 'Its' : 'Their'} worst day this year was ${articleFor(movePct).toLowerCase()} ${movePct} ${noun}.`;
  }
  return null;
}

function singleCutPhrasing(plan: SingleTradeCut, omitCoinInPartial: boolean): { readonly ask: string; readonly button: string } {
  const coin = coinOf(plan.symbol);
  const full = plan.share === '1';
  const verb = plan.side === 'long' ? 'Sell' : 'Buy back';
  const shortVerb = plan.side === 'long' ? 'Sell' : 'Buy';
  if (full) {
    return {
      ask: `Close ${coin}?`,
      button: `Close ${coin}`,
    };
  }
  const dollars = cash(dec(plan.cutNotional) ?? ZERO);
  return {
    ask: omitCoinInPartial ? `${verb} ${dollars}?` : `${verb} ${dollars} of ${coin}?`,
    button: `${shortVerb} ${dollars}`,
  };
}

function plainUnknown(raw: string | undefined): string {
  if (!raw) return 'Your open trades can’t be checked against a bad day right now.';
  const low = raw.toLowerCase();
  if (low.includes('portfolio margin')) return 'This account type can’t be checked against a drop here yet.';
  if (low.includes('history') || low.includes('past prices')) return 'Not enough past prices yet to check your open trades.';
  if (low.includes('order book') || low.includes('depth')) return 'Not enough live buyers or sellers right now to price a safe cut.';
  if (low.includes('fee')) return 'Trading fees aren’t loaded yet, so a safe cut can’t be checked.';
  if (low.includes('margin') || low.includes('tier') || low.includes('equity'))
    return 'The exchange’s account figures aren’t fully loaded right now.';
  return 'Your open trades can’t be checked against a bad day right now.';
}

function figuresOf(
  plan: PoolCutPlan,
  fall: FallLabel | null | undefined,
  benefit: PoolDropBenefit | null | undefined,
): readonly LineFigure[] {
  const base: LineFigure[] = [];
  if (fall && (dec(fall.headlineMove) ?? ZERO) > ZERO) {
    base.push({ name: 'fall', amount: fall.headlineMove, unit: 'share' });
  }
  if (benefit) {
    base.push({ name: 'beforeDrop', amount: benefit.beforeDrop, unit: 'share' });
    if (benefit.afterDrop !== null) {
      base.push({ name: 'afterDrop', amount: benefit.afterDrop, unit: 'share' });
    }
  }
  base.push({ name: 'stake', amount: plan.stake, unit: 'USDC' });
  if (plan.kind === 'single') {
    base.push(
      { name: 'cutBase', amount: plan.cutBase, unit: 'size' },
      { name: 'cutNotional', amount: plan.cutNotional, unit: 'USDC' },
      { name: 'exitCost', amount: plan.exitCost, unit: 'USDC' },
      { name: 'equityAfter', amount: plan.equityAfterFall, unit: 'USDC' },
      { name: 'mmAfter', amount: plan.mmAfterFall, unit: 'USDC' },
    );
  } else {
    base.push(
      { name: 'share', amount: plan.share, unit: 'share' },
      { name: 'cutNotional', amount: plan.totalCutNotional, unit: 'USDC' },
      { name: 'exitCost', amount: plan.totalExitCost, unit: 'USDC' },
      { name: 'equityAfter', amount: plan.equityAfterFall, unit: 'USDC' },
      { name: 'mmAfter', amount: plan.mmAfterFall, unit: 'USDC' },
    );
  }
  return base;
}

/**
 * Plain one-thought explanation shown on the review screen saying exactly what the press buys:
 * e.g. `"Now a 7.6% drop force-sells both trades. After this, a 10% drop does."`
 * Avoids the `"it takes X%"` idiom (which non-native beginners read as a fee) and rounds `afterDrop`
 * conservatively DOWN so the review never overstates how much drop the cut buys.
 */
export function reviewCutSentence(
  savesSymbolsOrPlan: readonly MarketId[] | Pick<PoolCutPlan, 'savesSymbols'>,
  benefit: PoolDropBenefit | null | undefined,
): string | null {
  if (!benefit) return null;
  const savesSymbols: readonly MarketId[] = 'savesSymbols' in savesSymbolsOrPlan ? savesSymbolsOrPlan.savesSymbols : savesSymbolsOrPlan;
  const noun = benefit.direction === 'rise' ? 'rise' : benefit.direction === 'drop' ? 'drop' : 'move';
  const verb3p = forcedVerb(benefit.direction, false);
  const baseVerb = forcedBaseVerb(benefit.direction);
  const affected = tradesAffected(savesSymbols);
  const beforePct = formatTenthsPct(benefit.beforeDrop, 'nearest');

  let beforeClause: string;
  if (!beforePct) {
    if (savesSymbols.length === 1) beforeClause = `${affected} is at forced close right now.`;
    else if (savesSymbols.length === 2) beforeClause = 'Both trades are at forced close right now.';
    else beforeClause = `All ${savesSymbols.length} trades are at forced close right now.`;
  } else {
    const art = articleFor(beforePct).toLowerCase();
    beforeClause = `Now ${art} ${beforePct} ${noun} ${verb3p} ${affected}.`;
  }

  if (benefit.closedAllInPool) {
    if (savesSymbols.length === 1) return `${beforeClause} After this, ${affected} is closed.`;
    return `${beforeClause} After this, all of them are closed.`;
  }

  if (benefit.afterSurvivesFull) {
    return `${beforeClause} After this, even a 100% ${noun} won’t ${baseVerb} what’s left.`;
  }

  if (benefit.afterMoreThan !== null) {
    const bound = formatTenthsPct(benefit.afterMoreThan, 'floor');
    if (!bound) return null;
    const art = articleFor(bound).toLowerCase();
    const target = savesSymbols.length === 1 ? affected : 'what’s left';
    return `${beforeClause} After this, even ${art} ${bound} ${noun} won’t ${baseVerb} ${target}.`;
  }

  if (benefit.afterDrop === null) return null;
  const afterPct = formatTenthsPct(benefit.afterDrop, 'floor');
  if (!afterPct) return null;
  const afterArt = articleFor(afterPct).toLowerCase();

  if (benefit.singleRemainingSymbol !== null) {
    const coin = coinOf(benefit.singleRemainingSymbol);
    return `${beforeClause} After this, ${afterArt} ${afterPct} ${noun} ${verb3p} ${coin}.`;
  }

  return `${beforeClause} After this, ${afterArt} ${afterPct} ${noun} does.`;
}

/** Convert a `BestCutResult` into the single ONE LINE contract `Line | null`. */
export function bestCutLine(result: BestCutResult, options: CutWordsOptions = {}): Line | null {
  if (result.status === 'safe') return null;

  if (result.status === 'unknown') {
    if (options.quietOnUnknown) return null;
    return {
      id: lineId('open', 'unread'),
      moment: 'open',
      urgency: 'forced',
      words: plainUnknown(result.reasons[0]),
      button: null,
      press: null,
      stake: '0',
      until: null,
      unread: true,
      market: null,
    };
  }

  const leadFallback = fallLead(options.fall);
  const fallbackVerb = forcedBaseVerb(options.fall?.direction);

  if (result.status === 'blocked') {
    const affected = tradesAffected(result.symbols);
    return {
      id: lineId('open', `blocked:${result.symbols.join(',')}`),
      moment: 'open',
      urgency: 'forced',
      words: `${leadFallback} would ${fallbackVerb} ${affected}. Orders are paused there right now.`,
      button: null,
      press: null,
      stake: result.stake,
      until: null,
      market: result.symbols[0] ?? null,
    };
  }

  if (result.status === 'cannot_survive') {
    const affected = tradesAffected(result.symbols);
    return {
      id: lineId('open', `all:${result.symbols.join(',')}`),
      moment: 'open',
      urgency: 'forced',
      words: `${leadFallback} would ${fallbackVerb} ${affected}. Closing open trades isn’t enough while resting orders stay.`,
      button: null,
      press: null,
      stake: result.stake,
      until: null,
      market: result.symbols[0] ?? null,
    };
  }

  const { best } = result;
  const affected = tradesAffected(best.savesSymbols);
  const figures = figuresOf(best, options.fall, options.benefit);
  const hasRealDropLead = Boolean(options.benefit);

  const prefixParts: string[] = [];
  if (options.benefit) {
    prefixParts.push(realDangerLead(best.savesSymbols, options.benefit));
    const reason = pastReasonSentence(best.savesSymbols, options.fall);
    if (reason) prefixParts.push(reason);
  } else {
    prefixParts.push(`${leadFallback} would ${fallbackVerb} ${affected}.`);
  }
  const prefix = prefixParts.join(' ');

  if (best.kind === 'single') {
    const omitCoinInPartial = hasRealDropLead && best.savesSymbols.length === 1 && best.savesSymbols[0] === best.symbol;
    const { ask, button } = singleCutPhrasing(best, omitCoinInPartial);
    return {
      id: lineId('open', `${best.symbol}:${best.cutBase}`),
      moment: 'open',
      urgency: 'forced',
      words: `${prefix} ${ask}`,
      button,
      press: best.draft,
      stake: best.stake,
      until: null,
      figures,
      market: best.symbol,
    };
  }

  const shareText = best.share === '1' ? null : exactSharePct(best.share);
  const full = shareText === null;
  const ask = full
    ? best.savesSymbols.length === 2
      ? 'Close both?'
      : `Close ${affected}?`
    : best.savesSymbols.length === 2
      ? `Cut both by ${shareText}?`
      : `Cut all by ${shareText}?`;
  const button = full ? (best.savesSymbols.length === 2 ? 'Close both' : 'Close all') : `Cut ${shareText}`;
  return {
    id: lineId('open', `pool:${best.symbols.join(',')}:${best.share}`),
    moment: 'open',
    urgency: 'forced',
    words: `${prefix} ${ask}`,
    button,
    press: best.draft,
    stake: best.stake,
    until: null,
    figures,
    market: null,
  };
}

/** Format a percentage share using `live/risk/words.ts` (re-exported for callers/tests). */
export const formatCutShare = (share: Scaled): string => pct(share);
