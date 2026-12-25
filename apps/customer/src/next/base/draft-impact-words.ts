/**
 * One sentence beside the order telling a person which other trades or upcoming bills this order puts in danger,
 * and the smallest cut that keeps them safe. Quiet when safe; honest when something cannot be checked.
 */
import type { Dec, DraftImpact } from '../plug.ts';
import { cmp, mul, round, toStep } from './dec.ts';
import { money, percent } from './format.ts';

export interface ImpactSentence {
  /** One plain sentence for the ticket, never more. */
  readonly sentence: string;
  /** True for concrete danger; false for an honest unknown notice. */
  readonly warn: boolean;
  /** Short button label for the smallest safe cut, or null when skipping/unknown. */
  readonly cutLabel: string | null;
  /** Exact largest safe size in base units (already on the market's sizeStep). */
  readonly safeBase: Dec | null;
  /** Conservative dollar amount (floored to whole cents) corresponding to `safeBase`, when price is known. */
  readonly safeQuote: Dec | null;
}

export interface ImpactWordOptions {
  /** Base asset symbol of the drafted market, e.g. "BTC". */
  readonly base: string;
  /** Conservative sizing price (`limit` for limit orders, fill/mark for market orders) used to derive a safe quote cut. */
  readonly price?: Dec | null;
  /** Whether the form writes coins or USD when the cut button is clicked. Defaults to `'usd'`. */
  readonly unit?: 'usd' | 'coin';
  /** Whether the account has at least one other open position or at least one upcoming bill to check. */
  readonly hasContext?: boolean;
  /** True when a non-zero draft exists, so a missing `impact` with context still shows an honest unknown notice. */
  readonly sized?: boolean;
}

const coinName = (market: string): string => market.replace(/^[a-z0-9]+:/i, '').replace(/-(?:PERP|USDC|USDH|USDT)$/i, '');

/** Format a dollar amount conservatively (rounding UP to whole cents so sub-cent shortfalls like $0.004 show as $0.01, never $0.00). */
const shortUsd = (amount: Dec): string => {
  const up = cmp(amount, '0') > 0 && cmp(amount, '0.01') < 0 ? '0.01' : round(amount, 2, 'ceil');
  const whole = cmp(up, '1000') >= 0 && round(up, 0, 'floor') === round(up, 0, 'ceil');
  return `$${money(up, { places: whole ? 0 : 2 })}`;
};

/** Format a regular dollar amount (for cut labels and whole-dollar figures). */
const usd = (amount: Dec): string =>
  `$${money(amount, { places: cmp(amount, '1000') >= 0 && round(amount, 0, 'floor') === round(amount, 0, 'ceil') ? 0 : 2 })}`;

/** Format a liquidation price without ever rounding sub-dollar coins down to a false $0.00. */
const priceUsd = (amount: Dec): string => {
  if (cmp(amount, '1') >= 0) return usd(amount);
  if (cmp(amount, '0') <= 0) return '$0';
  const trimmed = round(amount, 6, 'half-up')
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
  return `$${trimmed === '0' ? round(amount, 8, 'ceil').replace(/(\.\d*?[1-9])0+$/, '$1') : trimmed}`;
};

