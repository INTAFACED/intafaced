import { compare, max, min, type Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent } from '@intafaced/venue-contracts';

/**
 * Our fee in hundredths of a percent, as the owner set it: on a trade in perpetuals, on a coin that is sold, and on an order that can only wait.
 * `saleFeeBps` null: not set, and a coin isn't sold at a fee nobody decided; absent: the same as on a trade. `waitingFeeBps` null or absent: there is no
 * lower one. The settings always say all three (`parseBuilderFee`).
 */
export interface OurRates {
  readonly feeBps: Amount;
  readonly saleFeeBps?: Amount | null;
  readonly waitingFeeBps?: Amount | null;
}

/**
 * Whether the exchange itself refuses this order rather than fill it at once ("post only"). Only then is it certain beforehand that it waits: an order
 * carries one fee of ours, signed before anybody knows how it fills, so a plain limit pays the ordinary one even when it happens to wait.
 */
export const onlyWaits = (order: Pick<PlaceUserOrderIntent, 'type' | 'timeInForce' | 'trigger'>): boolean =>
  order.type === 'limit' && order.timeInForce === 'ALO' && !order.trigger;

/** What an order carries. `set`: the version of the fee that is in force for its market, which stands over the setting. Null: not decided. */
export function ourRate(
  rates: OurRates | null,
  { kind, waits, set }: { readonly kind: 'spot' | 'perpetual'; readonly waits: boolean; readonly set: Amount | null },
): Amount | null {
  const usual = set ?? rates?.feeBps ?? null;
  if (kind === 'spot') return set ?? (rates?.saleFeeBps === undefined ? usual : rates.saleFeeBps);
  const lower = waits ? (rates?.waitingFeeBps ?? null) : null;
  return usual === null || lower === null ? usual : min(usual, lower);
}

/** The most of it that any order carries: what somebody agrees to once, so that no later order has to ask again. */
export const mostOfOurs = (rates: OurRates): Amount => max(rates.feeBps, rates.saleFeeBps ?? rates.feeBps);

/** What is wrong with these settings, or null. */
export const ratesProblem = ({ feeBps, waitingFeeBps }: OurRates): string | null =>
  waitingFeeBps != null && compare(waitingFeeBps, feeBps) > 0
    ? 'TRADE_USER_VENUE_WAITING_FEE_BPS is for an order that can only wait, so it is not above TRADE_USER_VENUE_BUILDER_FEE_BPS'
    : null;
