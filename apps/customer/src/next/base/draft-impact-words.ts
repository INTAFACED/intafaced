/**
 * One short sentence beside the order telling a person which other trade or upcoming bill this order puts in danger,
 * and one press that cuts the order to the largest safe size. Quiet when safe; honest when something cannot be checked.
 */
import type { Dec, DraftImpact } from '../plug.ts';
import { abs, add, cmp, mul, round, sub, toStep } from './dec.ts';
import { money, percent } from './format.ts';

export interface ImpactPart {
  readonly text: string;
  /** True only for the missing amount or dangerous liquidation price/distance highlighted in red. */
  readonly red?: boolean;
}

export interface ImpactSentence {
  /** Plain string version (concatenation of parts) for tests and screen readers. */
  readonly sentence: string;
  /** Structured spans so only the missing amount or danger figure renders in red. */
  readonly parts: readonly ImpactPart[];
  /** True for concrete danger; false for an honest unknown notice. */
  readonly warn: boolean;
  /** Short button label for the smallest safe cut, or null when skipping/unknown. */
  readonly cutLabel: string | null;
  /** Exact largest safe size in base units (already on the market's sizeStep). */
  readonly safeBase: Dec | null;
  /** Safe dollar amount corresponding to `safeBase` at the form's sizing price, when known. */
  readonly safeQuote: Dec | null;
}

export interface ImpactWordOptions {
  /** Base asset symbol of the drafted market, e.g. "BTC". */
  readonly base: string;
  /** Form's sizing price (`limit` for limit orders, `worst` for market longs, `price`/bid for market shorts). */
  readonly price?: Dec | null;
  /** Market's base size step, so quote cuts land on the exact `safeBase` lot without oversizing. */
  readonly sizeStep?: Dec | null;
  /** Whether the form writes coins or USD when the cut button is clicked. Defaults to `'usd'`. */
  readonly unit?: 'usd' | 'coin';
  /** Whether the account has at least one other open position or at least one upcoming bill to check. */
  readonly hasContext?: boolean;
  /** True when a non-zero open draft exists, so a missing `impact` with context still shows an honest unknown notice. */
  readonly sized?: boolean;
  /** This desk never works it out: a replay has no bills, and nothing there is read again later. */
  readonly never?: boolean;
  /** Displayed `Available after` on the ticket (in whole cents), so bill shortfalls match the ticket to the cent. */
  readonly availableAfter?: Dec | null;
  /** Exact `preview.after.free` before cent rounding, used to detect whether day-0 withdrawable matches `Available after`. */
  readonly exactAfterFree?: Dec | null;
}

const coinName = (market: string): string => market.replace(/^[a-z0-9]+:/i, '').replace(/-(?:PERP|USDC|USDH|USDT)$/i, '');

/** Format a dollar shortfall conservatively (rounding UP to whole cents so $0.004 shows as $0.01, never $0.00). */
const shortUsd = (amount: Dec): string => {
  const up = cmp(amount, '0') > 0 && cmp(amount, '0.01') < 0 ? '0.01' : round(amount, 2, 'ceil');
  const whole = cmp(up, '1000') >= 0 && round(up, 0, 'floor') === round(up, 0, 'ceil');
  return `$${money(up, { places: whole ? 0 : 2 })}`;
};

/** Format a regular dollar amount (for cut labels). */
const usd = (amount: Dec): string =>
  `$${money(amount, { places: cmp(amount, '1000') >= 0 && round(amount, 0, 'floor') === round(amount, 0, 'ceil') ? 0 : 2 })}`;

/** Format a bare market price (no leading `$`) without rounding sub-dollar coins down to a false `0.00`. */
const priceBare = (amount: Dec): string => {
  if (cmp(amount, '1') >= 0) {
    const whole = cmp(amount, '1000') >= 0 && round(amount, 0, 'floor') === round(amount, 0, 'ceil');
    return money(amount, { places: whole ? 0 : 2 });
  }
  if (cmp(amount, '0') <= 0) return '0';
  const trimmed = round(amount, 6, 'half-up')
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
  return trimmed === '0' ? round(amount, 8, 'ceil').replace(/(\.\d*?[1-9])0+$/, '$1') : trimmed;
};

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
  if (low.includes('cash reserve')) return 'your safe money and bills aren’t loaded yet';
  if (low.includes('withdrawable') || low.includes('outside cash') || low.includes('cash'))
    return 'your available cash isn’t fully loaded yet';
  if (low.includes('order book') || low.includes('book') || low.includes('depth')) return 'the order book isn’t loaded yet';
  if (low.includes('withdrawal floor') || low.includes('tier') || low.includes('margin') || low.includes('fee'))
    return 'the exchange’s margin rules aren’t loaded yet';
  if (low.includes('mark') || low.includes('price')) return 'live prices aren’t fully loaded yet';
  if (low.includes('bill')) return 'one of your saved bills can’t be read';
  return 'some account figures aren’t loaded yet';
}

