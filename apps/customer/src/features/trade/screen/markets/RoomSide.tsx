import { useState, type ReactNode } from 'react';
import { Coin, Icon, Key, Seg, Skel } from '@intafaced/ui/app';
import { num } from '../../../../data/figures';
import { UNKNOWN } from '../../../../data/format';
import { dec, str, times } from '../../../../data/decimal';
import type { MarketAccount } from '../../../../shared/market-account';
import { useWorkspace } from '../../../../shared/trace';
import { coinHref } from '../../../../app/navigation';
import { assetName, marketsCopy } from './copy';
import { direction, isHiddenPath, marketName, type Decimal, type MarketData } from './deps';
import { readsVenueDay, useDayLines, withDayRange } from './day-lines';
import { FavoriteStar, PriceNote } from './MarketsList';
import { drawsSpark, MarketSpark } from '../../../../shared/MarketSpark';
import { Pct } from './parts';
import { rangeOf, useVenueSpan } from '../../../../data/venue-day';
import { PriceLine } from './RoomChart';
import { READ, SPANS, type Span } from './room-candles';
import { permille, premiumOf, yearlyFunding, type AssetFacts } from './room-model';
import { placed } from './RoomTable';
import {
  baseName,
  coinTarget,
  displayName,
  entryTarget,
  fundingPlaces,
  interestText,
  isPerp,
  leverageText,
  spreadText,
  volumeText,
  type Entry,
  type FavoriteControl,
} from './select';

const trendOf = (value: Decimal | null | undefined): 'gain' | 'loss' | undefined => {
  const d = direction(value);
  return d === 'up' ? 'gain' : d === 'down' ? 'loss' : undefined;
};

export function RoomSide({
  entry,
  entries,
  account,
  facts,
  complete,
  favorite,
  signedIn,
  signIn,
  onClose,
  below,
}: {
  entry: Entry | null;
  entries: readonly Entry[];
  account: MarketAccount;
  facts: ReadonlyMap<string, AssetFacts>;
  complete: boolean;
  favorite: (market: MarketData) => FavoriteControl;
  signedIn: boolean;
  signIn: string;
  onClose: () => void;
  below?: ReactNode;
}) {
  const { t } = marketsCopy.useCopy();
  const venueSymbol = entry && readsVenueDay(entry) ? entry.market.symbol : null;
  const day = useVenueSpan(venueSymbol, READ['24h']);
  if (!entry)
    return (
      <section className="mk-side-empty" aria-label={t('Selected market')}>
        <p>{t('Choose a market')}</p>
      </section>
    );
  const ranged = day.status === 'ready' ? withDayRange(entry, { [entry.market.symbol]: rangeOf(day.data) }) : entry;
  return (
    <>
      <Quote key={entry.market.symbol} entry={ranged} favorite={favorite} onClose={onClose} />
      <Ticket entry={entry} entries={entries} signedIn={signedIn} account={account} fact={facts.get(entry.market.base) ?? null} />
      <Yours entry={entry} account={account} fact={facts.get(entry.market.base) ?? null} complete={complete} signIn={signIn} />
      <Facts entry={ranged} entries={entries} signedIn={signedIn} reading={day.status === 'loading'} />
      {below}
    </>
  );
}

