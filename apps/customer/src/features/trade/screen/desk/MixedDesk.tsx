import type { VenueMarket } from '../../venue-api';
import type { AccountNow, ChartLayers, DeskFrame, DeskParts } from '../futures/desk-parts';
import { limitTimeInForce } from '../futures/desk-view';
import { useWhenSet } from '../../../../shared/outside';
import { PerpsFrame } from '../perps/PerpsFrame';
import { openDeskOn, ticketAnswered, ticketWantedOn } from './ticket-handoff';

function otherKindLayers(parts: DeskParts, shown: VenueMarket, now: AccountNow): ChartLayers {
  return {
    orders: undefined,
    lines: [],
    orderLines: [],
    owner: parts.owner,
    position: now.positions.find((one) => one.symbol === shown.symbol) ?? null,
    positionUnread: shown.kind === 'perpetual' && parts.owner !== null && !now.positionsAnswered,
    openOrders: now.orders.filter((one) => one.symbol === shown.symbol).length,
    toTicket: (side, fill) => openDeskOn(shown, parts.kind, { side, fill }),
    limitTif: limitTimeInForce(undefined, shown.timeInForce),
  };
}

export function withBothKinds(parts: DeskParts): DeskParts {
  const ticketHere = (shown: VenueMarket) =>
    shown.kind === parts.kind && (parts.kind === 'perpetual' || shown.symbol === parts.market.symbol);
  const otherKind = (symbol: string) => parts.listing.find((one) => one.symbol === symbol && one.kind !== parts.kind);
  return {
    ...parts,
    choose: (symbol) => {
      const other = otherKind(symbol);
      if (other) openDeskOn(other, parts.kind);
      else parts.choose(symbol);
    },
    layersFor: (shown, now) => (shown.kind === parts.kind ? parts.layersFor(shown, now) : otherKindLayers(parts, shown, now)),
    toTicketOn: (shown) => (ticketHere(shown) ? parts.toTicketOn(shown) : (side, fill) => openDeskOn(shown, parts.kind, { side, fill })),
    keys: {
      ...parts.keys,
      trade: (side, type, on) => (on && !ticketHere(on) ? openDeskOn(on, parts.kind, { side }) : parts.keys.trade(side, type, on)),
      holdFlatten: (only) => {
        if (only === undefined || !otherKind(only)) parts.keys.holdFlatten(only);
      },
    },
  };
}

function MixedDesk({ starter, ...given }: DeskParts & { starter: 'summit' | 'trade' }) {
  useWhenSet(ticketWantedOn(given.market.symbol), (wanted) => {
    ticketAnswered(wanted);
    queueMicrotask(() => given.toTicketOn(given.market)(wanted.side, wanted.fill));
  });
  return <PerpsFrame {...withBothKinds(given)} starter={starter} />;
}

export const summitDeskFrame: DeskFrame = (parts) => <MixedDesk {...parts} starter="summit" />;
export const tradeDeskFrame: DeskFrame = (parts) => <MixedDesk {...parts} starter="trade" />;
