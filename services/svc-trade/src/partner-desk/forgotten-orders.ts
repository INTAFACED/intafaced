import { formatAmount, mul } from '@intafaced/ledger-client/money';
import type { OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import type { UserVenue, UserVenueAccount, UserVenueFill } from '@intafaced/venue-contracts';
import { TIF, deskVenueOf, type LeaderPartAlert } from './desk-orders.js';
import { DeskRefused, type PartnerDesk } from './desk-terms.js';

/** An order that a restored database has forgotten, and that is certainly ours: see `forgotten` in `builder-fee-found.ts`. */
export interface ForgottenOrder {
  readonly account: UserVenueAccount;
  readonly venueClientOrderId: string;
  readonly firstFilledAt: Date;
}

/** As `reportOf` has it for an order that says nothing else. */
const DEADLINE_MS = 2 * 86_400_000;
const LEAD_MS = 1_000;

/** The signed fee, in tenths of a basis point, as the charges on these trades show it: our own record of it is lost. */
export function tenthsBpCharged(
  fills: readonly Pick<UserVenueFill, 'price' | 'amount' | 'builderFee' | 'feeAsset'>[],
  base: string,
): number {
  const traded = fills.reduce((sum, one) => sum + (one.feeAsset === base ? one.amount : mul(one.price, one.amount)), 0n);
  const fee = fills.reduce((sum, one) => sum + one.builderFee, 0n);
  return traded <= 0n ? 0 : Number((fee * 200_000n + traded) / (2n * traded));
}

/**
 * Tells the leaders' desk of orders that both of us forgot when the database was lost. Without it a leader has money from the exchange that no
 * trade in their statement explains. Everything about the order comes from the exchange. Telling twice changes nothing there.
 */
export async function tellDeskOfForgotten(
  deps: {
    readonly desk: PartnerDesk;
    readonly venue: UserVenue;
    readonly alert: (alert: LeaderPartAlert, detail: Record<string, unknown>) => void;
  },
  orders: readonly ForgottenOrder[],
): Promise<number> {
  const { desk, venue } = deps;
  const network = deskVenueOf(venue.venue.id);
  if (network === null) return 0;
  const once = new Map(orders.map((one) => [`${one.account.owner}/${one.account.subAccount ?? ''}/${one.venueClientOrderId}`, one]));
  let told = 0;
  for (const { account, venueClientOrderId, firstFilledAt } of once.values()) {
    const owner = account.owner.toLowerCase();
    try {
      const found = (await venue.orderHistory?.(account))?.value.find((one) => one.order.venueClientOrderId === venueClientOrderId);
      if (!found) throw new DeskRefused('the exchange no longer names the order');
      const { order, placedAt } = found;
      const terms = await desk.terms(owner, placedAt);
      if (!terms) continue;
      const market = (await venue.markets(null)).value.find((one) => one.symbol === order.symbol);
      if (!market) throw new DeskRefused(`${order.symbol} is not a market any more`);
      const fills = (await venue.fills(account, new Date(firstFilledAt.getTime() - LEAD_MS))).value.filter(
        (fill) => fill.venueClientOrderId === venueClientOrderId,
      );
      const report: OrdersPlacedElsewhere = {
        network,
        member: owner,
        account: (account.subAccount ?? account.owner).toLowerCase(),
        deskId: terms.deskId,
        termsVersion: terms.version,
        feeTenthsBp: tenthsBpCharged(fills, market.baseAsset),
        nonce: String(placedAt.getTime()),
        preparedAt: new Date(placedAt.getTime() - LEAD_MS).toISOString(),
        expiresAt: new Date(placedAt.getTime() + DEADLINE_MS).toISOString(),
        orders: [
          {
            cloid: venueClientOrderId,
            venueOrderId: order.venueOrderId && /^\d{1,20}$/.test(order.venueOrderId) ? order.venueOrderId : null,
            coin: market.baseAsset,
            side: order.side,
            size: formatAmount(order.sentAmount ?? order.amount),
            limitPrice: formatAmount(order.price),
            tif: order.trigger ? 'Gtc' : order.type === 'market' ? 'Ioc' : TIF[order.timeInForce],
            reduceOnly: order.reduceOnly,
            outcome: 'accepted',
          },
        ],
      };
      await desk.placedElsewhere(report);
      told += 1;
    } catch (error) {
      // It said no, and would again: our own fee doesn't wait for that. When nobody answers, all of it waits for the next time.
      if (!(error instanceof DeskRefused)) throw error;
      deps.alert('trade.leader_part_not_reported', { venueId: venue.venue.id, account, venueClientOrderId, reason: error.message });
    }
  }
  return told;
}
