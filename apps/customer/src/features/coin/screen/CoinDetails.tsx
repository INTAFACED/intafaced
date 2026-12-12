import { useId, useState } from 'react';
import { Icon, Key, Sheet } from '@intafaced/ui/app';
import { useCoinTicker } from './coin-prices';
import { aboutFor } from './about';
import { coinCopy } from './copy';
import {
  Amount,
  Money,
  num,
  partialWindowStart,
  RecurringBuyButton,
  sinceLabel,
  usePreferences,
  useSupportedAssets,
  type Holding,
  type Loadable,
  type PortfolioSummary,
} from './deps';

const UNKNOWN = '—';

function Term({ label, rule, open, onOpen }: { label: string; rule: string; open: boolean; onOpen: (open: boolean) => void }) {
  const { t } = coinCopy.useCopy();
  const id = useId();
  return (
    <>
      <dt>
        {label}
        <Key
          variant="quiet"
          data-testid="coin-term"
          aria-label={t('About {label}', { label })}
          aria-expanded={open}
          aria-describedby={open ? id : undefined}
          onClick={() => onOpen(!open)}
          onFocus={() => onOpen(true)}
          onBlur={() => onOpen(false)}
          onPointerEnter={() => onOpen(true)}
          onPointerLeave={() => onOpen(false)}
        >
          <Icon name="alert" small />
        </Key>
      </dt>
      {open ? (
        <p className="coin-tip" role="tooltip" id={id}>
          {rule}
        </p>
      ) : null}
    </>
  );
}

function Stat({
  testId,
  label,
  rule,
  children,
  network,
}: {
  testId: string;
  label: string;
  rule: string;
  children: React.ReactNode;
  network?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={testId} data-network={network}>
      <Term label={label} rule={rule} open={open} onOpen={setOpen} />
      <dd data-testid="coin-stats__value">{children}</dd>
    </div>
  );
}

export function holdingOf(portfolio: Loadable<PortfolioSummary>, asset: string): Holding | null | 'unknown' {
  if (portfolio.status === 'ready') return portfolio.data.holdings.find((h) => h.asset === asset) ?? null;
  if (portfolio.status === 'empty') return null;
  return 'unknown';
}

/**
 * The coin's details, one tap from the page (the About panel's "Details"): what the drawing leaves off the page but a
 * person or a proven step still needs. Your balance, market cap, its networks with contracts and links, and the
 * recurring buy (J-copy-bots-otc-16).
 */
export function CoinDetails({
  asset,
  name,
  symbol,
  portfolio,
  onClose,
}: {
  asset: string;
  name: string;
  symbol: string | null;
  portfolio: Loadable<PortfolioSummary>;
  onClose: () => void;
}) {
  const { t } = coinCopy.useCopy();
  const { timeZone, hideBalances } = usePreferences();
  const held = holdingOf(portfolio, asset);
  const about = aboutFor(asset);
  return (
    <Sheet title={t('{name} details', { name })} onClose={onClose} test={false}>
      <div className="coin-details" data-testid="coin-details">
        {about && about.length > 1 ? (
          <div className="coin-words coin-words--sheet">
            {about.slice(1).map((text) => (
              <p key={text}>{text}</p>
            ))}
          </div>
        ) : null}
        <dl className="app-lines">
          <Stat testId="stat-balance" label={t('Your balance')} rule={t('Your balance rule')}>
            {portfolio.status === 'loading' || held === 'unknown' ? (
              UNKNOWN
            ) : held === null ? (
              <Amount value={`0 ${asset}`} hidden={hideBalances} />
            ) : (
              <>
                <Amount value={`${num.coin(held.total)} ${asset}`} hidden={hideBalances} />
                <span className="app-t2">
                  <Money value={held.usdValue === null ? null : num.money(held.usdValue)} hidden={hideBalances} />
                </span>
              </>
            )}
          </Stat>
          <Stat testId="stat-market-cap" label={t('Market cap')} rule={t('Market cap rule')}>
            {t('not published')}
          </Stat>
          <CoinNetworks asset={asset} />
        </dl>
        {symbol ? <YoungNote symbol={symbol} timeZone={timeZone} /> : null}
        <div className="coin-repeat">
          <RecurringBuyButton asset={asset} />
        </div>
      </div>
    </Sheet>
  );
}

function YoungNote({ symbol, timeZone }: { symbol: string; timeZone: Parameters<typeof sinceLabel>[1] }) {
  const { t } = coinCopy.useCopy();
  const ticker = useCoinTicker(symbol);
  const partial = partialWindowStart(ticker.status === 'ready' ? ticker.data : undefined, Date.now());
  if (partial === null) return null;
  return (
    <p className="app-pline" data-testid="stat-young">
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
      <Stat testId="coin-network" label={t('Networks')} rule={t('Networks rule')}>
        {registry.resource.status === 'loading'
          ? UNKNOWN
          : registry.resource.status === 'failed'
            ? t('not read')
            : row === null || row.networks.length === 0
              ? t('not listed')
              : row.networks.map((network) => network.label).join(', ')}
      </Stat>
      {known.map((network) => (
        <Stat
          key={network.networkId}
          testId="coin-network-detail"
          network={network.networkId}
          label={t('On {network}', { network: network.label })}
          rule={t('Network detail rule')}
        >
          {network.contract !== null ? (
            <span className="coin-contract" data-testid="coin-contract" aria-label={t('Contract on {network}', { network: network.label })}>
              {network.contract}
            </span>
          ) : null}
          {network.links.map((link) => (
            <a key={link.url} data-testid="coin-link" href={link.url} target="_blank" rel="noopener noreferrer">
              {link.label}
            </a>
          ))}
        </Stat>
      ))}
    </>
  );
}
