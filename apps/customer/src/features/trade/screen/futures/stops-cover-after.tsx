import { add, dec, str } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import type { VenueAccount } from '../../venue/VenueKit';
import type { VenuePosition } from '../../venue-api';
import { saidBy } from '../../venue/last-said';
import { VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { useBalance } from './desk-view';
import { positionCopy } from './position-copy';
import { stopOf } from './position-urgency';

type Part = { readonly covers: string; readonly of: string };

/**
 * What the stops of a position cover once an order has added to it, where that is less than all of it: a stop keeps the size it was placed
 * with. Null for an order that adds nothing or brings a stop for what it adds. The position's row goes by the same rule after the order.
 */
export function useStopsCoverAfter(
  owner: string,
  position: VenuePosition | undefined,
  order: { readonly side: string; readonly size: string; readonly reduceOnly: boolean; readonly bringsStop: boolean } | null,
  account: Pick<VenueAccount, 'openOrders' | 'fills'>,
): Part | null {
  const venue = useVenueApi();
  const adds = position && order && !order.reduceOnly && !order.bringsStop && (position.side === 'long') === (order.side === 'buy');
  const [held, more] = adds ? [dec(position.size), dec(order.size)] : [null, null];
  const asks = held !== null && more !== null && more > 0n;
  const engine = useVenueRead((signal) => venue.protections(owner, signal), asks ? `protections:${owner}` : null, VENUE_POLL_MS);
  if (!asks || !position) return null;
  const after = stopOf(
    { ...position, size: str(add(held, more)) },
    {
      protections: saidBy(engine).data?.protections ?? null,
      fills: account.fills.data?.value ?? null,
      resting: account.openOrders.data?.value ?? null,
    },
  );
  return after.kind === 'set' ? after.part : null;
}

/** Said before the yes in the words of the position's own row. */
export function StopsCover({ part, className }: { part: Part | null; className: string }) {
  const { t } = positionCopy.useCopy();
  const shown = useBalance();
  if (part === null) return null;
  return (
    <p className={className} role="status" data-testid="stops-cover-after">
      {t('Stop part said', { covers: shown(displayAmount(part.covers)), of: shown(displayAmount(part.of)) })}
    </p>
  );
}
