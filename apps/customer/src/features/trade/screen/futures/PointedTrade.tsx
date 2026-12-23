import { chartValue } from '../../../../shared/chart-value';
import { pricePane, type ChartOrderHost } from '../../../charts';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { samePrice } from './exit-figures';
import { chartOwnLabel } from './label-rows';
import { PointedPrice, type PointedAnswer } from './PointedPrice';
import { useStartAt } from './use-start-at';
import { exitWrongSide } from './venue-protect-logic';

export type StartTrade = (side: 'buy' | 'sell', plan: { risk: string; stop: string }) => void;

/** With nothing held here, a price on the chart is where a new trade would be wrong: below the market a long's stop, above it a short's. */
export function PointedTrade({
  host,
  owner,
  place,
  market,
  openOrders,
  start,
}: {
  host: ChartOrderHost;
  owner: string;
  /** Where the ticket keeps the order typed for this market. */
  place: string;
  market: VenueMarket;
  openOrders: readonly VenueOrder[];
  start: StartTrade;
}) {
  const startAt = useStartAt(owner, place, market, start);
  const mark = market.mark.known ? market.mark.value : null;
  const answer = (price: string, now: string | null): PointedAnswer | null => {
    if (now === null || samePrice(price, now)) return null;
    const said = startAt('new', exitWrongSide('buy', 'stop_loss', price, now) ? 'sell' : 'buy', price, now);
    return said && { tone: 'sell', words: said.words, net: null, act: said.act, also: null };
  };
  const plotEnd = host.element.clientWidth - host.main.priceScale().width();
  const { top } = pricePane(host);
  const taken = [mark, ...openOrders.map((order) => order.trigger?.price ?? order.price)].flatMap((price) => {
    const y = price ? host.main.priceToCoordinate(chartValue(price)) : null;
    return y === null ? [] : [chartOwnLabel(top + y, plotEnd)];
  });
  return <PointedPrice host={host} market={market} mark={mark} off={false} taken={taken} answer={answer} />;
}
