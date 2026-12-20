import { useMemo, useRef, useState, Suspense, type ReactNode } from 'react';
import { Coin, Key, Skel } from '@intafaced/ui/app';
import { usePreferences } from '../../../shared/preferences';
import { useMediaQuery } from '../../../shared/outside';
import { useFavorites } from '../../../data';
import { useSession } from '../../session';
import { compareDecimal } from '../../../data/decimal';
import { drawsSpark, MarketSpark } from '../../../shared/MarketSpark';
import { PortfolioTicket } from '../../trade';
import { assetName, homeCopy } from './copy';
import { commandCopy } from './command-copy';
import { useHomeOwner, useHomeStanding, useLaunchVenue } from './HomeStanding';
import { moveText, trendOf, Shown, UNKNOWN } from './app-parts';
import {
  coinHref,
  marketName,
  dec,
  isHiddenPath,
  num,
  useSparklines,
  useVenueSparklines,
  type Decimal,
  type Loadable,
  type MarketRow,
  type HomePortfolio,
  type TickerRow,
} from './deps';
import { listings } from './select';
import { OpenPositions } from './HomeRail';

type PortfolioView = 'holdings' | 'positions' | 'activity';
type Props = {
  figure: ReactNode;
  hidden: boolean;
  portfolio: Loadable<HomePortfolio>;
  launch: ReturnType<typeof useLaunchVenue>;
  source: string;
  markets: Loadable<MarketRow[]>;
  tickers: Loadable<Record<string, TickerRow>>;
  ranges: ReactNode;
  chart: ReactNode;
  actions: ReactNode;
  balances: ReactNode;
  panels: ReactNode;
  connect: ReactNode;
};
type Holding = {
  asset: string;
  amount: Decimal;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  share: Decimal | null;
  priceUsd?: Decimal | null;
  changeRatio?: Decimal | null;
};
type WatchProps = Pick<Props, 'markets' | 'tickers'> & { selected?: string | null; onSelect?: (market: string) => void };

export function MarketContext({ restore, onVisit, ...watch }: WatchProps & { restore: string | null; onVisit: (id: string) => void }) {
  const { hideBalances } = usePreferences();
  return (
    <>
      <Watchlist {...watch} />
      <aside className="app-marketpositions">
        <OpenPositions hidden={hideBalances} restore={restore ?? undefined} onVisit={onVisit} />
      </aside>
    </>
  );
}

