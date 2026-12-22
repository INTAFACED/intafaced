import { useMemo, type ReactNode, type RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { Menu } from '@intafaced/ui/lit';
import { UNKNOWN, direction, fmtPct, useVenueTickers, venuePrices } from '../../../../data';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import type { VenueMarket } from '../../venue-api';
import { useVenueBest, useVenueTape } from '../../venue/live-reads';
import { useFreshAsOf } from '../../venue/shared-read';
import { spotStripCopy } from './spot-strip-copy';
import { spotVenueCopy } from './venue-copy';
import { TAPE_ROWS } from './VenueMarketData';

export function SpotStrip({
  market,
  markets,
  choose,
  layer,
  facts,
  tools,
}: {
  market: VenueMarket;
  markets: readonly VenueMarket[];
  choose: (symbol: string) => void;
  layer: RefObject<HTMLElement | null>;
  facts: ReactNode;
  tools: ReactNode;
}) {
  const { t } = spotStripCopy.useCopy();
  const { t: v } = spotVenueCopy.useCopy();
  const { timeZone } = usePreferences();
  const read = useVenueTickers();
  const tickers = useMemo(() => venuePrices(read), [read]);
  const day = tickers.status === 'ready' ? tickers.data : null;
  const ticker = day?.[market.symbol] ?? null;
  const change = ticker?.changePct24h ?? null;
  const last = useVenueTape(market.symbol, TAPE_ROWS).data?.value[0];
  const best = useVenueBest(market.symbol);
  const bestAt = useFreshAsOf(best.data);
  const side = (price: string | null | undefined) => (best.data === null ? '…' : price ? displayAmount(price) : v('Side empty'));
  return (
    <section className="lt-tight spot-strip" aria-label={t('Strip', { symbol: market.symbol })} data-testid="venue-ticker">
      <span className="lt-row">
        <Menu
          tone="bare"
          size="sm"
          align="start"
          className="pd-strip-markets"
          testId="spot-strip-markets"
          container={layer}
          look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
          triggerLabel={t('Change market', { symbol: market.symbol })}
          label={
            <>
              <strong data-testid="spot-strip-symbol">{market.symbol}</strong>
              <ChevronDown aria-hidden="true" />
            </>
          }
          items={markets.map((one) => {
            const price = day?.[one.symbol]?.last ?? null;
            return {
              key: one.symbol,
              label: one.symbol,
              hint: price === null ? UNKNOWN : displayAmount(price),
              chosen: one.symbol === market.symbol,
              testId: `spot-strip-markets-${one.symbol}`,
              onSelect: () => choose(one.symbol),
            };
          })}
        />
        <span className="lt-label">{t('Last')}</span>
        <span className="lt-num spot-strip-last" data-testid="venue-last" data-trade-id={last?.tradeId}>
          {last ? `${displayAmount(last.price)} ${market.quoteAsset}` : v('No print')}
        </span>
        <span
          className="lt-num"
          data-testid="spot-strip-change"
          data-sign={direction(change) ?? undefined}
          title={change === null ? t('Change unread') : t('Change')}
        >
          {change === null ? UNKNOWN : fmtPct(change)}
        </span>
      </span>
      <dl className="lt-row spot-strip-figures">
        <div>
          <dt className="lt-label">{t('Bid')}</dt>
          <dd className="lt-num" data-testid="venue-best-bid">
            {side(best.data?.value.bid)}
          </dd>
        </div>
        <div>
          <dt className="lt-label">{t('Ask')}</dt>
          <dd className="lt-num" data-testid="venue-best-ask">
            {side(best.data?.value.ask)}
          </dd>
        </div>
        <div>
          <dt className="lt-label">{t('Volume')}</dt>
          <dd className="lt-num" data-testid="spot-strip-volume" title={ticker?.quoteVolume24h == null ? t('Not published') : undefined}>
            {ticker?.quoteVolume24h == null ? UNKNOWN : `${displayAmount(ticker.quoteVolume24h)} ${market.quoteAsset}`}
          </dd>
        </div>
        <div>
          <dt className="lt-label">{t('Updated')}</dt>
          <dd data-testid="venue-market-as-of">{bestAt && !Number.isNaN(Date.parse(bestAt)) ? stamp(bestAt, timeZone) : '…'}</dd>
        </div>
      </dl>
      <div className="spot-strip-facts">{facts}</div>
      <span className="lt-row spot-strip-tools">{tools}</span>
    </section>
  );
}
