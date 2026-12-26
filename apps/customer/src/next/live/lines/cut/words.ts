/**
 * Plain-English one-sentence + one-button formatter for BEST CUT (`moment: 'open'`, `urgency: 'forced'`).
 *
 * Reuses `live/risk/words.ts` and `live/orders/words.ts` so every dollar and percent matches the rest of the app.
 * Every sentence traces to exact decimal figures in `Line.figures`. Calm accounts return `null`.
 */
import { dec, SCALE, ZERO, type Scaled } from '../../../../data/decimal.ts';
import type { Dec, MarketId } from '../../../plug.ts';
import type { Line, LineFigure } from '../../../plug/lines.ts';
import { lineId } from '../speakers.ts';
import { coinOf } from '../../orders/words.ts';
import { cash, pct } from '../../risk/words.ts';
import type { OrdinaryFallDirection } from './ordinary-fall.ts';
import type { BestCutResult, PoolCutPlan, SingleTradeCut } from './solver.ts';

export interface FallLabel {
  /** Exact adverse move share, e.g. `"0.08"` for 8%. */
  readonly headlineMove: Dec;
  readonly direction: OrdinaryFallDirection;
}

export interface CutWordsOptions {
  /** Headline move description from `ordinaryFall` (or caller-supplied crash label). */
  readonly fall?: FallLabel | null;
  /** When true (e.g. while initial history is still loading), stay silent instead of showing an unread notice. */
  readonly quietOnUnknown?: boolean;
}

/** Format a fall share cleanly: "An 8% drop", "A 12.5% rise", "An 8% move". */
function fallLead(fall: FallLabel | null | undefined): string {
  if (!fall) return 'A usual week’s move';
  const share = dec(fall.headlineMove);
  if (share === null || share <= ZERO) return 'A usual week’s move';
  const roundedTenths = (share * 1000n + SCALE / 2n) / SCALE;
  const whole = roundedTenths % 10n === 0n;
  const numText = whole ? `${roundedTenths / 10n}%` : `${roundedTenths / 10n}.${roundedTenths % 10n}%`;
  const lead = numText.startsWith('8') || numText === '11%' || numText === '18%' ? 'An' : 'A';
  const noun = fall.direction === 'drop' ? 'drop' : fall.direction === 'rise' ? 'rise' : 'move';
  return `${lead} ${numText} ${noun}`;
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

function singleCutPhrasing(plan: SingleTradeCut): { readonly ask: string; readonly button: string } {
  const coin = coinOf(plan.symbol);
  const full = plan.share === '1';
  const verb = plan.side === 'long' ? 'Sell' : 'Buy back';
  const shortVerb = plan.side === 'long' ? 'Sell' : 'Close';
  if (full) {
    return {
      ask: `Close ${coin}?`,
      button: `Close ${coin}`,
    };
  }
  const dollars = cash(dec(plan.cutNotional) ?? ZERO);
  return {
    ask: `${verb} ${dollars} of ${coin}?`,
    button: `${shortVerb} ${dollars} of ${coin}`,
  };
}

function plainUnknown(raw: string | undefined): string {
  if (!raw) return 'Your open trades can’t be checked against a usual week’s move right now.';
  const low = raw.toLowerCase();
  if (low.includes('portfolio margin')) return 'Portfolio margin accounts can’t be checked against a drop here yet.';
  if (low.includes('history') || low.includes('past prices')) return 'Not enough past prices yet to check your open trades against a drop.';
  if (low.includes('order book') || low.includes('depth')) return 'Order book depth isn’t enough right now to price a safe cut.';
  if (low.includes('fee')) return 'Trading fees aren’t loaded yet, so a safe cut can’t be checked.';
  if (low.includes('margin') || low.includes('tier') || low.includes('equity'))
    return 'The exchange’s margin figures aren’t fully loaded right now.';
  return 'Your open trades can’t be checked against a usual week’s move right now.';
}

function figuresOf(plan: PoolCutPlan, fall: FallLabel | null | undefined): readonly LineFigure[] {
  const base: LineFigure[] = [];
  if (fall && (dec(fall.headlineMove) ?? ZERO) > ZERO) {
    base.push({ name: 'fall', amount: fall.headlineMove, unit: 'share' });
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

  const lead = fallLead(options.fall);

  if (result.status === 'blocked') {
    const affected = tradesAffected(result.symbols);
    return {
      id: lineId('open', `blocked:${result.symbols.join(',')}`),
      moment: 'open',
      urgency: 'forced',
      words: `${lead} would close ${affected}. Orders are paused there right now.`,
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
      words: `${lead} would close ${affected}. Closing open trades isn’t enough while resting orders stay.`,
      button: null,
      press: null,
      stake: result.stake,
      until: null,
      market: result.symbols[0] ?? null,
    };
  }

  const { best } = result;
  const affected = tradesAffected(best.savesSymbols);
  const figures = figuresOf(best, options.fall);

  if (best.kind === 'single') {
    const { ask, button } = singleCutPhrasing(best);
    return {
      id: lineId('open', `${best.symbol}:${best.cutBase}`),
      moment: 'open',
      urgency: 'forced',
      words: `${lead} would close ${affected}. ${ask}`,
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
  const label = full ? `Close ${affected}` : `Cut ${affected} by ${shareText}`;
  return {
    id: lineId('open', `pool:${best.symbols.join(',')}:${best.share}`),
    moment: 'open',
    urgency: 'forced',
    words: `${lead} would close ${affected}. ${label}?`,
    button: label,
    press: best.draft,
    stake: best.stake,
    until: null,
    figures,
    market: null,
  };
}

/** Format a percentage share using `live/risk/words.ts` (re-exported for callers/tests). */
export const formatCutShare = (share: Scaled): string => pct(share);