function Watchlist({ markets, tickers, selected, onSelect }: WatchProps) {
  const { userId } = useSession();
  const { isFavorite, toggle } = useFavorites(userId);
  const { t } = commandCopy.useCopy();
  const list = markets.status === 'ready' ? markets.data.filter((item) => item.orderable) : [];
  const saved = list.filter((item) => isFavorite(item.symbol));
  return (
    <section className="portfolio-watch" aria-label={t('Watchlist')}>
      <h2 className="app-head">
        {t('Watchlist')} <span>{saved.length}</span>
      </h2>
      {!saved.length && <p>{t('Star a market')}</p>}
      {list.length ? (
        <table>
          <thead>
            <tr>
              <th>{t('Market')}</th>
              <th>{t('Pair price')}</th>
              <th>{t('Pair 24 h')}</th>
              <th>{t('Volume 24 h')}</th>
            </tr>
          </thead>
          <tbody>
            {[...saved, ...list.filter((item) => !isFavorite(item.symbol))].map((m) => {
              const price = tickers.status === 'ready' ? tickers.data[m.symbol] : null;
              const pinned = isFavorite(m.symbol);
              return (
                <tr key={m.symbol} data-saved={pinned || undefined}>
                  <th scope="row">
                    <Key
                      variant="quiet"
                      aria-label={t(pinned ? 'Remove {asset}' : 'Star {asset}', { asset: marketName(m.symbol) })}
                      aria-pressed={pinned}
                      onPress={() => toggle(m.symbol)}
                    >
                      {pinned ? '★' : '☆'}
                    </Key>
                    {onSelect ? (
                      <Key variant="quiet" aria-pressed={selected === m.symbol} onPress={() => onSelect(m.symbol)}>
                        {marketName(m.symbol.replace('-', '/'))}
                      </Key>
                    ) : (
                      <a href={coinHref(m.base)}>{marketName(m.symbol.replace('-', '/'))}</a>
                    )}
                  </th>
                  <td>{num.price(price?.last)}</td>
                  <td data-trend={trendOf(price?.changePct24h)}>{moveText(price?.changePct24h) ?? UNKNOWN}</td>
                  <td>{price?.quoteVolume24h != null ? num.volume(price.quoteVolume24h, m.quote) : UNKNOWN}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <a href="/trade">{t('All markets')}</a>
      )}
    </section>
  );
}

const none: readonly string[] = [];
const absolute = (x: string | null) => {
  const v = dec(x) ?? 0n;
  return v < 0n ? -v : v;
};
const masked = (hidden: boolean, text: ReactNode, slot?: 'amount') => (hidden ? <Shown value={null} hidden slot={slot} /> : text);
function Impact({ value, maximum }: { value: Decimal | null; maximum: bigint }) {
  if (value === null || maximum === 0n) return null;
  const scaled = ((dec(value) ?? 0n) * 5000n) / maximum;
  return (
    <svg aria-hidden="true" viewBox="0 0 10000 10" preserveAspectRatio="none">
      <path d="M5000 0V10" strokeWidth="100" stroke="currentColor" opacity=".35" />
      <rect
        x={String(5000n + (scaled < 0n ? scaled : 0n))}
        y="3"
        width={String(scaled < 0n ? -scaled : scaled)}
        height="4"
        rx="100"
        ry="1"
        fill="currentColor"
      />
    </svg>
  );
}

function Contributors({
  rows,
  total,
  hidden,
  onSelect,
}: {
  rows: Holding[];
  total: Decimal | null;
  hidden: boolean;
  onSelect: (asset: string) => void;
}) {
  const { t } = commandCopy.useCopy();
  const ranked = rows
    .filter((r) => r.usdChange24h !== null)
    .sort((a, b) => {
      const x = absolute(a.usdChange24h),
        y = absolute(b.usdChange24h);
      return x === y ? a.asset.localeCompare(b.asset) : x > y ? -1 : 1;
    })
    .slice(0, 6);
  const max = absolute(ranked[0]?.usdChange24h ?? null);
  return (
    <section className="portfolio-impact" aria-label={t('Top contributors')}>
      <h2 className="app-head">
        {t('Price moves')}{' '}
        <span data-trend={hidden ? undefined : trendOf(total)}>
          <Shown value={num.moneyChange(total)} hidden={hidden} />
        </span>
      </h2>
      <div data-contributor="">
        <span>{t('Top contributors')}</span>
        <span>{t('USD 24 h')}</span>
        <span>{t('Impact')}</span>
      </div>
      {ranked.map((r) => (
        <Key variant="quiet" type="button" data-contributor="" key={r.asset} onClick={() => onSelect(r.asset)}>
          <span data-portfolio-symbol="">
            <Coin asset={r.asset} />
            {r.asset}
          </span>
          <span data-trend={trendOf(r.usdChange24h)}>{hidden ? null : <Impact value={r.usdChange24h} maximum={max} />}</span>
          <span>{moveText(r.changeRatio) ?? UNKNOWN}</span>
          <span data-trend={hidden ? undefined : trendOf(r.usdChange24h)}>{masked(hidden, num.moneyChange(r.usdChange24h))}</span>
        </Key>
      ))}
      {!ranked.length && <p>{t('No price changes available')}</p>}
    </section>
  );
}

function markPortfolioWhileMounted(node: HTMLDivElement | null) {
  const frame = node?.closest('.app-canvas');
  if (!frame) return;
  frame.setAttribute('data-portfolio', '');
  return () => frame.removeAttribute('data-portfolio');
}

type HoldingView = {
  view: PortfolioView;
  position?: string;
  scope: string;
  choice: string | null;
  sort: 'usdValue' | 'usdChange24h' | 'share';
  ascending: boolean;
};

function holdingFromHistory(scope: string): HoldingView {
  const saved: Partial<HoldingView> | undefined = typeof history === 'undefined' ? undefined : history.state?.portfolioView;
  if (
    saved?.scope === scope &&
    (saved.choice === null || typeof saved.choice === 'string') &&
    (saved.sort === 'usdValue' || saved.sort === 'usdChange24h' || saved.sort === 'share') &&
    typeof saved.ascending === 'boolean'
  ) {
    const view = saved.view === 'positions' || saved.view === 'activity' ? saved.view : 'holdings';
    return {
      scope,
      view,
      choice: saved.choice,
      sort: saved.sort,
      ascending: saved.ascending,
      ...(view === 'positions' && typeof saved.position === 'string' ? { position: saved.position } : {}),
    };
  }
  return { scope, view: 'holdings', choice: null, sort: 'usdValue', ascending: false };
}

export function PortfolioWorkspace(props: Props) {
  const { userId, session } = useSession();
  const owner = useHomeOwner();
  const scope = JSON.stringify([userId, session?.subAccountId, owner, props.launch?.chainId]);
  return <PortfolioContents key={scope} scope={scope} {...props} />;
}

function PortfolioContents({
  scope,
  figure,
  hidden,
  portfolio,
  launch,
  source,
  markets,
  tickers,
  ranges,
  chart,
  actions,
  balances,
  panels,
  connect,
}: Props & { scope: string }) {
  const { t } = commandCopy.useCopy();
  const copy = homeCopy.useCopy();
  const standing = useHomeStanding();
  const wide = useMediaQuery('(min-width: 2200px)');
  const owner = useHomeOwner();
  const valuation = standing?.valuation;
  const bank = !launch && portfolio.status === 'ready' ? portfolio.data : null;
  const [selection, setSelection] = useState(() => holdingFromHistory(scope));
  const { choice, sort, ascending, view } = selection;
  const returning = useRef(view === 'holdings' ? choice : null);
  const save = (next: HoldingView) => {
    returning.current = null;
    setSelection(next);
    try {
      history.replaceState({ ...history.state, portfolioView: next }, '');
    } catch {
      return;
    }
  };
  const setView = (view: PortfolioView) => save({ scope, view, choice, sort, ascending });
  const choose = (asset: string, field = sort, up = ascending) =>
    save({ scope, view: 'holdings', choice: asset, sort: field, ascending: up });
  const restoreFocus = (row: HTMLTableRowElement | null) => {
    if (!row || !returning.current || returning.current !== choice || row.closest('[hidden], [inert]')) return;
    returning.current = null;
    if (document.activeElement === document.body || document.activeElement === document.getElementById('main')) {
      row.querySelector('button')?.focus({ preventScroll: true });
    }
  };
  const rows = useMemo(() => {
    const data: Holding[] = launch ? [...(valuation?.rows ?? [])] : (bank?.holdings.map((h) => ({ ...h, amount: h.total })) ?? []);
    return data.sort((a, b) => {
      const x = a[sort],
        y = b[sort];
      if (x === null || y === null) return x === y ? a.asset.localeCompare(b.asset) : x === null ? 1 : -1;
      return (compareDecimal(x, y) ?? 0) * (ascending ? 1 : -1) || a.asset.localeCompare(b.asset);
    });
  }, [launch, valuation, bank, sort, ascending]);
  const spot = useMemo(() => listings(markets.status === 'ready' ? markets.data : []), [markets]);
  const byAsset = new Map(spot.map((item) => [item.base, item]));
  const selected = choice ? rows.find((r) => r.asset === choice) : (rows.find((r) => byAsset.has(r.asset)) ?? rows[0]);
  const names = [...new Set([...(selected ? [selected] : []), ...rows].flatMap((r) => byAsset.get(r.asset)?.symbol ?? []))].slice(0, 12);
  const own = useSparklines(source === 'own' ? names : none);
  const venue = useVenueSparklines(source === 'venue' ? names : none);
  const spark = (asset: string) => {
    const symbol = byAsset.get(asset)?.symbol;
    if (!symbol) return null;
    const day = venue.status === 'ready' ? venue.data[symbol] : undefined;
    const line = source === 'venue' ? day?.closes : own.status === 'ready' ? own.data[symbol] : undefined;
    return drawsSpark(line) ? <MarketSpark opening={day?.opening} times={day?.times} points={line} trend="flat" /> : null;
  };
  const price = (r: Holding) => {
    const item = byAsset.get(r.asset);
    return r.priceUsd ?? (item?.market.quote === 'USD' && tickers.status === 'ready' ? tickers.data[item.symbol]?.last : null);
  };
  const exclusions = standing?.unpriced ?? bank?.unpriced ?? [];
  const partial = standing && (standing.unread.length > 0 || standing.parts.some((x) => x.missing.length > 0));
  const sortColumn = (field: typeof sort, title: string) => (
    <th scope="col" aria-sort={sort === field ? (ascending ? 'ascending' : 'descending') : undefined}>
      <Key
        variant="quiet"
        type="button"
        onClick={() => {
          if (selected) choose(selected.asset, field, sort === field && !ascending);
        }}
      >
        {title}
        {sort === field ? (ascending ? ' ↑' : ' ↓') : ''}
      </Key>
    </th>
  );
  const chosen = selected?.asset;
  const market = view === 'holdings' && chosen ? byAsset.get(chosen)?.symbol : undefined;
  const fallback =
    chosen && !isHiddenPath('/trade/buy') && byAsset.has(chosen) ? (
      <div className="portfolio-actions">
        <a href={'/trade/buy?asset=' + encodeURIComponent(chosen)}>{t('Buy {asset}', { asset: chosen })}</a>
        <a href={'/trade/buy?side=sell&asset=' + encodeURIComponent(chosen)}>{t('Sell {asset}', { asset: chosen })}</a>
      </div>
    ) : (
      <a href="/trade">{t('All markets')}</a>
    );
  return (
    <>
      <div className="portfolio-workspace" ref={markPortfolioWhileMounted}>
        {wide && <Watchlist markets={markets} tickers={tickers} />}
        <div className="portfolio-main">
          <section className="portfolio-scene" data-testid="home-hero">
            <div className="portfolio-overview">
              {figure}
              {balances}
            </div>
            <div className="portfolio-plot">{chart}</div>
            <div className="portfolio-tools">
              {ranges}
              {!hidden && exclusions.length > 0 && <span>{t('Not counted • {assets}', { assets: exclusions.join(', ') })}</span>}
              {!hidden && partial && <span>{t('Some balances are unavailable and excluded.')}</span>}
            </div>
          </section>
          <nav className="portfolio-tabs" aria-label={t('Portfolio')}>
            <Key variant="quiet" type="button" aria-pressed={view === 'holdings'} onClick={() => setView('holdings')}>
              {t('Holdings')} {rows.length > 0 ? rows.length : null}
            </Key>
            <Key
              variant="quiet"
              type="button"
              data-testid="portfolio-positions"
              aria-pressed={view === 'positions'}
              onClick={() => setView('positions')}
            >
              {t('Positions')}
            </Key>
            {!isHiddenPath('/money/activity') && <a href="/money/activity?tab=orders">{t('Orders')}</a>}
            <Key variant="quiet" type="button" aria-pressed={view === 'activity'} onClick={() => setView('activity')}>
              {t('More')}
            </Key>
          </nav>
          <section className="portfolio-table" aria-label={t('Holdings by value')} hidden={view !== 'holdings'}>
            {standing?.reading || (!launch && portfolio.status === 'loading') ? (
              <Skel label={t('Holdings')} rows={4} />
            ) : !rows.length ? (
              <p>{t('No priced holdings')}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('Coin')}</th>
                    <th scope="col">{t('Price')} USD</th>
                    <th scope="col">{t('USD 24 h')}</th>
                    <th scope="col">{t('Price history')}</th>
                    <th scope="col">{t('Amount')}</th>
                    {sortColumn('usdValue', t('Worth'))}
                    {sortColumn('share', t('Allocation'))}
                    {sortColumn('usdChange24h', t('Price moves'))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.asset}
                      ref={r.asset === choice ? restoreFocus : undefined}
                      data-current={r.asset === chosen || undefined}
                      onClick={() => choose(r.asset)}
                    >
                      <th scope="row">
                        <Key
                          variant="quiet"
                          type="button"
                          data-portfolio-symbol=""
                          aria-pressed={r.asset === chosen}
                          onKeyDown={(e) => {
                            if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
                            e.preventDefault();
                            const row = e.currentTarget.closest('tr');
                            const next = e.key === 'ArrowUp' ? row?.previousElementSibling : row?.nextElementSibling;
                            const key = next?.querySelector('button');
                            key?.focus();
                            key?.click();
                          }}
                        >
                          <Coin asset={r.asset} />
                          {r.asset}
                          <span>{assetName(r.asset, copy)}</span>
                        </Key>
                      </th>
                      <td>{num.price(price(r))}</td>
                      <td data-trend={trendOf(r.changeRatio)}>{moveText(r.changeRatio) ?? UNKNOWN}</td>
                      <td>
                        <div className="portfolio-spark">{spark(r.asset) ?? UNKNOWN}</div>
                      </td>
                      <td>{masked(hidden, num.coin(r.amount), 'amount')}</td>
                      <td>{masked(hidden, num.money(r.usdValue))}</td>
                      <td>{masked(hidden, r.share === null ? UNKNOWN : num.share(r.share))}</td>
                      <td data-trend={hidden ? undefined : trendOf(r.usdChange24h)}>{masked(hidden, num.moneyChange(r.usdChange24h))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <div className="portfolio-panels" data-inactive={view !== 'positions' || undefined}>
            <OpenPositions
              hidden={hidden}
              restore={selection.position}
              onVisit={(position) => save({ ...selection, view: 'positions', position })}
            />
          </div>
        </div>
        <aside className="portfolio-companion">
          <Contributors
            rows={rows}
            hidden={hidden}
            total={launch ? (valuation?.change24hUsd ?? null) : (bank?.change24hUsd ?? null)}
            onSelect={choose}
          />
          <section className="portfolio-selected" aria-label={t('Selected asset')}>
            <div className="portfolio-snapshot">
              {selected ? (
                <>
                  <h2 className="app-head">
                    <a data-portfolio-symbol="" href={coinHref(selected.asset)}>
                      <Coin asset={selected.asset} />
                      {selected.asset}
                      <span>{assetName(selected.asset, copy)}</span> ↗
                    </a>
                  </h2>
                  <div className="portfolio-price">
                    <div>
                      <strong>{num.price(price(selected))} USD</strong>
                      <span data-trend={trendOf(selected.changeRatio)}>{moveText(selected.changeRatio) ?? UNKNOWN}</span>
                    </div>
                    {spark(selected.asset)}
                  </div>
                  <div className="portfolio-owned">
                    <span>
                      {t('Amount')}
                      <bdi>
                        {masked(hidden, num.coin(selected.amount), 'amount')} {selected.asset}
                      </bdi>
                    </span>
                    <span>
                      {t('Worth')}
                      <bdi>{masked(hidden, num.money(selected.usdValue))}</bdi>
                    </span>
                    <span>
                      {t('Price moves')}
                      <bdi data-trend={hidden ? undefined : trendOf(selected.usdChange24h)}>
                        {masked(hidden, num.moneyChange(selected.usdChange24h))}
                      </bdi>
                    </span>
                  </div>
                </>
              ) : (
                <p>{t('Choose a market')}</p>
              )}
            </div>
            <div
              className="portfolio-ticket"
              onFocusCapture={() => {
                if (view === 'holdings' && chosen && chosen !== choice) choose(chosen);
              }}
            >
              {connect}
              {launch && owner && chosen && !hidden && !isHiddenPath('/trade/buy') ? (
                <Suspense fallback={<Skel rows={3} label={t('Trade')} />}>
                  <PortfolioTicket key={owner + ':' + chosen} asset={chosen} owner={owner} status={launch} fallback={fallback} />
                </Suspense>
              ) : (
                fallback
              )}
            </div>
          </section>
        </aside>
        <div className="portfolio-optional" data-open={view === 'activity' || undefined}>
          {panels}
        </div>
      </div>
      <div className="portfolio-footer">
        {actions}
        <a
          href={market ? '/trade?market=' + encodeURIComponent(market) : '/trade'}
          onClick={() => {
            if (view === 'holdings' && chosen && chosen !== choice) choose(chosen);
          }}
        >
          {market ? (
            <>
              {t('Markets')} · {chosen}
            </>
          ) : (
            t('All markets')
          )}
        </a>
      </div>
    </>
  );
}
