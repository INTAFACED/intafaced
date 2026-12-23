import { displayAmount } from '../../../../shared/money';
import { chartValue } from '../../../../shared/chart-value';
import { pricePane, type ChartOrderHost } from '../../../charts';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { samePrice } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { chartOwnLabel } from './label-rows';
import { PointedPrice, type PointedAnswer } from './PointedPrice';
import { useRiskAmount } from './risk-amount';
import { exitWrongSide } from './venue-protect-logic';

export type StartTrade = (side: 'buy' | 'sell', plan: { risk: string; stop: string }) => void;

/** With nothing held here, a price on the chart is where a new trade would be wrong: below the market a long's stop, above it a short's. */
export function PointedTrade({
  host,
  market,
  openOrders,
  start,
}: {
  host: ChartOrderHost;
  market: VenueMarket;
  openOrders: readonly VenueOrder[];
  start: StartTrade;
}) {
  const { t } = exitLinesCopy.useCopy();
  const [risk] = useRiskAmount();
  const mark = market.mark.known ? market.mark.value : null;
  const answer = (price: string, now: string | null): PointedAnswer | null => {
    if (now === null || samePrice(price, now)) return null;
    const side = exitWrongSide('buy', 'stop_loss', price, now) ? 'sell' : 'buy';
    const said = { price: displayAmount(price), risk: displayAmount(risk), asset: market.quoteAsset };
    return {
      tone: 'sell',
      words: t(side === 'buy' ? 'Point new long' : 'Point new short', said),
      net: null,
      act: () => start(side, { risk, stop: price }),
      also: null,
    };
  };
  const plotEnd = host.element.clientWidth - host.main.priceScale().width();
  const { top } = pricePane(host);
  const taken = [mark, ...openOrders.map((order) => order.trigger?.price ?? order.price)].flatMap((price) => {
    const y = price ? host.main.priceToCoordinate(chartValue(price)) : null;
    return y === null ? [] : [chartOwnLabel(top + y, plotEnd)];
  });
  return <PointedPrice host={host} market={market} mark={mark} off={false} taken={taken} answer={answer} />;
}
