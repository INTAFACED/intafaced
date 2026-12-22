import { useState, type ReactNode } from 'react';
import { ChipGroup, Coin, Key } from '@intafaced/ui/app';
import { HistoryChart } from '../../../shared/HistoryChart';
import { rangeOf, useVenueSpan, type VenueSpan } from '../../../data/venue-day';
import { PaneChart } from '../../../shared/PaneChart';
import { useFavorites } from '../../../data';
import { useSession } from '../../session';
import { assetName, homeCopy } from './copy';
import { commandCopy } from './command-copy';
import { moveText, Shown, trendOf, UNKNOWN } from './app-parts';
import { signedSize, type DeskRow, type HeldState } from './desk-rows';
import { coinHref, dec, isHiddenPath, num, str, useSparklines, type Decimal, type TickerRow } from './deps';
import { ratio, sumOf, times } from '../../../data/decimal';
import type { Listing } from './select';

type Span = '1D' | '1M' | '1Y';
const READ: Record<Span, VenueSpan> = { '1D': '1d', '1M': '30d', '1Y': '1y' };

export type AssetPaneProps = {
  asset: string;
  row: DeskRow | null;
  listing: Listing | undefined;
  quote: TickerRow | undefined;
  mark: Decimal | null;
  source: string;
  hidden: boolean;
  known: HeldState;
  cash: Decimal | null;
  ticket: ReactNode;
  onClose: () => void;
};

function PriceChart({ asset, listing, source, aside }: { asset: string; listing: Listing | undefined; source: string; aside: ReactNode }) {
  const { t } = commandCopy.useCopy();
  const [span, setSpan] = useState<Span>('1D');
  const symbol = listing?.symbol;
  const timed = source === 'venue';
  const venue = useVenueSpan(timed && symbol ? symbol : null, READ[span]);
  const own = useSparklines(!timed && symbol ? [symbol] : []);
  const label = t('Asset chart', { asset, span: t(span === '1D' ? 'Span day' : span === '1M' ? 'Span month' : 'Span year') });
  const closes = !timed && symbol && own.status === 'ready' ? (own.data[symbol] ?? []) : [];
  return (
    <>
      <div className="hd-asset-bar">
        {timed && symbol ? (
          <ChipGroup
            label={t('Chart span')}
            chosen={span}
            onChoose={setSpan}
            options={[
              { id: '1D', label: t('Span day') },
              { id: '1M', label: t('Span month') },
              { id: '1Y', label: t('Span year') },
            ]}
          />
        ) : null}
        {aside}
      </div>
      {(timed ? venue : own).status === 'loading' ? (
        <div className="hd-asset-plot" aria-busy="true" />
      ) : listing && venue.status === 'ready' ? (
        <div className="hd-asset-plot">
          <PaneChart candles={venue.data} asOf={venue.asOf} span={READ[span]} market={listing.market} label={label} />
        </div>
      ) : closes.length > 1 ? (
        <div className="hd-asset-plot">
          <HistoryChart
            kind="market"
            tickSize={listing?.market.tickSize ?? null}
            quote={listing?.market.quote}
            label={label}
            points={closes.map((value) => ({ value, at: '' }))}
          />
        </div>
      ) : (
        <p className="hd-asset-plot hd-quiet">{t('Asset chart none')}</p>
      )}
    </>
  );
}

function DayRange({ low, high, last, listing }: { low: Decimal | null; high: Decimal | null; last: Decimal | null; listing: Listing }) {
  const { t } = commandCopy.useCopy();
  const lo = dec(low),
    hi = dec(high),
    now = dec(last);
  const at = lo !== null && hi !== null && now !== null && hi > lo ? ((now - lo) * 10000n) / (hi - lo) : null;
  const place = at === null ? null : at < 0n ? 0n : at > 10000n ? 10000n : at;
  return (
    <div className="hd-asset-range">
      <span>
        {t('Low')} <bdi>{num.marketPrice(listing.market, low)}</bdi>
      </span>
      <svg aria-hidden="true" viewBox="0 0 10000 8" preserveAspectRatio="none">
        <rect y="3.5" width="10000" height="1" />
        {place !== null && <rect x={String(place > 120n ? place - 120n : 0n)} y="1" width="240" height="6" rx="3" />}
      </svg>
      <span>
        {t('High')} <bdi>{num.marketPrice(listing.market, high)}</bdi>
      </span>
    </div>
  );
}

