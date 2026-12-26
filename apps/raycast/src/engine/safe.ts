/** "Am I safe?" from an address alone. A yes only covers the trades at the exchange until this time tomorrow, and never what lives in the app. */
import { cmp, isDec, mul, round, sign, sub } from '../../../customer/src/next/base/dec';
import { maxRealLossForPosition, unprotectedLine, type WorstDayMove } from '../../../customer/src/next/base/worst-day';
import type { Answer, Missing } from '../../../customer/src/next/night/answer';
import { shortName } from '../../../customer/src/next/night/sums';
import type { Danger, Dec, MarketId } from '../../../customer/src/next/plug';

export interface Safe {
  readonly is: 'yes' | 'no' | 'cant tell';
  /** "Yes", "No", "I can’t tell" */
  readonly words: string;
  readonly why: string;
  readonly todo: string | null;
}

export interface SafePosition {
  readonly market: MarketId;
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly mark: Dec;
  readonly marginMode: 'cross' | 'isolated';
  /** Current backing margin (open profit already included for isolated public positions). */
  readonly margin: Dec;
  /** Fraction of the position covered by stops ("0".."1"), from `night.rows`. */
  readonly covers: Dec;
}

export interface SafeContext {
  readonly positions?: readonly SafePosition[];
  readonly equity?: Dec | null;
  readonly worstDay?: Readonly<Record<MarketId, WorstDayMove>> | null;
}

/** These speak against a yes also where nobody can close the trade by force. */
const URGENT: readonly Danger['kind'][] = ['near liquidation', 'no stop', 'late stop', 'stop fired'];

const UNPROTECTED_MISSING: Partial<Record<Missing, 'no-stop' | 'late-stop' | 'part-stop'>> = {
  'no stop': 'no-stop',
  'late stop': 'late-stop',
  'small stop': 'part-stop',
};

function coveredText(covers: Dec): string {
  const pct = round(mul(covers, '100', 'half-up'), 0, 'half-up');
  return pct === '50' ? 'half' : `${pct}%`;
}

/** Build the exact same unprotected-position sentence used on Home, desk, and the search line. */
function sharedUnprotected(
  market: MarketId | null,
  kind: 'no-stop' | 'late-stop' | 'part-stop',
  dangers: readonly Danger[],
  context?: SafeContext,
): string | null {
  if (!market || !context?.positions) return null;
  const coin = shortName(market);
  const pos = context.positions.find((p) => p.market === market || shortName(p.market) === coin);
  if (!pos || !isDec(pos.size) || sign(pos.size) <= 0 || !isDec(pos.mark) || sign(pos.mark) <= 0) return null;

  const bareShare =
    kind === 'part-stop' && isDec(pos.covers) && cmp(pos.covers, '0') > 0 && cmp(pos.covers, '1') < 0 ? sub('1', pos.covers) : '1';
  const bareSize = mul(pos.size, bareShare, 'ceil');
  const danger = dangers.find(
    (d) =>
      !d.draft &&
      d.market !== null &&
      (d.market === pos.market || shortName(d.market) === coin) &&
      (d.kind === 'no stop' || d.kind === 'late stop'),
  );
  const liqCap =
    danger && danger.when?.startsWith('at worst') && danger.cost !== null && isDec(danger.cost) && sign(danger.cost) > 0
      ? danger.cost
      : null;
  const maxLoss = maxRealLossForPosition(
    { side: pos.side, mark: pos.mark, marginMode: pos.marginMode, margin: pos.margin, profit: '0' },
    bareSize,
    context.equity ?? null,
    liqCap,
  );
  const worst = context.worstDay?.[pos.market] ?? context.worstDay?.[market] ?? null;
  return unprotectedLine({
    coin,
    side: pos.side,
    bareSize,
    mark: pos.mark,
    kind,
    ...(kind === 'part-stop' && isDec(pos.covers) && cmp(pos.covers, '0') > 0 ? { coveredShare: coveredText(pos.covers) } : {}),
    maxLoss,
    worstDay: worst,
  }).words;
}

export function safeOf(night: Answer, dangers: readonly Danger[], context?: SafeContext): Safe {
  const [first] = night.why;
  if (night.is === 'not yet' && first) {
    const kind = UNPROTECTED_MISSING[first.what];
    const shared = kind ? sharedUnprotected(first.market, kind, dangers, context) : null;
    return { is: 'no', words: 'No', why: shared ?? first.words, todo: first.todo };
  }
  const urgent = dangers.find(({ kind }) => URGENT.includes(kind));
  if (urgent) {
    const kind = urgent.kind === 'late stop' ? 'late-stop' : urgent.kind === 'no stop' ? 'no-stop' : null;
    const shared = kind ? sharedUnprotected(urgent.market, kind, dangers, context) : null;
    return {
      is: 'no',
      words: 'No',
      why: shared ?? urgent.words,
      todo: 'Set a stop loss for the whole position, or make it smaller.',
    };
  }
  const [doubt] = night.doubts;
  if (doubt) return { is: 'cant tell', words: 'I can’t tell', why: doubt.words, todo: doubt.todo };
  if (night.is === 'go' || night.is === 'empty') return { is: 'yes', words: 'Yes', why: night.line, todo: null };
  return { is: 'cant tell', words: 'I can’t tell', why: night.line, todo: null };
}
