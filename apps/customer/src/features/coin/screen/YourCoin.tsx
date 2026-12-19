import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { Fail, Figures, Note, Skel } from '@intafaced/ui/app';
import { More } from '../../../proto/box/Rows';
import { TRIAL } from '../../../proto/box/trial';
import { coinCopy } from './copy';
import { positionOf } from './coin-math';
import type { CoinAccount } from './coin-account';
import { Amount, dec, Money, num, ratio, str, times, useLotBook, usePreferences, type Holding } from './deps';
import type { Resource } from '../../../shared/resource';

const trendOf = (value: string | null) =>
  value === null ? '' : value.startsWith('-') || value.startsWith('−') ? ' app-down' : /[1-9]/.test(value) ? ' app-gain' : '';

export function YourPosition({ asset, account, holding }: { asset: string; account: Resource<CoinAccount>; holding: Holding | null }) {
  const { t } = coinCopy.useCopy();
  const { hideBalances } = usePreferences();
  const position = !hideBalances && account.status === 'ready' ? (account.data.positions[0] ?? null) : null;
  const count = position
    ? t(position.side === 'long' ? 'Long {times}' : 'Short {times}', { times: num.times(position.leverageBps) })
    : null;
  return (
    <section
      className="app-panel"
      aria-labelledby="coin-yours-title"
      data-testid="your-coin"
      data-thing={TRIAL && position ? `position:${position.symbol}` : undefined}
    >
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-yours-title" data-testid="coin-h2">
          {t('Your position')}
          {count ? <span className="app-panel__count">{count}</span> : null}
        </h2>
        {position ? <More thing={`position:${position.symbol}`} /> : null}
      </div>
      {hideBalances ? (
        <Amount value="" hidden />
      ) : account.status === 'loading' ? (
        <Skel rows={3} label={t('Your position')} />
      ) : position ? (
        account.status === 'ready' ? (
          <PerpPosition asset={asset} positions={account.data.positions} />
        ) : null
      ) : holding ? (
        <SpotPosition asset={asset} holding={holding} />
      ) : account.status === 'failed' ? (
        <div data-state="failed">
          <Fail name={t('Your position could not be read')} />
        </div>
      ) : (
        <div data-state="none">
          <Note name={t('No {asset} position', { asset })} sub={t('No position body', { asset })} />
        </div>
      )}
    </section>
  );
}

function PerpPosition({ asset, positions }: { asset: string; positions: VenuePosition[] }) {
  const { t } = coinCopy.useCopy();
  const { hideBalances } = usePreferences();
  return (
    <>
      {positions.map((position) => {
        const size = dec(position.size);
        const mark = dec(position.markPrice);
        const entry = dec(position.entryPrice);
        const value = size === null || mark === null ? null : str(times(size, mark));
        const cost = size === null || entry === null ? null : times(size, entry);
        const pnl = dec(position.unrealisedPnl);
        const share = pnl === null || cost === null ? null : ratio(pnl, cost);
        return (
          <div key={`${position.symbol}:${position.side}`} data-testid="coin-perp-position">
            <Figures
              wrap
              items={[
                {
                  label: t('Unrealised P&L'),
                  value: (
                    <span className={trendOf(position.unrealisedPnl)}>
                      <Money value={num.moneyChange(position.unrealisedPnl)} hidden={hideBalances} />{' '}
                      <span className="app-label">{share === null ? '' : num.percent(str(share))}</span>
                    </span>
                  ),
                },
                { label: t('Value'), value: <Money value={num.money(value)} hidden={hideBalances} testId="coin-yours__value" /> },
              ]}
            />
            <dl className="app-lines">
              <div>
                <dt>{t('Size')}</dt>
                <dd className="app-num" data-figure="size">
                  <Amount value={`${num.coin(position.size)} ${asset}`} hidden={hideBalances} />
                </dd>
              </div>
              <div>
                <dt>{t('Entry')}</dt>
                <dd className="app-num" data-figure="entry">
                  {num.price(position.entryPrice)}
                </dd>
              </div>
            </dl>
          </div>
        );
      })}
    </>
  );
}

function SpotPosition({ asset, holding }: { asset: string; holding: Holding }) {
  const { t } = coinCopy.useCopy();
  const { hideBalances } = usePreferences();
  const book = useLotBook('saved');
  const row = book.status === 'ready' ? (book.data.assets.find((entry) => entry.assetId === asset) ?? null) : null;
  const position = row ? positionOf(row, holding.priceUsd ?? null) : null;
  return (
    <div data-testid="coin-position">
      <Figures
        wrap
        items={[
          {
            label: t('Your balance'),
            value: (
              <span data-figure="quantity">
                <Amount value={`${num.coin(holding.total)} ${asset}`} hidden={hideBalances} />
              </span>
            ),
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
          <dd className="app-num" data-figure="available">
            <Amount value={`${num.coin(holding.available)} ${asset}`} hidden={hideBalances} />
          </dd>
        </div>
        <div>
          <dt>{t('Average price')}</dt>
          <dd className="app-num" data-figure="average-price">
            {book.status === 'loading'
              ? t('Reading your lot book')
              : position?.averagePrice
                ? num.priceUsd(position.averagePrice)
                : t('Not known')}
          </dd>
        </div>
        <div>
          <dt>{t('Cost basis')}</dt>
          <dd className="app-num" data-figure="cost-basis">
            {position?.costBasis ? num.money(position.costBasis) : t('Not known')}
          </dd>
        </div>
        <div>
          <dt>{t('Result')}</dt>
          <dd className={`app-num${trendOf(position?.result ?? null)}`} data-figure="result">
            {position?.result ? num.moneyChange(position.result) : t('Not known')}
          </dd>
        </div>
      </dl>
    </div>
  );
}
