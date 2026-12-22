import { useState } from 'react';
import { ChipGroup, Pane, PaneEmpty, Skel } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import { dates, marketName, useFormMarkets, type MarketRow } from '../../../../data';
import { useVenueDays, useVenueYear } from '../../../../data/venue-day';
import { HistoryChart } from '../../../../shared/HistoryChart';
import { usePreferences } from '../../../../shared/preferences';
import { marketFor, coinOptions } from '../buy/order-plan';
import { venueTradeCopy } from './copy';
import { DeskPrices } from './TradeDesk';

type Span = 'day' | 'month' | 'year';
type Point = { openAt: string; closePrice: string };

export function VisitorDesk({ chosen, onPick }: { chosen: string | null; onPick: (base: string) => void }) {
  const { markets } = useFormMarkets();
  if (markets.status !== 'ready') return null;
  const coins = coinOptions(markets.data);
  const coin = coins.find((c) => c.base === chosen) ?? (chosen === null ? coins[0] : undefined);
  const market = coin ? marketFor(coin) : null;
  return (
    <>
      <DeskPrices
        visitor
        pairs={markets.data}
        balances={null}
        chosen={coin?.base ?? null}
        onOpen={(base) => {
          if (base) onPick(base);
        }}
      />
      {market ? <PriceHistory key={market.symbol} market={market} /> : null}
    </>
  );
}

function PriceHistory({ market }: { market: MarketRow }) {
  const { t } = venueTradeCopy.useCopy();
  const [span, setSpan] = useState<Span>('day');
  const asset = marketName(market.base);
  return (
    <Pane
      title={t('Price of', { asset })}
      count={t('Against USDC', { asset: market.quote })}
      testId="trade-history"
      tools={
        <ChipGroup
          label={t('Chart span')}
          chosen={span}
          onChoose={setSpan}
          options={[
            { id: 'day', label: t('24 h') },
            { id: 'month', label: t('30 days') },
            { id: 'year', label: t('1 year') },
          ]}
        />
      }
    >
      {span === 'day' ? <DayLine market={market} asset={asset} /> : <LongLine market={market} asset={asset} span={span} />}
    </Pane>
  );
}

function DayLine({ market, asset }: { market: MarketRow; asset: string }) {
  const read = useVenueDays([market.symbol]);
  const candles = read.status === 'ready' ? (read.data[market.symbol]?.candles ?? []) : [];
  return <Line market={market} asset={asset} span="day" points={candles} reading={read.status === 'loading'} />;
}

function LongLine({ market, asset, span }: { market: MarketRow; asset: string; span: 'month' | 'year' }) {
  const read = useVenueYear(market.symbol);
  const candles = read.status === 'ready' ? read.data : [];
  return (
    <Line
      market={market}
      asset={asset}
      span={span}
      points={span === 'month' ? candles.slice(-30) : candles}
      reading={read.status === 'loading'}
    />
  );
}

function Line({
  market,
  asset,
  span,
  points,
  reading,
}: {
  market: MarketRow;
  asset: string;
  span: Span;
  points: readonly Point[];
  reading: boolean;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { timeZone } = usePreferences();
  if (reading) return <Skel rows={4} label={t('Price of', { asset })} />;
  if (points.length < 2) return <PaneEmpty>{t('No price history', { asset })}</PaneEmpty>;
  return (
    <HistoryChart
      key={span}
      kind="market"
      quote={market.quote}
      tickSize={market.tickSize}
      label={t(span === 'day' ? 'Price over a day' : span === 'month' ? 'Price over a month' : 'Price over a year', { asset })}
      points={points.map((p) => ({
        value: p.closePrice,
        at: dates.stamp(p.openAt, timeZone),
        time: Date.parse(p.openAt),
        tick: span === 'day' ? dates.clock(p.openAt, timeZone, { bare: true }) : dates.day(p.openAt, timeZone),
      }))}
    />
  );
}