function Quote({ entry, favorite, onClose }: { entry: Entry; favorite: (market: MarketData) => FavoriteControl; onClose: () => void }) {
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const { market, ticker } = entry;
  const venue = readsVenueDay(entry);
  const [span, setSpan] = useState<Span>('24h');
  const candles = useVenueSpan(venue ? market.symbol : null, READ[span]);
  const own = useDayLines(venue ? [] : [entry]);
  const full = assetName(marketName(market.base), copy);
  const kind = isPerp(entry) ? (leverageText(entry.perp) ?? t('Perp')) : t('Spot');
  const drawn = candles.status === 'ready' ? candles : null;
  const day = { low: ticker?.low24h ?? null, high: ticker?.high24h ?? null };
  const range = span === '24h' && day.low !== null && day.high !== null ? day : drawn ? rangeOf(drawn.data) : day;
  const at = permille(ticker?.last, range.low, range.high);
  const edge = (value: Decimal | null) =>
    value === null && candles.status !== 'loading' ? t('Not known') : num.marketPrice(market, value);
  const label = `${displayName(entry)} ${t(span === '24h' ? 'Last 24h' : span === '7d' ? 'Last 7 days' : 'Last 30 days')}`;
  return (
    <section className="mk-quote" aria-labelledby="mk-quote">
      <header className="mk-quotehead">
        <Coin asset={market.base} large />
        <h2 id="mk-quote" className="app-head">
          {full ?? baseName(entry)}
          <small>{displayName(entry)}</small>
        </h2>
        <span className="app-tag">{kind}</span>
        <FavoriteStar asset={displayName(entry)} favorite={favorite(market)} />
        <span className="mk-spacer" />
        <Key variant="quiet" aria-label={t('Hide details')} onPress={onClose}>
          <Icon name="close" small />
        </Key>
      </header>
      <div className="mk-ticker">
        <strong className="app-num" dir="ltr">
          {num.marketPrice(market, ticker?.last)}
        </strong>
        <PriceNote entry={entry} />
        <Pct value={ticker?.changePct24h} />
        <span className="app-t2">{t('24h')}</span>
        <span className="mk-spacer" />
        {venue ? (
          <Seg
            pressed
            label={t('Chart period')}
            chosen={span}
            onChoose={setSpan}
            options={SPANS.map((s) => ({ id: s, label: t(s === '24h' ? '24H' : s === '7d' ? '7D' : '30D') }))}
          />
        ) : null}
      </div>
      <div className="mk-chartbox">
        {drawn ? (
          <PriceLine candles={drawn.data} asOf={drawn.asOf} market={market} span={span} label={label} />
        ) : venue && candles.status === 'loading' ? (
          <Skel rows={3} label={t('Loading chart')} />
        ) : !venue && drawsSpark(own.lines[market.symbol]) ? (
          <span className="mk-ownline" role="img" aria-label={label}>
            <MarketSpark points={own.lines[market.symbol]!} trend={trendOf(ticker?.changePct24h) ?? 'flat'} />
          </span>
        ) : (
          <p className="mk-quiet">{t('No price history for {pair} here.', { pair: displayName(entry) })}</p>
        )}
      </div>
      <div className="mk-rangeline">
        <span>
          {t('Low')} <b className="app-num">{edge(range.low)}</b>
        </span>
        <s style={placed(at ?? '0')} data-known={at !== null || undefined}>
          <i />
        </s>
        <span>
          {t('High')} <b className="app-num">{edge(range.high)}</b>
        </span>
      </div>
    </section>
  );
}

