import { useMemo } from 'react';
import { PaneRow, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import { useFormMarkets, type FormMarkets, type MarketRow } from '../../../../data';
import { useVenueMarketStates, useVenueTickersIf, venueMarketRow } from '../../../../data/venue-market-states';
import { marketFor, coinOptions } from '../buy/order-plan';
import { DeskPrices, type Verb } from './TradeDesk';
import { CostLadder, FactsPane, FuturesPane, HourTable, MarketStrip, PriceHistory, PublicBook } from './VisitorMarket';
import { busiest } from './visitor-math';

export function useBusiestCoin({ markets, venue }: FormMarkets): string | null {
  const tickers = useVenueTickersIf(venue);
  if (!venue || markets.status !== 'ready' || tickers.status !== 'ready') return null;
  const rows = tickers.data.value;
  return busiest(markets.data, (symbol) => rows[symbol]?.quoteVolume)?.base ?? null;
}

function usePerpOf(base: string | null): MarketRow | null {
  const states = useVenueMarketStates();
  return useMemo(() => {
    if (!base || states.status !== 'ready') return null;
    const perp = states.data.value.markets.find((m) => m.kind === 'perpetual' && m.baseAsset === base);
    return perp ? venueMarketRow(perp) : null;
  }, [states, base]);
}

function useVisitorMarket(chosen: string | null): { markets: FormMarkets['markets']; coin: string | null; market: MarketRow | null } {
  const form = useFormMarkets();
  const { markets } = form;
  const lead = useBusiestCoin(form);
  const coins = markets.status === 'ready' ? coinOptions(markets.data) : [];
  const coin = coins.find((c) => c.base === chosen) ?? (chosen === null ? (coins.find((c) => c.base === lead) ?? coins[0]) : undefined);
  const spot = coin ? marketFor(coin) : null;
  const perp = usePerpOf(spot ? null : chosen);
  return { markets, coin: coin?.base ?? null, market: spot ?? perp };
}

export function VisitorAside({ chosen, side = 'buy' }: { chosen: string | null; side?: 'buy' | 'sell' }) {
  const { markets, market } = useVisitorMarket(chosen);
  if (markets.status !== 'ready' || !market) return null;
  return (
    <>
      <CostLadder compact market={market} side={side} />
      <FuturesPane compact base={market.base} />
    </>
  );
}

export function VisitorDesk({ chosen, onPick, verb }: { chosen: string | null; onPick: (base: string) => void; verb: Verb }) {
  const desktop = useAppProduct() === 'desktop';
  const { markets, coin, market } = useVisitorMarket(chosen);
  if (markets.status !== 'ready') return null;
  const prices = (
    <DeskPrices
      visitor
      pairs={markets.data}
      balances={null}
      chosen={coin}
      verb={verb}
      onOpen={(base) => {
        if (base) onPick(base);
      }}
    />
  );
  if (!desktop || !market)
    return (
      <>
        {prices}
        {market ? <PriceHistory key={market.symbol} market={market} facts={false} /> : null}
      </>
    );
  return (
    <>
      {prices}
      <MarketStrip key={'strip' + market.symbol} market={market} />
      <PaneRow cols="minmax(0, 1.65fr) minmax(0, 1fr)">
        <PriceHistory key={market.symbol} market={market} />
        <PublicBook market={market} />
      </PaneRow>
      <PaneRow cols="minmax(0, 1.5fr) minmax(0, 1fr)">
        <HourTable market={market} />
        <FactsPane market={market} />
      </PaneRow>
    </>
  );
}
