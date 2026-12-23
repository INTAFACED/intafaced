import { parseAmount } from '../../../../shared/money';
import { dec, fractionDigits, roundScaled, toFixedString } from '../../../../data/decimal';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { drawsOrderKind, orderKindOf, type ChartLookContext } from '../../../charts';
import { ExitLines } from './ExitLines';
import { PointedTrade, type StartTrade } from './PointedTrade';
import { exitSource } from './venue-protect-logic';
import { withAcceptedMoves } from './accepted-moves';
import { positionLines, restingLines } from './risk-strip';
import { asLastKnown, chartLineOf, openOrderLines } from './chart-lines';
import type { useBreakeven } from './use-breakeven';
import type { futuresVenueCopy } from './venue-copy';
import { basisIn } from './desk-reads';
import { draftPlace } from './access-draft';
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

/** An average entry and an estimated liquidation come with more decimals than the market has. An order's price is shown as it rests. */
function atMarketDecimals(price: string, tickSize: string): string {
  const exact = dec(price);
  const places = fractionDigits(tickSize);
  if (exact === null || places === null) return price;
  const rounded = roundScaled(exact, places);
  return rounded === 0n ? price : toFixedString(rounded, places);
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
      .map((line) =>
        chartLineOf(line.order ? line : { ...line, price: atMarketDecimals(line.price, shown.tickSize) }, t, held, look.pnlUnit),
      )
      .map((line) => (quiet ? asLastKnown(line, t) : line));
  const entryOf = (held: VenuePosition) => linesOf(held).find((line) => line.entry)?.entry;
  const drawn = linesOf(position);
  const hasHandles = (line: ChartOrderLine) => !!owner && (line.kind === 'stop' || line.kind === 'target');
  const lines = drawn.filter((line) => !hasHandles(line));
  const toTicket = toTicketOn(shown);
  const pointsAt = positionsAnswered && !quiet && shown.kind === 'perpetual' && exitSource(shown.triggerSources) === 'mark';
  const startTrade: StartTrade = (on, { risk, stop }) => void toTicket(on, { size: '', take: { risk, stop, target: null, pointed: true } });
  return {
    orders: owner
      ? (host) => (
          <>
            <ExitLines
              host={host}
              entryOf={entryOf}
              market={shown}
              owner={owner}
              ticketPlace={draftPlace({ venue: status.venue, symbol: shown.symbol })}
              position={heldThere}
              openOrders={ordersNow}
              account={{ positions: positionsNow, markets: perps }}
              basis={heldThere ? basisIn(heldThere, fillsNow, perps, status) : null}
              breakeven={(symbol) => void breakeven.run(symbol, 'chart')}
              breakevenBusy={breakeven.busy}
              breakevenNote={breakeven.noteAt('chart', shown.symbol)}
              startTrade={pointsAt ? startTrade : null}
              onChanged={reloadAccount}
            />
            {host && pointsAt && heldThere === null ? (
              <PointedTrade
                host={host}
                owner={owner}
                place={draftPlace({ venue: status.venue, symbol: shown.symbol })}
                market={shown}
                openOrders={ordersNow.filter((order) => order.symbol === shown.symbol)}
                start={startTrade}
              />
            ) : null}
          </>
        )
      : undefined,
    lines: lines.concat(
      restingLines(
        shown.symbol,
        ordersNow.filter((o) => drawsOrderKind(look, orderKindOf(o))),
      ).map((o) => ({
        price: o.price,
        side: o.side,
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
    toTicket,
    ticketSide: side,
    limitTif: limitTifOn(shown),
    flatten: { hold: () => keys.holdFlatten(shown.symbol), letGo: keys.letGoFlatten },
  };
}
