/**
 * What a review shows of a market whose list counts in another dollar coin (USDH, say). The engine reckons such an order in that coin, and so does what is
 * sent. A person reads dollars: each amount at the rate their account was converted with, to the nearest 10^-18, and no figure where that rate isn't known.
 * Sizes and prices stay the market's own.
 */
import { atRate } from '../../base/aside';
import type { Dec, Preview, Short } from '../../plug';
import type { VenueMarket } from '../../../features/trade/plain';
import { dec, str, type Scaled } from './amounts';
import type { Plan } from './plan';

type Rules = Pick<VenueMarket, 'kind' | 'marginAccount'>;
/** The dollar coin that a future counts in, where it isn't USDC. Null: it is USDC, or a coin is bought here and its review names what is paid. */
export function otherDollar({ kind, marginAccount }: Rules): string | null {
  const coin = kind === 'perpetual' && marginAccount?.known ? marginAccount.value.collateralAsset : 'USDC';
  return coin === 'USDC' ? null : coin;
}
/** What one of them is worth in dollars now. Null: not known. */
export type RateOf = (market: string, coin: string) => Dec | null;

export function previewInDollars(p: Preview, rate: Dec | null): Preview {
  const at = (x: Dec | null | undefined): Dec | null => (x == null ? null : atRate(x, rate));
  /** Left out where it was left out, and where it isn't known. */
  const maybe = (x: Dec | undefined): Dec | undefined => at(x) ?? undefined;
  /** Left out where it was left out, and null where it isn't known. */
  const told = (x: Dec | null | undefined): Dec | null | undefined => (x === undefined ? undefined : at(x));
  const short = (x: Short): Short => ({ ...x, equity: at(x.equity), free: at(x.free), marginUsed: at(x.marginUsed) });
  const { feeParts, inAndOut, bare, filled, stood, stopReach, earns } = p;
  const now: Preview = {
    ...p,
    rate,
    value: at(p.value),
    margin: at(p.margin),
    waits: maybe(p.waits),
    shares: maybe(p.shares),
    fee: at(p.fee),
    feeParts: feeParts && rate !== null ? { venue: at(feeParts.venue)!, platform: at(feeParts.platform)! } : undefined,
    inAndOut:
      inAndOut && rate !== null
        ? { total: at(inAndOut.total)!, spread: at(inAndOut.spread)!, slippage: at(inAndOut.slippage)!, fees: at(inAndOut.fees)! }
        : inAndOut && null,
    ifStop: at(p.ifStop),
    ifTarget: at(p.ifTarget),
    ifStopNow: told(p.ifStopNow),
    bare: bare && { stop: at(bare.stop), target: at(bare.target) },
    targets: p.targets?.map((one) => ({ ...one, makes: at(one.makes) })),
    stood: stood && { ...stood, makes: at(stood.makes) },
    ownIfStop: told(p.ownIfStop),
    ownIfTarget: told(p.ownIfTarget),
    filled: filled && { ifStop: at(filled.ifStop), ifTarget: at(filled.ifTarget) },
    stopReach: stopReach && { ...stopReach, makes: at(stopReach.makes) },
    earns: earns && rate !== null ? { ...earns, amount: at(earns.amount)! } : undefined,
    fromEntry: maybe(p.fromEntry),
    restIfStop: told(p.restIfStop),
    restIfTarget: told(p.restIfTarget),
    carriedByRest: told(p.carriedByRest),
    aheadIfStop: told(p.aheadIfStop),
    aheadIfTarget: told(p.aheadIfTarget),
    rungs: rate === null ? undefined : p.rungs?.map((one) => ({ ...one, value: at(one.value)!, margin: at(one.margin) })),
    // One balance of USDC is in dollars already. What an order in another coin does to it isn't known.
    before: p.before.apart ? short(p.before) : p.before,
    after: p.after.apart ? short(p.after) : { equity: null, free: null, marginUsed: null },
  };
  return now;
}

const scaled = (x: Scaled | null, rate: Dec | null): Scaled | null => (x === null ? null : dec(atRate(str(x), rate)));
/** The same for a plan that is added up with those of other markets, so that two kinds of dollars become one. */
export function planInDollars(plan: Plan, rate: Dec | null): Plan {
  const { frees, behind } = plan;
  return {
    ...plan,
    preview: previewInDollars(plan.preview, rate),
    ...(frees ? { frees: { said: scaled(frees.said, rate), was: scaled(frees.was, rate), by: scaled(frees.by, rate) } } : {}),
    ...(behind ? { behind: { ...behind, asset: 'USDC', rate } } : {}),
  };
}
