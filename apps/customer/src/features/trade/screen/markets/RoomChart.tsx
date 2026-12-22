import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { num } from '../../../../data/figures';
import { dec } from '../../../../data/decimal';
import { PaneChart } from '../../../../shared/PaneChart';
import { marketsCopy } from './copy';
import type { MarketData } from './deps';
import { READ, type Span } from './room-candles';

export function PriceLine({
  candles,
  asOf,
  market,
  span,
  label,
}: {
  candles: readonly VenueCandle[];
  asOf: number;
  market: MarketData;
  span: Span;
  label: string;
}) {
  const { t } = marketsCopy.useCopy();
  const first = candles[0]!,
    last = candles[candles.length - 1]!;
  const highest = candles.reduce((a, c) => ((dec(c.closePrice) ?? 0n) > (dec(a.closePrice) ?? 0n) ? c : a), first);
  const lowest = candles.reduce((a, c) => ((dec(c.closePrice) ?? 0n) < (dec(a.closePrice) ?? 0n) ? c : a), first);
  return (
    <PaneChart
      candles={candles}
      asOf={asOf}
      span={READ[span]}
      market={market}
      label={t('Chart words', {
        label,
        from: num.marketPrice(market, first.openPrice),
        to: num.marketPrice(market, last.closePrice),
        low: num.marketPrice(market, lowest.closePrice),
        high: num.marketPrice(market, highest.closePrice),
      })}
    />
  );
}
