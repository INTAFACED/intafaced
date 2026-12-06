import type { VenueMarket } from '../../../features/trade/venue-api';
import { useVenueAccount, type VenueAccount } from '../../../features/trade/venue/VenueKit';
import type { AccountNow, ChartLayers, DeskFrame, DeskParts } from './desk-parts';

export const NONE = Object.freeze([]) as never[];
export const nowOf = (account: Pick<VenueAccount, 'positions' | 'openOrders' | 'fills'>): AccountNow => ({
  positions: account.positions.data?.value ?? NONE,
  positionsAnswered: account.positions.data !== null,
  orders: account.openOrders.data?.value ?? NONE,
  fills: account.fills.data?.value ?? NONE,
});

/** The chart layers on `shown`, from the account's record read here: only the panel that draws them redraws when it changes. */
function useDeskLayers(parts: Pick<DeskParts, 'owner' | 'layersFor'>, shown: VenueMarket): ChartLayers {
  return parts.layersFor(shown, nowOf(useVenueAccount(parts.owner, { positions: true })));
}

/** Draws `children` with the chart layers on `shown` (useDeskLayers). */
export function WithLayers({
  parts,
  shown,
  children,
}: {
  parts: Pick<DeskParts, 'owner' | 'layersFor'>;
  shown: VenueMarket;
  children: (layers: ChartLayers) => React.ReactNode;
}) {
  return <>{children(useDeskLayers(parts, shown))}</>;
}

/**
 * Draws the frame as a component of its own: what the frame holds (its dialogs, its drag, the alerts it opens) redraws the
 * frame, not `Contracts` and every part with it. It is called, not mounted by its type, so a frame passed inline keeps its
 * state across the desk's redraws.
 */
export function FrameHost({ frame, parts }: { frame: DeskFrame; parts: DeskParts }) {
  return <>{frame(parts)}</>;
}
