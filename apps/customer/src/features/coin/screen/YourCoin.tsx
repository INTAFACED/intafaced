import { Figures, Key, PanelKeys, PFoot } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import { positionOf } from './coin-math';
import { Amount, dec, isHiddenPath, Money, useLotBook, usePreferences, type Holding, num } from './deps';

export function YourCoin({ asset, holding }: { asset: string; holding: Holding }) {
  const { t } = coinCopy.useCopy();
  const { hideBalances } = usePreferences();
  const actions = [
    { label: t('Send'), href: '/pay/send', path: '/pay/send' },
    { label: t('Convert'), href: `/trade/convert?from=${encodeURIComponent(asset)}`, path: '/trade/convert' },
  ].filter((action) => !isHiddenPath(action.path));
  return (
    <section className="app-panel coin-yours" aria-label={t('Your {asset}', { asset })} data-testid="your-coin">
      <div className="app-panel__head">
        <h2 className="app-head" data-testid="coin-h2">
          {t('Your {asset}', { asset })}
        </h2>
      </div>
      <Figures
        items={[
          {
            label: t('Your balance'),
            value: <Amount value={`${num.coin(holding.total)} ${asset}`} hidden={hideBalances} />,
          },
          {
            label: t('Value'),
            value: (
              <Money
                value={holding.usdValue === null ? null : num.money(holding.usdValue)}
                hidden={hideBalances}
                testId="coin-yours__value"
              />
            ),
          },
        ]}
      />
      <dl className="app-lines">
        <div>
          <dt>{t('Available')}</dt>
          <dd className="app-num">
            <Amount value={`${num.coin(holding.available)} ${asset}`} hidden={hideBalances} />
          </dd>
        </div>
        <div>
          <dt>{t('In orders')}</dt>
          <dd className="app-num">
            <Amount value={`${num.coin(holding.inOrders)} ${asset}`} hidden={hideBalances} />
          </dd>
        </div>
      </dl>
      <CoinPosition asset={asset} priceUsd={holding.priceUsd ?? null} />
      {actions.length > 0 ? (
        <PFoot>
          <PanelKeys>
            {actions.map((action) => (
              <Key key={action.path} variant="grey" href={action.href}>
                {action.label}
              </Key>
            ))}
          </PanelKeys>
        </PFoot>
      ) : null}
    </section>
  );
}

const trendOf = (value: string | null) =>
  value === null ? '' : value.startsWith('-') || value.startsWith('−') ? ' app-down' : /[1-9]/.test(value) ? ' app-gain' : '';

function CoinPosition({ asset, priceUsd }: { asset: string; priceUsd: string | null }) {
  const { t } = coinCopy.useCopy();
  const { hideBalances } = usePreferences();
  const book = useLotBook('saved');
  const row = book.status === 'ready' ? (book.data.assets.find((entry) => entry.assetId === asset) ?? null) : null;
  const position = row ? positionOf(row, priceUsd) : null;
  const usd = (value: string | null) => (value === null ? t('Not known') : num.money(value));
  return (
    <section data-testid="coin-position" aria-label={t('Your position')}>
      <h3 className="coin-sub">{t('Your position')}</h3>
      {book.status === 'loading' ? (
        <p className="app-pline">{t('Reading your lot book')}</p>
      ) : book.status !== 'ready' ? (
        <p className="app-pline" role="status">
          {t('Your lot book could not be read')}
        </p>
      ) : position === null ? (
        <p className="app-pline" role="status">
          {row && (dec(row.uncountedQty) ?? 0n) > 0n ? t('Lots left out of {asset}', { asset }) : t('No open lots of {asset}', { asset })}
        </p>
      ) : (
        <>
          <dl className="app-lines">
            <div>
              <dt>{t('Quantity')}</dt>
              <dd className="app-num" data-figure="quantity">
                <Amount value={`${num.exact(position.quantity)} ${asset}`} hidden={hideBalances} />
              </dd>
            </div>
            <div>
              <dt>{t('Average price')}</dt>
              <dd className="app-num" data-figure="average-price">
                {position.averagePrice === null ? t('Not known') : num.priceUsd(position.averagePrice)}
              </dd>
            </div>
            <div>
              <dt>{t('Cost basis')}</dt>
              <dd className="app-num" data-figure="cost-basis">
                {usd(position.costBasis)}
              </dd>
            </div>
            <div>
              <dt>{t('Result')}</dt>
              <dd className={`app-num${trendOf(position.result)}`} data-figure="result">
                {position.result === null ? t('Not known') : num.moneyChange(position.result)}
              </dd>
            </div>
          </dl>
          <p className="app-pline">{t('Position note')}</p>
        </>
      )}
    </section>
  );
}
