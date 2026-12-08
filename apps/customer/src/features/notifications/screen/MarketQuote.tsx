import { fmtPrice, useTicker, type Loadable, type TickerRow } from '../../../data';
import { alertsCopy } from './alerts-copy';
import type { AlertMarket } from './use-alerts';

/**
 * The chosen market's price beside the alert's Price box: its last trade and best bid and ask, from the same public
 * ticker the alert is checked against, so a person can tell how near the level they type is. A side the book does not
 * have reads "—", never zero.
 */
export function MarketQuote({ market }: { market: AlertMarket }) {
  const read = useTicker(market.symbol);
  return <MarketQuoteView read={read} quote={market.quote} tickSize={market.tickSize} />;
}

export function MarketQuoteView({ read, quote, tickSize }: { read: Loadable<TickerRow>; quote: string; tickSize: string | null }) {
  const copy = alertsCopy.useCopy();
  if (read.status !== 'ready') {
    const words =
      read.status === 'loading' ? copy.t('quoteLoading') : read.status === 'empty' ? copy.t('quoteEmpty') : copy.t('quoteFailed');
    return (
      <p className="lt-hint" role="status" data-testid="alerts-quote" data-state={read.status}>
        {words}
      </p>
    );
  }
  const rows = [
    ['quoteLast', read.data.last],
    ['quoteBid', read.data.bid],
    ['quoteAsk', read.data.ask],
  ] as const;
  return (
    <dl className="lt-kv" data-testid="alerts-quote" data-state="ready" aria-live="polite">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt>{copy.t(key)}</dt>
          <dd>
            {fmtPrice(value, tickSize)} {quote}
          </dd>
        </div>
      ))}
    </dl>
  );
}