function quoteForBase(safeBase: Dec, price: Dec | null | undefined, sizeStep: Dec | null | undefined): Dec | null {
  if (!price || cmp(price, '0') <= 0) return null;
  if (sizeStep && cmp(sizeStep, '0') > 0) {
    const up = toStep(mul(safeBase, price, 'ceil'), '0.01', 'ceil');
    const nextLot = mul(add(safeBase, sizeStep), price, 'floor');
    if (cmp(up, nextLot) < 0) return up;
  }
  return toStep(mul(safeBase, price, 'floor'), '0.01', 'floor');
}

function cutChoice(
  impact: DraftImpact,
  opts: ImpactWordOptions,
): { skipTail: string; cutLabel: string | null; safeBase: Dec | null; safeQuote: Dec | null } {
  const { smallestCut } = impact;
  if (smallestCut.is === 'skip_order') {
    return { skipTail: ' Skip this order.', cutLabel: null, safeBase: '0', safeQuote: '0' };
  }
  if (smallestCut.is !== 'cut' || smallestCut.maxSafeSize === null) {
    return { skipTail: '', cutLabel: null, safeBase: null, safeQuote: null };
  }
  const safeBase = smallestCut.maxSafeSize;
  const safeQuote = quoteForBase(safeBase, opts.price, opts.sizeStep);
  const label =
    opts.unit === 'coin'
      ? `Cut to ${safeBase} ${opts.base}`
      : safeQuote && cmp(safeQuote, '0') > 0
        ? `Cut to ${usd(safeQuote)}`
        : `Cut to ${safeBase} ${opts.base}`;
  return {
    skipTail: '',
    cutLabel: smallestCut.belowMinOrder ? null : label,
    safeBase,
    safeQuote,
  };
}

function tradeParts(t: DraftImpact['tradesInDanger'][number], extraTrades: string, joinWithBill: boolean): ImpactPart[] {
  const name = coinName(t.market);
  const label = `${name} ${t.side}`;
  // Behind a price or a distance, "and 1 more trade" would hang on to that figure instead of on to the trade.
  const also = extraTrades ? `, and puts${extraTrades.replace(/^ and/, '')} in danger` : '';
  if (t.reasons.includes('liquidated_now')) {
    return [
      { text: 'Liquidates your ' },
      { text: label, red: true },
      { text: joinWithBill ? `${extraTrades} now` : `${extraTrades} now.` },
    ];
  }
  if (t.reasons.includes('stop_invalidated')) {
    if (t.liqAfter) {
      return [
        { text: `Moves the liquidation of your ${label} to ` },
        { text: priceBare(t.liqAfter), red: true },
        { text: joinWithBill ? '' : `, past your stop${also}.` },
      ];
    }
    return [
      { text: `Moves the liquidation of your ${label} ` },
      { text: 'past your stop', red: true },
      { text: joinWithBill ? '' : `${also}.` },
    ];
  }
  if (t.reasons.includes('near_liquidation')) {
    const away = t.roomAfter ? `${percent(t.roomAfter, { plus: false, places: 1 })} away` : '';
    if (t.liqAfter) {
      const mark = away && !joinWithBill ? `${priceBare(t.liqAfter)}, ${away}` : priceBare(t.liqAfter);
      return [{ text: `Moves the liquidation of your ${label} to ` }, { text: mark, red: true }, { text: joinWithBill ? '' : `${also}.` }];
    }
    if (away) {
      return [{ text: `Moves the liquidation of your ${label} ` }, { text: away, red: true }, { text: joinWithBill ? '' : `${also}.` }];
    }
  }
  if (t.reasons.includes('liquidated_in_crash')) {
    return [
      { text: 'Liquidates your ' },
      { text: label, red: true },
      { text: joinWithBill ? `${extraTrades} in this move` : `${extraTrades} in this move.` },
    ];
  }
  return [
    { text: 'Puts your ' },
    { text: label, red: true },
    { text: joinWithBill ? `${extraTrades} in danger` : `${extraTrades} in danger.` },
  ];
}

