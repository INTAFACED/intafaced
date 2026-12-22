import { Coin, Pane, PaneEmpty } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import { num } from '../../../../data';
import { openSpot, useMarketCatalogue } from '../../../../data/market-catalogue';
import { UNKNOWN } from '../../../../data/format';
import { buyCopy, coinName } from './copy';
import { coinOptions } from './order-plan';

export function BuyPrices({ chosen, selling, onPick }: { chosen: string | null; selling: boolean; onPick: (base: string) => void }) {
  const copy = buyCopy.useCopy();
  const { t } = copy;
  const { markets, tickers } = openSpot(useMarketCatalogue());
  if (markets.status !== 'ready') return null;
  const coins = coinOptions(markets.data);
  const prices = tickers.status === 'ready' ? tickers.data : null;
  const picked = chosen ?? coins[0]?.base ?? null;
  const title = selling ? t('Sell prices') : t('Buy prices');
  return (
    <Pane flush title={title} sub={t('Buy prices sub')} testId="buy-prices">
      {coins.length === 0 ? (
        <PaneEmpty>{t('No coins title')}</PaneEmpty>
      ) : (
        <table className="tk-table" aria-label={title}>
          <thead>
            <tr>
              <th scope="col">{t('Coin column')}</th>
              <th scope="col">{t('Price column')}</th>
              <th scope="col">{t('Day change')}</th>
            </tr>
          </thead>
          <tbody>
            {coins.map((coin) => {
              const market = coin.markets.USDT ?? coin.markets.USDC ?? Object.values(coin.markets)[0] ?? null;
              const ticker = market && prices ? prices[market.symbol] : undefined;
              const change = ticker?.changePct24h ?? null;
              const trend = num.trend(change);
              const named = coinName(coin.base, copy);
              return (
                <tr key={coin.base} aria-current={coin.base === picked ? 'true' : undefined}>
                  <th scope="row">
                    <a
                      className="tk-coin"
                      href={`/trade/buy?asset=${encodeURIComponent(coin.base)}`}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        onPick(coin.base);
                      }}
                    >
                      <Coin asset={coin.base} />
                      <b>{coin.base}</b>
                      {named ? <small>{named}</small> : null}
                    </a>
                  </th>
                  <td className="app-num">{ticker?.last && market ? `${num.price(ticker.last)} ${market.quote}` : UNKNOWN}</td>
                  <td className="app-num" data-trend={trend === 'flat' ? undefined : trend}>
                    {change === null ? UNKNOWN : num.percent(change)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}