function Holding({ asset, row, hidden, known, cash }: Pick<AssetPaneProps, 'asset' | 'row' | 'hidden' | 'known' | 'cash'>) {
  const { t } = commandCopy.useCopy();
  const positions = row?.positions ?? [];
  const masked = (value: string | null, slot: 'money' | 'amount' = 'money') => <Shown value={value} hidden={hidden} slot={slot} />;
  if (known === 'wallet' || known === 'reading' || known === 'unread')
    return (
      <section className="hd-asset-own" aria-label={t('Your asset', { asset })}>
        <h3>{t('Your asset', { asset })}</h3>
        <p className="hd-quiet">
          {t(known === 'wallet' ? 'Connect to see asset' : known === 'reading' ? 'Reading your asset' : 'Asset unread', { asset })}
        </p>
      </section>
    );
  if (!row || known === 'none')
    return (
      <section className="hd-asset-own" aria-label={t('Your asset', { asset })}>
        <h3>{t('Not held', { asset })}</h3>
        <dl className="hd-pairs">
          <div>
            <dt>{t('Cash to spend')}</dt>
            <dd>{masked(num.money(cash))}</dd>
          </div>
        </dl>
      </section>
    );
  const size = signedSize(positions);
  const spotUnits = dec(row.amount),
    perpUnits = dec(size);
  const units = spotUnits === null || perpUnits === null ? null : str(spotUnits + perpUnits);
  const nearest = row.risk.distance;
  const margins = positions.map((p) => dec(p.margin));
  const marginsKnown = margins.filter((value) => value !== null);
  const margin = positions.length > 0 && marginsKnown.length === margins.length ? str(sumOf(marginsKnown)) : null;
  const liq = positions.find((p) => p.liquidationPrice?.known)?.liquidationPrice;
  return (
    <section className="hd-asset-own" aria-label={t('Your asset', { asset })}>
      <h3>{t('Your asset', { asset })}</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('Source')}</th>
            <th scope="col">{t('Units')}</th>
            <th scope="col">{t('Exposure')}</th>
            <th scope="col">{t('Change')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{t('Spot')}</th>
            <td>{masked(num.coin(row.amount), 'amount')}</td>
            <td>{masked(num.money(row.risk.spot))}</td>
            <td data-trend={hidden ? undefined : trendOf(row.usdChange24h)}>
              {masked(num.moneyChange(row.usdChange24h))} <small>{t('Day suffix')}</small>
            </td>
          </tr>
          {positions.map((p) => {
            const own = dec(p.size),
              mark = dec(p.markPrice);
            const units = own === null ? null : p.side === 'short' ? -own : own;
            const signed = units === null ? null : str(units);
            const value = units === null || mark === null ? null : str(times(units, mark));
            return (
              <tr key={p.symbol + p.side}>
                <th scope="row" data-trend={p.side === 'long' ? 'gain' : 'loss'}>
                  {t(p.side === 'long' ? 'Long {times}' : 'Short {times}', { times: num.times(p.leverageBps) })}
                </th>
                <td>{masked(num.coin(signed), 'amount')}</td>
                <td>{masked(num.moneyChange(value))}</td>
                <td data-trend={hidden ? undefined : trendOf(p.unrealisedPnl)}>
                  {masked(num.moneyChange(p.unrealisedPnl))} <small>{t('Open suffix')}</small>
                </td>
              </tr>
            );
          })}
        </tbody>
        {positions.length > 0 && (
          <tfoot>
            <tr>
              <th scope="row">{t('Combined')}</th>
              <td>{masked(num.coin(units), 'amount')}</td>
              <td>{masked(num.money(row.risk.net))}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {positions.length > 0 && !hidden && (
        <p className="hd-asset-risk">
          <span>
            {t('Margin used')} <b>{num.money(margin)}</b>
          </span>
          <span>
            {t('Est liquidation')} <b>{liq?.known ? num.price(liq.value) : UNKNOWN}</b>
            {nearest !== null && <> ({t('Away', { share: num.share(nearest) })})</>}
          </span>
        </p>
      )}
    </section>
  );
}

function MarketBook({ quote, listing }: { quote: TickerRow; listing: Listing }) {
  const { t } = commandCopy.useCopy();
  const bid = dec(quote.bid),
    ask = dec(quote.ask);
  const gap = bid !== null && ask !== null && ask >= bid ? ask - bid : null;
  const share = gap === null || bid === null || ask === null || ask + bid <= 0n ? null : ratio(gap * 2n, ask + bid);
  return (
    <section className="hd-asset-book" aria-label={t('Market data')}>
      <h3>{t('Market data')}</h3>
      <dl className="hd-pairs">
        <div>
          <dt>{t('Bid price')}</dt>
          <dd className="app-num">{num.marketPrice(listing.market, quote.bid)}</dd>
        </div>
        <div>
          <dt>{t('Ask price')}</dt>
          <dd className="app-num">{num.marketPrice(listing.market, quote.ask)}</dd>
        </div>
        <div>
          <dt>{t('Spread')}</dt>
          <dd className="app-num">
            {gap === null ? UNKNOWN : num.marketPrice(listing.market, str(gap))}
            {share === null ? null : <small> {num.share(str(share))}</small>}
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function AssetPane({ asset, row, listing, quote, mark, source, hidden, known, cash, ticket, onClose }: AssetPaneProps) {
  const { t } = commandCopy.useCopy();
  const copy = homeCopy.useCopy();
  const { userId } = useSession();
  const favorites = useFavorites(userId);
  const name = assetName(asset, copy);
  const favorite = listing && favorites.isFavorite(listing.symbol);
  const change = row?.changeRatio ?? quote?.changePct24h ?? null;
  const read = useVenueSpan(source === 'venue' && listing ? listing.symbol : null, '1d');
  const day = read.status === 'ready' ? rangeOf(read.data) : { low: null, high: null };
  const low = quote?.low24h ?? day.low,
    high = quote?.high24h ?? day.high;
  const last = listing && quote?.last != null ? quote.last : null;
  const usdLast = mark ?? (listing?.market.quote === 'USD' ? last : null);
  const price = usdLast !== null ? num.moneyExact(usdLast) : listing ? num.marketPrice(listing.market, last) : UNKNOWN;
  return (
    <div className="hd-asset">
      <section className="hd-asset-quote" aria-label={t('Selected asset')}>
        <h2 className="hd-asset-head">
          <a href={listing?.perp ? '/trade/futures/' + encodeURIComponent(listing.symbol) : coinHref(asset)} data-portfolio-symbol="">
            <Coin asset={asset} />
            <span>{name ?? asset}</span>
            {name ? <small>{asset}</small> : null}
          </a>
          {listing && userId && (
            <Key
              variant="quiet"
              aria-label={t(favorite ? 'Remove {asset}' : 'Star {asset}', { asset })}
              aria-pressed={favorite}
              onPress={() => favorites.toggle(listing.symbol)}
            >
              {favorite ? '★' : '☆'}
            </Key>
          )}
          <span className="hd-asset-tools">
            {!isHiddenPath('/trade') && (
              <a href="/trade">
                {t('Markets')} <span aria-hidden="true">↗</span>
              </a>
            )}
            <Key variant="quiet" aria-label={t('Hide panel')} onPress={onClose}>
              ×
            </Key>
          </span>
        </h2>
        <p className="hd-asset-price">
          <strong className="app-num">{price}</strong>
          <span data-trend={trendOf(change)}>{moveText(change) ?? UNKNOWN}</span>
          <small>{t('Day suffix')}</small>
        </p>
        <PriceChart
          asset={asset}
          listing={listing}
          source={source}
          aside={
            <span className="hd-asset-volume">
              {t('Volume 24 h')} <b>{listing ? num.volume(quote?.quoteVolume24h, listing.market.quote) : UNKNOWN}</b>
            </span>
          }
        />
        {listing && (low !== null || high !== null) && <DayRange low={low} high={high} last={last} listing={listing} />}
      </section>
      <Holding asset={asset} row={row} hidden={hidden} known={known} cash={cash} />
      <section className="hd-asset-ticket" aria-label={t('Preview trade')}>
        {ticket}
      </section>
      {listing && quote ? <MarketBook quote={quote} listing={listing} /> : null}
    </div>
  );
}