const DAY0_EPS = '0.005';

/**
 * Whom the missing dollars belong to. One bill's name never stands beside a sum that also holds other bills or safe money: then all of
 * them are named, and `together` says that the figures are for them in all.
 */
export function owedTo(
  impact: DraftImpact,
  b: DraftImpact['billsInDanger'][number],
): { readonly names: string; readonly together: boolean } {
  const reserve = impact.reserve != null && cmp(impact.reserve, '0') > 0 ? impact.reserve : '0';
  const others = cmp(sub(b.cumulativeNeeded ?? b.amount, add(b.amount, reserve)), '0') > 0;
  const safe = cmp(reserve, '0') > 0;
  const names =
    others && safe
      ? `${b.name}, what else is due by then and safe money`
      : others
        ? `${b.name} and what else is due by then`
        : safe
          ? `${b.name} and safe money`
          : b.name;
  return { names, together: others || safe };
}

function billDetail(
  impact: DraftImpact,
  b: DraftImpact['billsInDanger'][number],
  opts: ImpactWordOptions,
): { readonly shortfall: Dec | null; readonly note: string } {
  if (b.availableAfter == null) {
    return { shortfall: b.shortfallAfter, note: '' };
  }
  const needCents = round(b.cumulativeNeeded ?? b.amount, 2, 'ceil');
  const { together } = owedTo(impact, b);
  const outsideRaw = impact.outsideCash != null && cmp(impact.outsideCash, '0') > 0 ? impact.outsideCash : '0';
  const outsideCents = cmp(outsideRaw, '0') > 0 ? round(outsideRaw, 2, 'floor') : '0';

  const ticketShown = opts.availableAfter != null ? round(opts.availableAfter, 2, 'half-up') : null;
  const ticketNonNeg = ticketShown != null && cmp(ticketShown, '0') > 0 ? ticketShown : '0';
  const day0MatchesTicket =
    ticketShown != null &&
    opts.exactAfterFree != null &&
    impact.withdrawableAfter != null &&
    cmp(abs(sub(opts.exactAfterFree, impact.withdrawableAfter)), DAY0_EPS) < 0;

  if (day0MatchesTicket) {
    // Day-0 withdrawable equals the ticket's Available after: reconcile in displayed cents so every line adds up to the cent.
    const day0PlusOutside = add(impact.withdrawableAfter!, outsideRaw);
    const fundingRaw = sub(day0PlusOutside, b.availableAfter);
    const fundingCents = cmp(fundingRaw, '0') > 0 ? round(fundingRaw, 2, 'ceil') : '0';
    const rawUsable = sub(add(ticketNonNeg, outsideCents), fundingCents);
    const usableCents = cmp(rawUsable, '0') > 0 ? rawUsable : '0';
    const rawShort = sub(needCents, usableCents);
    const shortfall = cmp(rawShort, '0') > 0 ? rawShort : b.shortfallAfter != null && cmp(b.shortfallAfter, '0') > 0 ? '0.01' : '0';
    if (together) {
      return { shortfall, note: ` (${usd(needCents)} in all, ${usd(usableCents)} left)` };
    }
    if (cmp(fundingCents, '0') === 0 && cmp(outsideCents, '0') === 0) {
      return { shortfall, note: '' };
    }
    if (cmp(fundingCents, '0') > 0 && cmp(outsideCents, '0') === 0 && cmp(rawUsable, '0') >= 0) {
      return { shortfall, note: ` (after ${usd(fundingCents)} funding)` };
    }
    if (cmp(fundingCents, '0') === 0 && cmp(outsideCents, '0') > 0) {
      return { shortfall, note: ` (with ${usd(outsideCents)} in wallet)` };
    }
    const label = cmp(outsideCents, '0') > 0 ? 'can go to it' : 'can leave';
    return { shortfall, note: ` (${usd(usableCents)} ${label})` };
  }

  // Day-0 withdrawable differs from Available after (e.g. cross withdrawal floor, resting limit fee, or no ticket free shown).
  const availFloor = round(b.availableAfter, 2, 'floor');
  const usableCents = cmp(availFloor, '0') > 0 ? availFloor : '0';
  const rawShort = sub(needCents, usableCents);
  const shortfall = cmp(rawShort, '0') > 0 ? rawShort : b.shortfallAfter != null && cmp(b.shortfallAfter, '0') > 0 ? '0.01' : '0';
  // Beside another figure for what is free, "left" would say that one of the two is wrong.
  const differs = ticketShown != null && cmp(usableCents, ticketNonNeg) !== 0;
  if (together) {
    const label = !differs ? 'left' : cmp(outsideCents, '0') > 0 ? 'can go to them' : 'can leave';
    return { shortfall, note: ` (${usd(needCents)} in all, ${usd(usableCents)} ${label})` };
  }
  if (differs) {
    const label = cmp(outsideCents, '0') > 0 ? 'can go to it' : 'can leave';
    return { shortfall, note: ` (${usd(usableCents)} ${label})` };
  }
  return { shortfall, note: '' };
}

