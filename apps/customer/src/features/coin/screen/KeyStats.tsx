import { InfoTip } from '@intafaced/ui/lit';
import { useCoinTicker } from './coin-prices';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { coinCopy } from './copy';
import {
  Amount,
  fmtAmount,
  fmtPrice,
  fmtUsd,
  Money,
  partialWindowStart,
  sinceLabel,
  usePreferences,
  useSupportedAssets,
  type Holding,
  type Loadable,
  type PortfolioSummary,
} from './deps';

function Term({ label, rule }: { label: string; rule: string }) {
  const { t } = coinCopy.useCopy();
  return (
    <dt>
      {label} <InfoTip text={rule} label={t('About {label}', { label })} data-testid="coin-term" />
    </dt>
  );
}

export function holdingOf(portfolio: Loadable<PortfolioSummary>, asset: string): Holding | null | 'unknown' {
  if (portfolio.status === 'ready') return portfolio.data.holdings.find((h) => h.asset === asset) ?? null;
  if (portfolio.status === 'empty') return null;
  return 'unknown';
}

export function KeyStats({
  asset,
  symbol,
  tickSize,
  portfolio,
}: {
  asset: string;
  symbol: string | null;
  tickSize: string | null;
  portfolio: Loadable<PortfolioSummary>;
}) {
  const { t } = coinCopy.useCopy();
  const { timeZone, hideBalances } = usePreferences();
  const held = holdingOf(portfolio, asset);
  return (
    <section data-testid="coin-stats" className="lt-stack" aria-label={t('Key stats')}>
      <dl className="lt-kv">
        {symbol ? <MarketRows symbol={symbol} asset={asset} tickSize={tickSize} timeZone={timeZone} /> : null}
        <div data-testid="stat-balance">
          <Term label={t('Your balance')} rule={t('Your balance rule')} />
          <dd data-testid="coin-stats__value">
            {portfolio.status === 'loading' ? (
              <Skeleton shape="text" count={1} />
            ) : held === 'unknown' ? (
              '—'
            ) : held === null ? (
              <Amount value={`0 ${asset}`} hidden={hideBalances} />
            ) : (
              <>
                <Amount value={`${fmtAmount(held.total, { places: 8 })} ${asset}`} hidden={hideBalances} />
                <Money value={held.usdValue === null ? null : fmtUsd(held.usdValue)} hidden={hideBalances} />
              </>
            )}
          </dd>
        </div>
        <div data-testid="stat-market-cap">
          <Term label={t('Market cap')} rule={t('Market cap rule')} />
          <dd data-testid="coin-stats__value">{t('not published')}</dd>
        </div>
        <CoinNetworks asset={asset} />
      </dl>
      {symbol ? <YoungNote symbol={symbol} timeZone={timeZone} /> : null}
    </section>
  );
}

function MarketRows({
  symbol,
  asset,
  tickSize,
  timeZone,
}: {
  symbol: string;
  asset: string;
  tickSize: string | null;
  timeZone: Parameters<typeof sinceLabel>[1];
}) {
  const { t } = coinCopy.useCopy();
  const ticker = useCoinTicker(symbol);
  const row = ticker.status === 'ready' ? ticker.data : null;
  const loading = ticker.status === 'loading';
  const price = (value: string | null | undefined) => (value ? `$${fmtPrice(value, tickSize)}` : '—');
  const cell = (value: string) => (loading ? <Skeleton shape="text" count={1} /> : value);
  return (
    <>
      <div data-testid="stat-high">
        <Term label={t('24h high')} rule={t('24h high rule')} />
        <dd data-testid="coin-stats__value">{cell(price(row?.high24h))}</dd>
      </div>
      <div data-testid="stat-low">
        <Term label={t('24h low')} rule={t('24h low rule')} />
        <dd data-testid="coin-stats__value">{cell(price(row?.low24h))}</dd>
      </div>
      <div data-testid="stat-volume">
        <Term label={t('24h volume', { asset })} rule={t('24h volume rule')} />
        <dd data-testid="coin-stats__value">{cell(row?.baseVolume24h ? fmtAmount(row.baseVolume24h, { places: 4 }) : '—')}</dd>
      </div>
    </>
  );
}

function YoungNote({ symbol, timeZone }: { symbol: string; timeZone: Parameters<typeof sinceLabel>[1] }) {
  const { t } = coinCopy.useCopy();
  const ticker = useCoinTicker(symbol);
  const partial = partialWindowStart(ticker.status === 'ready' ? ticker.data : undefined, Date.now());
  if (partial === null) return null;
  return (
    <p className="lt-hint" data-testid="stat-young">
      {t('Younger than a day', { time: sinceLabel(partial, timeZone) })}
    </p>
  );
}

function CoinNetworks({ asset }: { asset: string }) {
  const { t } = coinCopy.useCopy();
  const registry = useSupportedAssets();
  const row =
    registry.resource.status === 'ready'
      ? (registry.resource.data.assets.find(
          (entry) =>
            entry.assetId === asset &&
            entry.state === 'active' &&
            (entry.allowedActions.includes('deposit') || entry.allowedActions.includes('withdraw')),
        ) ?? null)
      : null;
  const known = (row?.networks ?? []).filter((network) => network.contract !== null || network.links.length > 0);
  return (
    <>
      <div data-testid="coin-network">
        <Term label={t('Networks')} rule={t('Networks rule')} />
        <dd data-testid="coin-stats__value">
          {registry.resource.status === 'loading'
            ? '—'
            : registry.resource.status === 'failed'
              ? t('not read')
              : row === null || row.networks.length === 0
                ? t('not listed')
                : row.networks.map((network) => network.label).join(', ')}
        </dd>
      </div>
      {known.map((network) => (
        <div key={network.networkId} data-testid="coin-network-detail" data-network={network.networkId}>
          <Term label={t('On {network}', { network: network.label })} rule={t('Network detail rule')} />
          <dd data-testid="coin-stats__value">
            {network.contract !== null ? (
              <span
                className="lt-mono lt-wrap"
                data-testid="coin-contract"
                aria-label={t('Contract on {network}', { network: network.label })}
              >
                {network.contract}
              </span>
            ) : null}
            {network.links.map((link) => (
              <a key={link.url} className="lt-link" data-testid="coin-link" href={link.url} target="_blank" rel="noopener noreferrer">
                {link.label}
              </a>
            ))}
          </dd>
        </div>
      ))}
    </>
  );
}