function Facts({ entry, entries, signedIn, reading }: { entry: Entry; entries: readonly Entry[]; signedIn: boolean; reading: boolean }) {
  const { t } = marketsCopy.useCopy();
  const { market, ticker, perp } = entry;
  const target = (isPerp(entry) ? entryTarget : coinTarget)(entry, 'simple', isHiddenPath, signedIn);
  const siblings = entries.filter((e) => e.market.base === market.base && e.market.orderable);
  const oneQuote = siblings.every((e) => e.market.quote === market.quote) ? market.quote : null;
  const spot = siblings.find((e) => !isPerp(e) && e.market.quote === 'USDC') ?? siblings.find((e) => !isPerp(e));
  const perpEntry = siblings.find(isPerp);
  const premium = premiumOf(perpEntry, spot);
  const edge = (value: Decimal | null | undefined) => (value == null && !reading ? t('Not known') : num.marketPrice(market, value));
  const pairs: { key: string; label: string; value: ReactNode; trend?: 'gain' | 'loss' | undefined }[] = [
    { key: 'bid', label: t('Bid'), value: num.marketPrice(market, ticker?.bid) },
    { key: 'ask', label: t('Ask'), value: num.marketPrice(market, ticker?.ask) },
    { key: 'spread', label: t('Spread'), value: spreadText(ticker) },
    { key: 'volume', label: t('Volume 24h'), value: volumeText(market, ticker) },
    { key: 'high', label: t('24h high'), value: edge(ticker?.high24h) },
    { key: 'low', label: t('24h low'), value: edge(ticker?.low24h) },
    ...(perp
      ? [
          {
            key: 'funding',
            label: t('Funding 1h'),
            value: <Pct value={perp.funding1h} places={fundingPlaces(perp.funding1h)} />,
          },
          { key: 'year', label: t('Funding a year'), value: num.percent(yearlyFunding(perp.funding1h)), trend: trendOf(perp.funding1h) },
          { key: 'interest', label: t('Open interest'), value: interestText(market, perp) },
          { key: 'leverage', label: t('Max leverage'), value: leverageText(perp) ?? t('Not known') },
        ]
      : []),
  ];
  return (
    <section className="mk-facts" aria-labelledby="mk-facts">
      <header className="mk-head">
        <h3 id="mk-facts" className="app-head">
          {t('Market')}
        </h3>
        {target ? (
          <a className="mk-sub" href={target}>
            {t(isPerp(entry) ? 'Open on the desk' : 'Open {asset}', { asset: baseName(entry) })} <span aria-hidden="true">↗</span>
          </a>
        ) : (
          <span className="mk-sub">{displayName(entry)}</span>
        )}
      </header>
      <dl className="mk-pairs">
        {pairs.map((pair) => (
          <div key={pair.key}>
            <dt>{pair.label}</dt>
            <dd className="app-num" data-trend={pair.trend}>
              {pair.value}
            </dd>
          </div>
        ))}
      </dl>
      {siblings.length > 1 ? (
        <table className="mk-siblings" aria-label={t('Every market of {asset}', { asset: baseName(entry) })}>
          <thead>
            <tr>
              <th scope="col">{t('Market')}</th>
              <th scope="col">{t('Price')}</th>
              <th scope="col">{t('24h')}</th>
              <th scope="col">{oneQuote === null ? t('Volume 24h') : t('Volume 24h ({quote})', { quote: oneQuote })}</th>
            </tr>
          </thead>
          <tbody>
            {siblings.map((e) => (
              <tr key={e.market.symbol} aria-current={e.market.symbol === market.symbol ? 'true' : undefined}>
                <th scope="row">{displayName(e)}</th>
                <td className="app-num">{num.marketPrice(e.market, e.ticker?.last)}</td>
                <td>
                  <Pct value={e.ticker?.changePct24h} />
                </td>
                <td className="app-num">{volumeText(oneQuote === null ? e.market : { ...e.market, quote: '' }, e.ticker).trim()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {premium !== null ? (
        <p className="mk-premium">
          <span>{t('Perp over spot')}</span>
          <b className="app-num" data-trend={trendOf(premium)}>
            {num.percent(premium)}
          </b>
        </p>
      ) : null}
    </section>
  );
}

function Yours({
  entry,
  account,
  fact,
  complete,
  signIn,
}: {
  entry: Entry;
  account: MarketAccount;
  fact: AssetFacts | null;
  complete: boolean;
  signIn: string;
}) {
  const { t } = marketsCopy.useCopy();
  const name = baseName(entry);
  if (account.state === 'guest')
    return (
      <section className="mk-yours" aria-labelledby="mk-yours">
        <header className="mk-head">
          <h3 id="mk-yours" className="app-head">
            {t('Your {asset}', { asset: name })}
          </h3>
        </header>
        <p className="mk-quiet">
          <a href={signIn}>{t('Sign in to see what you hold here')}</a>
        </p>
      </section>
    );
  if (account.hidden)
    return (
      <section className="mk-yours" aria-labelledby="mk-yours">
        <header className="mk-head">
          <h3 id="mk-yours" className="app-head">
            {t('Your {asset}', { asset: name })}
          </h3>
        </header>
        <p className="mk-quiet">{t('Balances are hidden.')}</p>
      </section>
    );
  const holding = fact?.holding ?? null;
  const positions = fact?.positions ?? [];
  const none = !fact && complete;
  return (
    <section className="mk-yours" aria-labelledby="mk-yours">
      <header className="mk-head">
        <h3 id="mk-yours" className="app-head">
          {none ? t('No {asset} exposure', { asset: name }) : t('Your {asset}', { asset: name })}
        </h3>
        {fact?.distance != null ? (
          <span className="mk-sub">
            {t('Nearest liquidation')} <b className="app-num">{num.share(fact.distance)}</b>
          </span>
        ) : null}
      </header>
      {none ? (
        <p className="mk-quiet">{t('You hold none and have no position here.')}</p>
      ) : !fact ? (
        <p className="mk-quiet">
          {account.state === 'reading' ? t('Reading your account') : t('Your holdings could not be read in full.')}
        </p>
      ) : (
        <table className="mk-break">
          <thead>
            <tr>
              <th scope="col">{t('Source')}</th>
              <th scope="col">{t('Units')}</th>
              <th scope="col">{t('Exposure')}</th>
              <th scope="col">{t('24h impact')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">{t('Spot')}</th>
              <td className="app-num">{holding ? num.coin(holding.amount) : UNKNOWN}</td>
              <td className="app-num">{num.money(fact.spot)}</td>
              <td className="app-num" data-trend={trendOf(fact.spotImpact)}>
                {num.moneyChange(fact.spotImpact)}
              </td>
            </tr>
            {positions.map((p, i) => {
              const day = fact.dayImpacts[i] ?? null;
              const size = dec(p.size),
                mark = dec(p.markPrice);
              const signed = size === null ? null : p.side === 'short' ? -size : size;
              return (
                <tr key={p.symbol + p.side}>
                  <th scope="row" data-trend={p.side === 'long' ? 'gain' : 'loss'}>
                    {t(p.side === 'long' ? 'Long' : 'Short')} {num.times(p.leverageBps)}
                  </th>
                  <td className="app-num">{signed === null ? t('Not known') : num.coin(str(signed))}</td>
                  <td className="app-num">
                    {signed === null || mark === null ? t('Not known') : num.moneyChange(str(times(signed, mark)))}
                  </td>
                  <td className="app-num" data-trend={trendOf(day)}>
                    {num.moneyChange(day)}
                  </td>
                </tr>
              );
            })}
            <tr data-kind="total">
              <th scope="row">{t('Combined')}</th>
              <td />
              <td className="app-num">{num.money(fact.net)}</td>
              <td className="app-num" data-trend={trendOf(fact.impact)}>
                {num.moneyChange(fact.impact)}
              </td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}

function Ticket({
  entry,
  entries,
  signedIn,
  account,
  fact,
}: {
  entry: Entry;
  entries: readonly Entry[];
  signedIn: boolean;
  account: MarketAccount;
  fact: AssetFacts | null;
}) {
  const { t } = marketsCopy.useCopy();
  const { work, remember } = useWorkspace(account.scope);
  const base = entry.market.base;
  const spot = entries.some((e) => !isPerp(e) && e.market.base === base && e.market.orderable);
  const desk = spot || !isPerp(entry) ? null : entryTarget(entry, 'simple', isHiddenPath, signedIn);
  const usdc = account.holdings.find((h) => h.asset === 'USDC')?.priceUsd ?? null;
  const last = dec(entry.ticker?.last);
  const rate = dec(entry.market.quote === 'USD' ? '1' : entry.market.quote === 'USDC' ? usdc : null);
  const mark = fact?.holding?.priceUsd ?? (last !== null && rate !== null && rate > 0n ? str(times(last, rate)) : null);
  const fallback =
    !isHiddenPath('/trade/buy') && account.state !== 'guest' ? (
      <div className="mk-actions">
        <Key variant="grey" href={'/trade/buy?asset=' + encodeURIComponent(base)}>
          {t('Buy or sell {asset}', { asset: base })}
        </Key>
      </div>
    ) : null;
  if (desk && entry.market.orderable)
    return (
      <section className="mk-ticket portfolio-ticket" aria-label={t('Trade {asset}', { asset: base })}>
        {account.connect}
        <div className="mk-actions">
          <Key variant="grey" href={desk}>
            {t('Trade {asset}', { asset: base })}
          </Key>
        </div>
      </section>
    );
  return (
    <section className="mk-ticket portfolio-ticket" aria-label={t('Preview trade')}>
      {account.connect}
      {account.state === 'guest' ? (
        <div className="mk-actions">
          <Key variant="grey" href={'/login?redirect=' + encodeURIComponent(coinHref(base))}>
            {t('Sign in to preview a trade')}
          </Key>
        </div>
      ) : account.ticket ? (
        account.ticket(
          base,
          {
            work,
            remember,
            net: fact ? fact.net : account.complete && account.positions !== null ? '0' : null,
            mark,
            spot: fact ? fact.spot : account.complete ? '0' : null,
            total: account.complete ? account.totalUsd : null,
            cashMark: usdc,
          },
          fallback,
        )
      ) : (
        fallback
      )}
      {isPerp(entry) && account.state !== 'guest' ? (
        <p className="mk-quiet">{t('This previews spot. Futures orders are placed on the desk.')}</p>
      ) : null}
    </section>
  );
}