function billParts(
  impact: DraftImpact,
  b: DraftImpact['billsInDanger'][number],
  extraBills: string,
  leading: boolean,
  opts: ImpactWordOptions,
): ImpactPart[] {
  const verb = leading ? 'Leaves ' : ' and leaves ';
  const detail = billDetail(impact, b, opts);
  const { names } = owedTo(impact, b);
  if (detail.shortfall && cmp(detail.shortfall, '0') > 0) {
    return [
      { text: verb },
      { text: shortUsd(detail.shortfall), red: true },
      { text: ` too little for ${names}${detail.note}${extraBills}.` },
    ];
  }
  return [
    { text: leading ? 'Leaves too little for ' : ' and leaves too little for ' },
    { text: names, red: true },
    { text: `${detail.note}${extraBills}.` },
  ];
}

const joinParts = (parts: readonly ImpactPart[]): string => parts.map((p) => p.text).join('');

/** Turn a `DraftImpact` into one short sentence beside the order, or `null` when safe / quiet. */
export function impactLine(impact: DraftImpact | undefined, opts: ImpactWordOptions): ImpactSentence | null {
  if (!impact) {
    if (opts.sized && opts.hasContext) {
      const sentence = opts.never
        ? 'What it does to the other trades isn’t worked out in a replay.'
        : 'Other trades and bills can’t be checked right now.';
      return { sentence, parts: [{ text: sentence }], warn: false, cutLabel: null, safeBase: null, safeQuote: null };
    }
    return null;
  }
  if (impact.status === 'safe') return null;

  if (impact.status === 'unknown') {
    if (opts.hasContext === false) return null;
    const why = plainUnknownReason(impact.unknownReasons[0]);
    const sentence = why
      ? `Other trades and bills can’t be checked right now: ${why}.`
      : 'Other trades and bills can’t be checked right now.';
    return { sentence, parts: [{ text: sentence }], warn: false, cutLabel: null, safeBase: null, safeQuote: null };
  }

  const trades = impact.tradesInDanger;
  const bills = impact.billsInDanger;
  if (trades.length === 0 && bills.length === 0) return null;

  const firstTrade = trades[0];
  const firstBill = bills[0];
  const extraTrades = trades.length > 1 ? ` and ${trades.length - 1} more ${trades.length - 1 === 1 ? 'trade' : 'trades'}` : '';
  // The missing dollars are the first bill's alone, so the other bills stand behind them and not beside its name.
  const extraBills =
    bills.length > 1 ? (bills.length === 2 ? ', and 1 more bill falls short' : `, and ${bills.length - 1} more bills fall short`) : '';
  const cut = cutChoice(impact, opts);

  const parts: ImpactPart[] =
    firstTrade && firstBill
      ? [...tradeParts(firstTrade, '', true), ...billParts(impact, firstBill, extraBills, false, opts)]
      : firstBill
        ? billParts(impact, firstBill, extraBills, true, opts)
        : tradeParts(firstTrade!, extraTrades, false);

  if (cut.skipTail) parts.push({ text: cut.skipTail });

  return {
    sentence: joinParts(parts),
    parts,
    warn: true,
    cutLabel: cut.cutLabel,
    safeBase: cut.safeBase,
    safeQuote: cut.safeQuote,
  };
}
