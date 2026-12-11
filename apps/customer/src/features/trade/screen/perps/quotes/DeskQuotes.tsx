/**
 * The desk contract's first slice: a quotes panel (the design's watchlist quote rows) on the desk contract, fed by one
 * adapter over our back end. REST `markets.quotes` gives each row its snapshot every 30 seconds; the market-data
 * surface's `quote` and `trade` frames move it between reads. A row whose stream is down keeps its last figures and
 * says it is delayed.
 */
import { useReducer } from 'react';
import { useKept } from '../../../../../shared/kept';
import { useLiveMarketWatch } from '../../../../../shared/live-market-watch';
import { useInterval } from '../../../../../shared/outside';
import { useResource } from '../../../../../shared/resource';
import { readDeskQuotes, watchDeskQuotes, type DeskQuotesBackend } from './desk-quotes-adapter';
import { deskQuotesCopy } from './desk-quotes-copy';
import { changePct, liveReducer, quoteRows } from './desk-quotes-state';

const SNAPSHOT_MS = 30_000;
const DASH = '–';

export function DeskQuotes({ symbols, backend }: { readonly symbols: readonly string[]; readonly backend: DeskQuotesBackend }) {
  const { t } = deskQuotesCopy.useCopy();
  const key = symbols.join(',');
  const { resource, reload } = useResource((signal) => readDeskQuotes(backend, symbols, signal), `desk-quotes:${key}`);
  useInterval(reload, SNAPSHOT_MS);
  const snapshot = useKept(resource.status === 'ready' ? resource.data : null);
  const [live, tell] = useReducer(liveReducer, {});
  useLiveMarketWatch(
    () =>
      watchDeskQuotes(
        backend,
        symbols,
        (frame) => tell({ kind: 'frame', frame }),
        (symbol) => tell({ kind: 'down', symbol }),
      ),
    key,
  );
  const rows = quoteRows(symbols, snapshot, live);
  const refusal = resource.status === 'failed' ? resource.failure.message : null;
  return (
    <section aria-label={t('Quotes')} data-testid="desk-quotes">
      {refusal ? <p role="alert">{t('Unavailable', { reason: refusal })}</p> : null}
      <table className="w-full tabular-nums">
        <thead>
          <tr>
            <th scope="col">{t('Market')}</th>
            <th scope="col">{t('Last')}</th>
            <th scope="col">{t('Change')}</th>
            <th scope="col">{t('Bid')}</th>
            <th scope="col">{t('Ask')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.symbol} data-symbol={row.symbol} data-live={row.live ? 'yes' : 'no'}>
              <th scope="row">
                {row.symbol}
                {row.live ? null : <span className="sr-only"> {t('Delayed')}</span>}
                {row.halted ? <span> {t('Halted')}</span> : null}
              </th>
              <td>{row.last ?? DASH}</td>
              <td>{changePct(row) ?? DASH}</td>
              <td title={row.bidSize ? t('Size', { size: row.bidSize }) : undefined}>{row.bid ?? DASH}</td>
              <td title={row.askSize ? t('Size', { size: row.askSize }) : undefined}>{row.ask ?? DASH}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