const dueWords = (days: number): string => (days < 0 ? 'overdue' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days}d`);

/** Translate internal engine unknown reasons into short plain English without exposing jargon. */
function plainUnknownReason(raw: string | undefined): string {
  if (!raw) return '';
  const low = raw.toLowerCase();
  if (low.includes('portfolio margin')) return 'portfolio margin accounts can’t be checked here yet';
  if (low.includes('conditional entry') || low.includes('trigger price'))
    return 'trigger orders only take margin once their trigger price is reached';
  if (low.includes('margin mode')) return 'the margin mode for this market hasn’t loaded yet';
  if (low.includes('open orders')) return 'your open orders haven’t loaded yet';
  if (low.includes('funding')) return 'funding rates aren’t loaded yet';
  if (low.includes('withdrawable') || low.includes('outside cash') || low.includes('cash'))
    return 'your available cash isn’t fully loaded yet';
  if (low.includes('order book') || low.includes('book') || low.includes('depth')) return 'the order book isn’t loaded yet';
  if (low.includes('withdrawal floor') || low.includes('tier') || low.includes('margin') || low.includes('fee'))
    return 'the exchange’s margin rules aren’t loaded yet';
  if (low.includes('mark') || low.includes('price')) return 'live prices aren’t fully loaded yet';
  if (low.includes('bill')) return 'one of your saved bills can’t be read';
  return 'some account figures aren’t loaded yet';
}

function cutTail(
  impact: DraftImpact,
  targetWord: string,
  opts: ImpactWordOptions,
): { tail: string; cutLabel: string | null; safeBase: Dec | null; safeQuote: Dec | null } {
  const { smallestCut } = impact;
  const alreadyShort = impact.billsInDanger.some((b) => b.shortfallBefore !== null && cmp(b.shortfallBefore, '0') > 0);
  if (smallestCut.is === 'skip_order') {
    return {
      tail: alreadyShort ? ' Skip this order to avoid making it worse.' : ` Skip this order to keep ${targetWord} safe.`,
      cutLabel: null,
      safeBase: '0',
      safeQuote: '0',
    };
  }
  if (smallestCut.is !== 'cut' || smallestCut.maxSafeSize === null) {
    const partial = impact.unknownReasons.length > 0 ? ' Other checks unavailable right now.' : '';
    return { tail: partial, cutLabel: null, safeBase: null, safeQuote: null };
  }
  const safeBase = smallestCut.maxSafeSize;
  const safeQuote = opts.price && cmp(opts.price, '0') > 0 ? toStep(mul(safeBase, opts.price, 'floor'), '0.01', 'floor') : null;
  const cutAmount =
    opts.unit === 'coin' && smallestCut.minCutBase
      ? `${smallestCut.minCutBase} ${opts.base}`
      : smallestCut.minCutQuote && cmp(smallestCut.minCutQuote, '0') > 0
        ? usd(smallestCut.minCutQuote)
        : smallestCut.minCutBase
          ? `${smallestCut.minCutBase} ${opts.base}`
          : null;
  const label =
    opts.unit === 'coin'
      ? `Cut to ${safeBase} ${opts.base}`
      : safeQuote && cmp(safeQuote, '0') > 0
        ? `Cut to ${usd(safeQuote)}`
        : `Cut to ${safeBase} ${opts.base}`;
  const below = smallestCut.belowMinOrder ? ' (below minimum order)' : '';
  return {
    tail: cutAmount ? ` Cut by ${cutAmount} to keep ${targetWord} safe${below}.` : '',
    cutLabel: smallestCut.belowMinOrder ? null : label,
    safeBase,
    safeQuote,
  };
}

function tradeClause(t: DraftImpact['tradesInDanger'][number]): string {
  const name = coinName(t.market);
  if (t.reasons.includes('liquidated_now')) return `liquidates ${name} now`;
  if (t.reasons.includes('stop_invalidated')) {
    return t.liqAfter ? `pulls ${name} liquidation to ${priceUsd(t.liqAfter)}, past its stop` : `pulls ${name} liquidation past its stop`;
  }
  if (t.reasons.includes('near_liquidation')) {
    const away = t.roomAfter ? ` (${percent(t.roomAfter, { plus: false, places: 1 })} away)` : '';
    return t.liqAfter ? `pulls ${name} liquidation to ${priceUsd(t.liqAfter)}${away}` : `pulls ${name} close to liquidation${away}`;
  }
  if (t.reasons.includes('liquidated_in_crash')) return `would liquidate ${name} in a crash`;
  return `puts ${name} in danger`;
}

/** Turn a `DraftImpact` into one plain sentence beside the order, or `null` when safe / quiet. */
export function impactLine(impact: DraftImpact | undefined, opts: ImpactWordOptions): ImpactSentence | null {
  if (!impact) {
    if (opts.sized && opts.hasContext) {
      return {
        sentence: 'Other trades and bills can’t be checked right now.',
        warn: false,
        cutLabel: null,
        safeBase: null,
        safeQuote: null,
      };
    }
    return null;
  }
  if (impact.status === 'safe') return null;

  if (impact.status === 'unknown') {
    if (opts.hasContext === false) return null;
    const why = plainUnknownReason(impact.unknownReasons[0]);
    return {
      sentence: why ? `Other trades and bills can’t be checked right now: ${why}.` : 'Other trades and bills can’t be checked right now.',
      warn: false,
      cutLabel: null,
      safeBase: null,
      safeQuote: null,
    };
  }

  const trades = impact.tradesInDanger;
  const bills = impact.billsInDanger;
  if (trades.length === 0 && bills.length === 0) return null;

  const firstBill = bills[0];
  const firstTrade = trades[0];

  if (firstBill && firstTrade) {
    const moreBills = bills.length > 1 ? ` and ${bills.length - 1} more ${bills.length === 2 ? 'bill' : 'bills'}` : '';
    const billShort = firstBill.shortfallAfter ? ` ${shortUsd(firstBill.shortfallAfter)} short` : ' short';
    const moreTrades = trades.length > 1 ? ` and ${trades.length - 1} more` : '';
    const lead = `Puts ${firstBill.name} (${dueWords(firstBill.dueDays)})${moreBills}${billShort} and ${tradeClause(firstTrade)}${moreTrades}.`;
    const targetWord = bills.length + trades.length > 2 ? 'them' : 'both';
    const { tail, cutLabel, safeBase, safeQuote } = cutTail(impact, targetWord, opts);
    return { sentence: `${lead}${tail}`, warn: true, cutLabel, safeBase, safeQuote };
  }

  if (firstBill) {
    const more = bills.length > 1 ? ` and ${bills.length - 1} more ${bills.length === 2 ? 'bill' : 'bills'}` : '';
    const shortStr = firstBill.shortfallAfter ? ` ${shortUsd(firstBill.shortfallAfter)} short` : ' short';
    const beforeLiq = firstBill.beforeLiquidation ? ' — before any liquidation' : '';
    const lead = `Puts ${firstBill.name} (${dueWords(firstBill.dueDays)})${more}${shortStr}${beforeLiq}.`;
    const { tail, cutLabel, safeBase, safeQuote } = cutTail(impact, bills.length > 1 ? 'them' : 'it', opts);
    return { sentence: `${lead}${tail}`, warn: true, cutLabel, safeBase, safeQuote };
  }

  if (firstTrade) {
    const clause = tradeClause(firstTrade);
    const cap = clause.charAt(0).toUpperCase() + clause.slice(1);
    const lead =
      trades.length > 1
        ? `Puts ${coinName(firstTrade.market)} and ${trades.length - 1} other ${trades.length === 2 ? 'trade' : 'trades'} in danger.`
        : `${cap}.`;
    const targetWord = trades.length > 1 ? 'them' : coinName(firstTrade.market);
    const { tail, cutLabel, safeBase, safeQuote } = cutTail(impact, targetWord, opts);
    return { sentence: `${lead}${tail}`, warn: true, cutLabel, safeBase, safeQuote };
  }

  return null;
}
