import { parseAmount } from '../../../shared/money';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { drawsOrderKind, orderKindOf, type ChartLookContext } from '../../charts/chart-look';
import { ExitLines } from './ExitLines';
import { positionLines, restingLines } from './risk-strip';
import { chartLineOf, openOrderLines } from './chart-lines';
import type { useBreakeven } from './use-breakeven';
import type { futuresVenueCopy } from './venue-copy';
import { basisIn } from './desk-reads';
import type { AccountNow, ChartLayers, DeskKeys, DeskParts } from './desk-parts';

/** What the chart layers are drawn with: the desk's wallet, markets and venue, its breakeven key and chart look. */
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
  /** The side the ticket is on now. */
  side: 'buy' | 'sell';
  /** The time in force a limit on a market starts on (ChartLayers.limitTif). */
  limitTifOn: (shown: VenueMarket) => VenueTimeInForce;
}

/** The layers a chart on `shown` draws (ChartLayers), from the account's record as it is `now`. */
export function chartLayersOf(
  shown: VenueMarket,
  { positions: positionsNow, positionsAnswered, orders: ordersNow, fills: fillsNow }: AccountNow,
  { owner, perps, status, breakeven, reloadAccount, look, t, toTicketOn, keys, side, limitTifOn }: LayersDesk,
): ChartLayers {
  const heldThere = positionsNow.find((p) => p.symbol === shown.symbol && parseAmount(p.size) > 0n) ?? null;
  const position = positionsNow.find((p) => p.symbol === shown.symbol);
  return {
    orders: owner
      ? (host) => (
          <ExitLines
            host={host}
            market={shown}
            owner={owner}
            position={heldThere}
            openOrders={ordersNow}
            basis={heldThere ? basisIn(heldThere, fillsNow, perps, status) : null}
            breakeven={(symbol) => void breakeven.run(symbol, 'chart')}
            breakevenBusy={breakeven.busy}
            breakevenNote={breakeven.noteAt('chart', shown.symbol)}
            onChanged={reloadAccount}
          />
        )
      : undefined,
    lines: positionLines(position, ordersNow)
      // With a wallet, the stop and target are the draggable lines the venue holds (ExitLines), drawn once.
      .filter((line) => !owner || (line.kind !== 'stop' && line.kind !== 'target'))
      .filter((line) => (line.order ? drawsOrderKind(look, orderKindOf(line.order)) : look.openPositions))
      .map((line) => chartLineOf(line, t, position, look.pnlUnit))
      .concat(
        restingLines(
          shown.symbol,
          ordersNow.filter((o) => drawsOrderKind(look, orderKindOf(o))),
        ).map((o) => ({
          price: o.price,
          side: o.side,
          title: t(o.side === 'buy' ? 'Line order buy' : 'Line order sell', { size: o.size }),
        })),
      ),
    orderLines: openOrderLines(shown.symbol, position, ordersNow, look, t),
    owner,
    position: heldThere,
    positionUnread: !positionsAnswered,
    openOrders: ordersNow.filter((o) => o.symbol === shown.symbol).length,
    toTicket: toTicketOn(shown),
    ticketSide: side,
    limitTif: limitTifOn(shown),
    flatten: { hold: () => keys.holdFlatten(shown.symbol), letGo: keys.letGoFlatten },
  };
}
