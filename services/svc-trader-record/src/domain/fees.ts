import { mul, ZERO, type Amount } from '../money.js';
import type { VolumeRule } from '../venue/markets.js';
import type { FeeTier, Snapshot } from '../venue/snapshot.js';
import { isDust } from './checks.js';
import { notional, type Event, type Fill } from './events.js';
import { atTime, DAY, fail, iso, noEvidence, onDay, pass, show, type Finding, type SignedOrder } from './evidence.js';
import { sure } from '@intafaced/feature-kit';
import { SCALE } from '@intafaced/money-math';

const MICRO: Amount = 10n ** 12n;
const ONE: Amount = SCALE;
/** Dollars for coins are counted with eight decimals. */
const EIGHTH: Amount = 10n ** 10n;

interface FeesInput {
  /** The trades of the record. */
  readonly fills: readonly Fill[];
  /** All trades there are, also from before its start: the rate goes by what was traded in the two weeks before. */
  readonly all: readonly Fill[];
  /** False: the oldest trades are gone. */
  readonly whole: boolean;
  readonly now: Snapshot;
  readonly label: (coin: string) => string;
  readonly volumeRule: (coin: string) => VolumeRule;
  readonly coinUnit: (token: string) => Amount | null;
}

/**
 * What was traded in the 14 days before a day, weighed the way the venue does it for the fee: between the least and the most it can have
 * been. Null: some of it is gone.
 */
export function volumesBefore({
  all,
  whole,
  now,
  volumeRule,
}: Pick<FeesInput, 'all' | 'whole' | 'now' | 'volumeRule'>): (day: number) => readonly [Amount, Amount] | null {
  const ours = new Map<number, [Amount, Amount]>();
  for (const f of all) {
    const day = Math.floor(f.t / DAY);
    const sum = ours.get(day) ?? sure(ours.set(day, [ZERO, ZERO]).get(day));
    const { part, since } = volumeRule(f.coin);
    const value = notional(f);
    const known = since !== null && since <= f.t;
    // A rule we don't know lies between a tenth and double.
    sum[0] += known ? (part === 'tenth' ? value / 10n : part === 'double' ? value * 2n : value) : value / 10n;
    sum[1] += known ? (part === 'tenth' ? value / 10n : part === 'double' ? value * 2n : value) : value * 2n;
  }
  const venue = new Map(now.days.map((d) => [Math.floor(d.at / DAY), d.taker + d.maker]));
  const firstWhole = whole ? -Infinity : Math.floor((all[0]?.t ?? Infinity) / DAY) + 1;
  return (day) => {
    let [least, most]: [Amount, Amount] = [ZERO, ZERO];
    for (let d = day - 14; d < day; d++) {
      const stated = venue.get(d);
      if (stated !== undefined) [least, most] = [least + stated, most + stated];
      else if (d < firstWhole) return null;
      else {
        const [a, b] = ours.get(d) ?? [ZERO, ZERO];
        [least, most] = [least + a, most + b];
      }
    }
    return [least, most];
  };
}

const rateIn = (tier: FeeTier, fill: Fill): Amount =>
  fill.market.kind === 'spot' ? (fill.crossed ? tier.spotCross : tier.spotAdd) : fill.crossed ? tier.cross : tier.add;

/** What nobody but the venue's own row says about how a fee is split. */
export interface Split {
  /** Trades on which an app took a fee, and neither the app's file nor a signed order confirms it. */
  readonly unconfirmed: ReadonlySet<Fill>;
  /** Trades whose fee can be read two ways: all of it the venue's, or a part of it an app's. And how much that part would be. */
  readonly unclear: ReadonlyMap<Fill, Amount>;
}

/**
 * The venue publishes what it takes: a rate for what was traded in the two weeks before, less a discount for being referred or for
 * staking. So for each trade there is one right fee, cut at the sixth decimal, and none of it is left to the row itself.
 *
 * What an app took is part of the same fee. `app` is set when a signed order or the app's own daily file has this very trade with this
 * very fee. Without one of them the split is what the venue says, and the file says so.
 */
export function compareFees(input: FeesInput): { readonly finding: Finding; readonly split: Split } {
  const unconfirmed = new Set<Fill>();
  const unclear = new Map<Fill, Amount>();
  return { finding: judgeFees(input, unconfirmed, unclear), split: { unconfirmed, unclear } };
}

