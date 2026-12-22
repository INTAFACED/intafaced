import type { VenueMarket } from '../../venue-api';
import { saidBy } from '../../venue/last-said';
import { useVenueAccount, type VenueAccount } from '../../venue/VenueKit';
import type { AccountNow, ChartLayers, DeskFrame, DeskParts } from './desk-parts';

export const NONE = Object.freeze([]) as never[];
export function nowOf(account: Pick<VenueAccount, 'positions' | 'openOrders' | 'fills'>): AccountNow {
  const positions = saidBy(account.positions);
  const orders = saidBy(account.openOrders);
  return {
    positions: positions.data?.value ?? NONE,
    positionsAnswered: positions.data !== null,
    orders: orders.data?.value ?? NONE,
    ordersRead: orders.data !== null ? 'answered' : account.openOrders.failure !== null ? 'failed' : 'waiting',
    fills: saidBy(account.fills).data?.value ?? NONE,
    quiet: positions.quiet || orders.quiet,
  };
}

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
