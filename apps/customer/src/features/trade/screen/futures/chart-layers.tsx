import { parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { drawsOrderKind, orderKindOf, type ChartLookContext } from '../../../charts';
import { ChartOrders } from './ChartOrders';
import { ExitLines } from './ExitLines';
import { withAcceptedMoves } from './accepted-moves';
import { positionLines, restingLines } from './risk-strip';
import { asLastKnown, chartLineOf, openOrderLines } from './chart-lines';
import type { useBreakeven } from './use-breakeven';
import type { futuresVenueCopy } from './venue-copy';
import { basisIn } from './desk-reads';
import type { AccountNow, ChartLayers, DeskKeys, DeskParts } from './desk-parts';

interface LayersDesk {
  owner: string | null;
  perps: readonly VenueMarket[];
  status: VenueUp;
  breakeven: ReturnType<typeof useBreakeven>;
  reloadAccount: () => void;
  look: React.ContextType<typeof ChartLookContext>;
  t: ReturnType<typeof futuresVenueCopy.useCopy>['t'];
  toTicketOn: DeskParts['toTicketOn'];
  keys: DeskKeys;
  side: 'buy' | 'sell';
  limitTifOn: (shown: VenueMarket) => VenueTimeInForce;
}

export function chartLayersOf(
  shown: VenueMarket,
  { positions: positionsNow, positionsAnswered, orders: listed, fills: fillsNow, quiet }: AccountNow,
  { owner, perps, status, breakeven, reloadAccount, look, t, toTicketOn, keys, side, limitTifOn }: LayersDesk,
): ChartLayers {
  const ordersNow = withAcceptedMoves(listed);
  const heldThere = positionsNow.find((p) => p.symbol === shown.symbol && parseAmount(p.size) > 0n) ?? null;
  const position = positionsNow.find((p) => p.symbol === shown.symbol);
  const linesOf = (held: VenuePosition | undefined) =>
    positionLines(held, ordersNow)
      .filter((line) => (line.order ? drawsOrderKind(look, orderKindOf(line.order)) : look.openPositions))
      .map((line) => chartLineOf(line, t, held, look.pnlUnit))
      .map((line) => (quiet ? asLastKnown(line, t) : line));
  const entryOf = (held: VenuePosition) => linesOf(held).find((line) => line.entry)?.entry;
  const drawn = linesOf(position);
  const hasHandles = (line: ChartOrderLine) => !!owner && (line.kind === 'stop' || line.kind === 'target');
  const lines = drawn.filter((line) => !hasHandles(line));
  const ordersDrawn = ordersNow.filter((o) => drawsOrderKind(look, orderKindOf(o)));
  return {
    orders: owner
      ? (host) => (
          <>
            <ExitLines
              host={host}
              entryOf={entryOf}
              market={shown}
              owner={owner}
              position={heldThere}
              openOrders={ordersNow}
              lastKnown={quiet}
              basis={heldThere ? basisIn(heldThere, fillsNow, perps, status) : null}
              breakeven={(symbol) => void breakeven.run(symbol, 'chart')}
              breakevenBusy={breakeven.busy}
              breakevenNote={breakeven.noteAt('chart', shown.symbol)}
              onChanged={reloadAccount}
            />
            <ChartOrders
              market={shown}
              markets={perps}
              status={status}
              owner={owner}
              orders={ordersDrawn}
              toTicket={toTicketOn(shown)}
              focusSize={keys.focusSize}
              onChanged={reloadAccount}
            />
          </>
        )
      : undefined,
    lines: lines.concat(
      restingLines(shown.symbol, ordersDrawn).map((o) => ({
        ...(o.order ? { order: o.order } : {}),
        price: o.price,
        side: o.side,
        size: o.size,
        title: t(o.side === 'buy' ? 'Line order buy' : 'Line order sell', { size: o.size }),
      })),
    ),
    exits: drawn.filter(hasHandles),
    orderLines: openOrderLines(shown.symbol, position, ordersNow, look, t),
    owner,
    position: heldThere,
    positionUnread: !positionsAnswered,
    lastKnown: quiet,
    openOrders: ordersNow.filter((o) => o.symbol === shown.symbol).length,
    toTicket: toTicketOn(shown),
    ticketSide: side,
    limitTif: limitTifOn(shown),
    flatten: { hold: () => keys.holdFlatten(shown.symbol), letGo: keys.letGoFlatten },
  };
}