function judgeFees(input: FeesInput, unconfirmed: Set<Fill>, unclear: Map<Fill, Amount>): Finding {
  const { fills, now, label, volumeRule, coinUnit } = input;
  const before = volumesBefore(input);
  const { tiers, referral, staking } = now.schedule;
  const none = ONE;
  const factors = [...new Set([none, none - referral, none - staking, mul(none - referral, none - staking)])];
  /** Discounts one after the other: which of them fits all trades of a stretch. A discount that has ended does not come back. */
  const stretches: Amount[][] = [];
  for (const f of fills) if (f.appFee !== ZERO && f.app === null) unconfirmed.add(f);
  const tierFrom = (volume: Amount): FeeTier => sure(tiers.findLast((t) => t.from <= volume));

  for (const f of fills) {
    const [at, when] = [iso(f.t), atTime(f.t)];
    const market = label(f.coin);
    if (f.appFee < ZERO) return fail('The part of an app in this fee is less than nothing.', { at, market, found: show(f.appFee) });
    if (isDust(f)) continue;
    const { kind } = f.market;
    // Pairs of two dollar coins and yes/no markets have rates of their own.
    if (kind === 'outcome' || (kind === 'spot' && volumeRule(f.coin).since === null))
      return noEvidence(`Hyperliquid's schedule does not say what it takes in ${market}.`);
    const traded = before(Math.floor(f.t / DAY));
    if (traded === null)
      return noEvidence(
        `The fee on ${onDay(f.t)} goes by what was traded in the two weeks before, and we cannot tell whether we have all of that.`,
      );
    const [tier, other] = [tierFrom(traded[0]), tierFrom(traded[1])];
    if (tier !== other)
      return noEvidence(`We do not know how Hyperliquid weighed what was traded before ${onDay(f.t)}, and the fee depends on it.`);

    let rate = rateIn(tier, f);
    if (kind === 'perp' && f.market.dex !== '') {
      const { part, since } = volumeRule(f.coin);
      // External: markets of other deployers take double, and a tenth of that in "growth mode".
      rate = part === 'tenth' && since !== null && since <= f.t ? rate / 5n : rate * 2n;
    }
    const inCoin = kind === 'spot' && f.feeToken === f.market.base;
    // The venue lets no app charge where the fee is taken in the coin. So we would not know what such a part means in dollars.
    if (f.feeToken !== 'USDC' && f.appFee !== ZERO)
      return noEvidence(`On ${when} in ${market} an app took a part of a fee in ${f.feeToken}.`, [], at);
    if (!inCoin && f.feeToken !== f.market.token)
      return fail('This trade was charged in a coin it has nothing to do with.', { at, market });
    const base = inCoin ? f.sz : notional(f);
    // A fee in a coin is worked out in dollars with eight decimals, divided by the price, and cut to what the chain counts of that coin.
    const digit = inCoin ? (coinUnit(f.feeToken) ?? EIGHTH) + (EIGHTH * ONE) / f.px : kind === 'spot' ? EIGHTH : MICRO;
    const slack = inCoin ? digit : 1_000n;
    const fitsWith =
      (fee: Amount) =>
      (factor: Amount): boolean => {
        const right = mul(base, mul(rate, factor));
        return fee <= right + slack && fee > right - (kind === 'spot' && !inCoin ? MICRO : digit) - slack;
      };
    const fits = factors.filter(fitsWith(f.venueFee));
    if (fits.length === 0) {
      const right = mul(base, rate);
      return noEvidence(
        `On ${when} in ${market} Hyperliquid took ${show(f.venueFee)}. By its schedule it was ${show(right)}, less a discount.`,
      );
    }
    // With a larger discount of the venue, the rest would be what an app takes: whole tenths of a basis point.
    if (f.app === null && f.isWithoutApp !== true && !inCoin && (kind === 'perp' || !f.buy)) {
      const total = f.venueFee + f.appFee;
      for (const factor of factors) {
        const rest = total - mul(base, mul(rate, factor));
        const tenths = (rest * 100_000n + base / 2n) / (base === ZERO ? 1n : base);
        const part = ((base * tenths) / 100_000n / MICRO) * MICRO;
        if (tenths >= 1n && part !== f.appFee && part > MICRO && fitsWith(total - part)(factor) && !fits.includes(factor))
          unclear.set(f, part);
      }
    }
    const last = stretches.at(-1);
    const both = last?.filter((factor) => fits.includes(factor)) ?? [];
    if (last !== undefined && both.length > 0) stretches[stretches.length - 1] = both;
    else if (stretches.some((earlier) => earlier.length === 1 && fits.length === 1 && earlier[0] === fits[0]))
      return noEvidence(`On ${when} in ${market} the fee has a discount that had ended before.`);
    else stretches.push(fits);
  }
  if (stretches.length > 3) return noEvidence('The discount on the fees changes more often than Hyperliquid changes it.');
  return pass("Each of Hyperliquid's fees is the one its schedule gives for that day.");
}

/**
 * Orders name the app they come through and what it takes. A trade made at once has the hash of its order, so it gets the app's address
 * when market, side and fee are the ones signed for, and no more of it than was ordered.
 */
export function withSignedApps(events: readonly Event[], orders: readonly SignedOrder[]): Event[] {
  const byHash = new Map<string, { readonly order: SignedOrder; left: Amount }[]>();
  for (const order of orders)
    (byHash.get(order.hash) ?? sure(byHash.set(order.hash, []).get(order.hash))).push({ order, left: order.size });
  return events.map((e) => {
    if (e.kind !== 'fill') return e;
    const right = (tenths: number): Amount => ((notional(e) * BigInt(tenths)) / 100_000n / MICRO) * MICRO;
    const found = byHash
      .get(e.hash)
      ?.find(
        ({ order, left }) =>
          order.coin === e.coin && order.buy === e.buy && left >= e.sz && right(order.app === null ? 0 : order.tenths) === e.appFee,
      );
    if (found === undefined) return e;
    found.left -= e.sz;
    if (found.order.app === null) return { ...e, isWithoutApp: true };
    return e.app === null && e.appFee !== ZERO ? { ...e, app: found.order.app } : e;
  });
}
