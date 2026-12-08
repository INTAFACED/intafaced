import { useMemo } from 'react';
import { localeDateTime } from '@intafaced/i18n/display';
import { Button, StateBlock } from '@intafaced/ui/lit';
import { Candles, type Candle } from '@intafaced/ui/lit/templates';
import { useResource } from '../../../../shared/resource';
import { useDeskApi } from '../desk/data';
import { optionsCopy } from '../options/copy';
import { useOptionMarkets, useOptionQuotes } from '../options/data';
import { useFigure } from '../options/shared';
import { Refusal } from '../rooms/RoomNotices';
import { fmtAmount } from '../rooms/ui';
import { ChartOf } from './ChartOf';
import { openTicket, useContractName, type DeskOptions } from './options-state';
import { deskOptionsCopy } from './options-copy';
import './options.css';
import './scanner.css';

/** The contract chart's period: one candle an hour, as many as one read answers. */
const INTERVAL = '1h';

/**
 * The chart of the contract picked in the options chain (the redesign's contract chart): its own candles, from the
 * trades it has had (svc-trade's candles per market, never a modelled line), its last candle's open, high, low and close,
 * its quote, and Buy to open and Sell to open, which bring the ticket up on that side. With no trades it draws nothing
 * and says why. Its foot's Option ⇕ picker (S02) turns the panel back to the market's own chart.
 */
export function ContractChart({ options, base }: { options: DeskOptions; base: string }) {
  const { t } = deskOptionsCopy.useCopy();
  const { t: o } = optionsCopy.useCopy();
  const figure = useFigure();
  const contractName = useContractName();
  const api = useDeskApi();
  const markets = useOptionMarkets();
  const quotes = useOptionQuotes(base);
  const symbol = options.contract ?? '';
  const market = (markets.status === 'ready' ? markets.data : []).find((m) => m.symbol === symbol);
  const quote = quotes.get(symbol);
  const { resource, reload } = useResource((signal) => api.history(symbol, INTERVAL, signal), `contract-candles:${symbol}:${INTERVAL}`);
  const candles = useMemo<Candle[]>(
    () =>
      resource.status === 'ready'
        ? resource.data.map(([at, open, high, low, close]) => ({
            key: String(at),
            open,
            high,
            low,
            close,
            title: t('Candle', { at: localeDateTime(at), open, high, low, close }),
            marks: { 'data-testid': 'perps-contract-candle' },
          }))
        : [],
    [resource, t],
  );
  if (!market) return null;
  const name = contractName(market);
  const last = candles.at(-1);
  const quoted = (value: string | null | undefined) => figure(fmtAmount(value), quote?.test);
  const traded = (value: string) => figure(fmtAmount(value), market.paper);
  return (
    <div className="rd pd-own pdo pdo-chart" data-testid="perps-contract-chart">
      <div className="pdo-chart-head">
        <h2 className="pdo-chart-title">{name}</h2>
      </div>
      <p className="pdo-chart-quote lt-num" data-testid="perps-contract-quote">
        {last
          ? `${t('Candle line', { open: traded(last.open), high: traded(last.high), low: traded(last.low), close: traded(last.close) })} `
          : null}
        {t('Quote line', { bid: quoted(quote?.bid), ask: quoted(quote?.ask) })}
      </p>
      {resource.status === 'loading' ? (
        <StateBlock kind="loading" rows={3} />
      ) : resource.status === 'failed' ? (
        <Refusal words={{ title: t('Chart unread'), body: o('Try again reason') }} onRetry={reload} size="inline" />
      ) : (
        <Candles
          label={t('Contract candles', { contract: name })}
          candles={candles}
          empty={t(quote?.ask || quote?.bid ? 'No trades' : 'No trades or quotes')}
        />
      )}
      <div className="pdo-chart-sides">
        {(['buy', 'sell'] as const).map((side) => (
          <Button
            key={side}
            tone="bare"
            className={side === 'buy' ? 'scan-trade-btn scan-trade-buy' : 'scan-trade-btn scan-trade-short'}
            aria-label={t(side === 'buy' ? 'Buy to open on' : 'Sell to open on', { contract: name })}
            onClick={() => openTicket(options, symbol, side, quote)}
          >
            {t(side === 'buy' ? 'Buy to open' : 'Sell to open')}
          </Button>
        ))}
      </div>
      <div className="chart-footer pdo-chart-foot" data-testid="perps-contract-chart-foot">
        <ChartOf options={options} />
      </div>
    </div>
  );
}
