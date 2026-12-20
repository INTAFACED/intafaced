import type { VenueMarket } from '../../venue-api';
import { useVenueAccount, type VenueAccount } from '../../venue/VenueKit';
import type { AccountNow, ChartLayers, DeskFrame, DeskParts } from './desk-parts';

export const NONE = Object.freeze([]) as never[];
export const nowOf = (account: Pick<VenueAccount, 'positions' | 'openOrders' | 'fills'>): AccountNow => ({
  positions: account.positions.data?.value ?? NONE,
  positionsAnswered: account.positions.data !== null,
  orders: account.openOrders.data?.value ?? NONE,
  ordersRead: account.openOrders.data !== null ? 'answered' : account.openOrders.failure !== null ? 'failed' : 'waiting',
  fills: account.fills.data?.value ?? NONE,
});

function useDeskLayers(parts: Pick<DeskParts, 'owner' | 'layersFor'>, shown: VenueMarket): ChartLayers {
  return parts.layersFor(shown, nowOf(useVenueAccount(parts.owner, { positions: true })));
}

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

export function FrameHost({ frame, parts }: { frame: DeskFrame; parts: DeskParts }) {
  return <>{frame(parts)}</>;
}
