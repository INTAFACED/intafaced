import { compareDecimal, str, times } from '../../../data/decimal';
import { TraceMarket, exposure, useWorkspace } from '../../../shared/trace';
import { ActiveOrders, PositionsRead, useOpenPositionsRead } from './HomeRail';
import { useMemo, useRef, useState, Suspense, type ReactNode } from 'react';
import { Coin, Key, Skel } from '@intafaced/ui/app';
import { useMediaQuery } from '../../../shared/outside';
import { useFavorites } from '../../../data';
import { useSession } from '../../session';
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

export type PortfolioView = 'exposure' | 'holdings' | 'positions' | 'activity';
type Props = {
  view: PortfolioView;
  setView: (view: PortfolioView) => void;
  figure: ReactNode;
  hidden: boolean;
  portfolio: Loadable<HomePortfolio>;
  launch: ReturnType<typeof useLaunchVenue>;
  source: string;
  markets: Loadable<MarketRow[]>;
  tickers: Loadable<Record<string, TickerRow>>;
  series?: ReactNode;
  period?: ReactNode;
  ranges: ReactNode;
  chart: ReactNode;
  actions: ReactNode;
  balances: ReactNode;
  directory?: ReactNode;
  start?: { refused: boolean; arrival: ReactNode; positions: ReactNode };
  panels: ReactNode;
  connect: ReactNode;
};
type Holding = {
  asset: string;
  amount: Decimal | null;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  share: Decimal | null;
  priceUsd?: Decimal | null;
  changeRatio?: Decimal | null;
};
function Watchlist({ markets, tickers }: { markets: Props['markets']; tickers: Props['tickers'] }) {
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
                    <a href={coinHref(m.base)}>{marketName(m.symbol.replace('-', '/'))}</a>
                  </th>
                  <td>{num.marketPrice(m, price?.last)}</td>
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
        {t('Spot impact')}{' '}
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
  scope: string;
  choice: string | null;
  sort: 'usdValue' | 'usdChange24h' | 'share';
  ascending: boolean;
};

function holdingFromHistory(scope: string): HoldingView {
  const saved: Partial<HoldingView> | undefined = typeof history === 'undefined' ? undefined : history.state?.portfolioView;
  if (
    saved?.scope === scope &&
    typeof saved.choice === 'string' &&
    (saved.sort === 'usdValue' || saved.sort === 'usdChange24h' || saved.sort === 'share') &&
    typeof saved.ascending === 'boolean'
  ) {
    return { scope, choice: saved.choice, sort: saved.sort, ascending: saved.ascending };
  }
  return { scope, choice: null, sort: 'usdValue', ascending: false };
}

export function PortfolioWorkspace(props: Props) {
  const { userId, session } = useSession();
  const owner = useHomeOwner();
  const scope = JSON.stringify([userId, session?.subAccountId, owner, props.launch?.chainId]);
  return <PortfolioContents key={scope} scope={scope} {...props} />;
}

function PortfolioContents({
  scope,
  view,
  setView,
  figure,
  hidden,
  portfolio,
  launch,
  source,
  markets,
  tickers,
  ranges,
  series,
  period,
  chart,
  actions,
  balances,
  directory,
  start,
  panels,
  connect,
}: Props & { scope: string }) {
  const { t } = commandCopy.useCopy();
  const copy = homeCopy.useCopy();
  const standing = useHomeStanding();
  const wide = useMediaQuery('(min-width: 2200px)');
  const open = useOpenPositionsRead(true);
  const { work, remember } = useWorkspace(scope);
  const { userId } = useSession();
  const detailsKey = 'desktop-details:' + (userId ?? 'guest');
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(detailsKey) === 'closed' || (work.closed ?? false);
    } catch {
      return work.closed ?? false;
    }
  });
  const toggle = (next: boolean) => {
    setClosed(next);
    work.closed = next;
    remember();
    try {
      localStorage.setItem(detailsKey, next ? 'closed' : 'open');
    } catch {
      return;
    }
  };
  const favorites = useFavorites(userId);
  const owner = useHomeOwner();
  const valuation = standing?.valuation;
  const bank = !launch && portfolio.status === 'ready' ? portfolio.data : null;
  const [selection, setSelection] = useState(() => {
    const saved = holdingFromHistory(scope);
    return { ...saved, choice: saved.choice ?? work.selected ?? null };
  });
  const { choice, sort, ascending } = selection;
  const returning = useRef(choice);
  const choose = (asset: string, field = sort, up = ascending) => {
    returning.current = null;
    const next = { scope, choice: asset, sort: field, ascending: up };
    setSelection(next);
    work.selected = asset;
    remember();
    if (closed) toggle(false);
    try {
      history.replaceState({ ...history.state, portfolioView: next }, '');
    } catch {
      return;
    }
  };
  const restoreFocus = (row: HTMLTableRowElement | null) => {
    if (!row || !returning.current || returning.current !== choice || row.closest('[hidden], [inert]')) return;
    returning.current = null;
    if (document.activeElement === document.body || document.activeElement === document.getElementById('main')) {
      row.querySelector('button')?.focus({ preventScroll: true });
    }
  };
  const holdings = useMemo(() => {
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
  const positions = open.status !== 'ready' ? null : owner ? open.data.active : launch || open.data.wallets ? null : [];
  const partial = standing && (standing.reading || standing.unread.length > 0 || standing.parts.some((x) => x.missing.length > 0));
  const complete = launch ? !!valuation && !partial : !!bank || portfolio.status === 'empty';
  const holdingMap = new Map(holdings.map((row) => [row.asset, row]));
  const byCoin = new Map<string, NonNullable<typeof positions>>();
  for (const pos of positions ?? []) {
    const coin = pos.symbol.replace(/-PERP$/, '');
    const all = byCoin.get(coin) ?? [];
    all.push(pos);
    byCoin.set(coin, all);
  }
  const risk = (asset: string) => {
    const holding = holdingMap.get(asset);
    return exposure(!complete ? null : holding ? holding.usdValue : '0', positions === null ? null : (byCoin.get(asset) ?? []));
  };
  const extra = (asset: string): Holding => ({
    asset,
    amount: complete ? '0' : null,
    usdValue: complete ? '0' : null,
    usdChange24h: null,
    share: null,
    priceUsd: byCoin.get(asset)?.[0]?.markPrice ?? null,
  });
  const allRows = [...holdings, ...[...byCoin.keys()].filter((asset) => !holdingMap.has(asset)).map(extra)];
  const rows =
    view === 'holdings'
      ? holdings
      : allRows.sort((a, b) => {
          const x = a[sort],
            y = b[sort];
          if (x === null || y === null) return x === y ? a.asset.localeCompare(b.asset) : x === null ? 1 : -1;
          return (compareDecimal(x, y) ?? 0) * (ascending ? 1 : -1) || a.asset.localeCompare(b.asset);
        });
  const selected =
    ((choice && (holdingMap.get(choice) ?? (byAsset.has(choice) || byCoin.has(choice) ? extra(choice) : undefined))) ||
      holdings.find((r) => byAsset.has(r.asset))) ??
    ((directory || start) && spot[0] ? extra(spot[0].base) : rows[0]);
  const selectedRisk = selected ? risk(selected.asset) : null;
  const selectedPositions = selected ? (byCoin.get(selected.asset) ?? []) : [];
  const size =
    positions === null || selectedPositions.some((p) => dec(p.size) === null)
      ? null
      : str(selectedPositions.reduce((sum, p) => sum + (p.side === 'short' ? -1n : 1n) * dec(p.size)!, 0n));
  const combined = dec(selected?.amount);
  const units = combined === null || size === null ? null : str(combined + dec(size)!);
  const pair = selected ? byAsset.get(selected.asset)?.market : undefined;
  const quote = pair && tickers.status === 'ready' ? tickers.data[pair.symbol] : undefined;
  const names = [...new Set([...(selected ? [selected] : []), ...rows].flatMap((r) => byAsset.get(r.asset)?.symbol ?? []))].slice(0, 12);
  const own = useSparklines(source === 'own' ? names : none);
  const venue = useVenueSparklines(source === 'venue' ? names : none);
  const spark = (asset: string) => {
    const symbol = byAsset.get(asset)?.symbol;
    if (!symbol) return null;
    const day = venue.status === 'ready' ? venue.data[symbol] : undefined;
    const line = source === 'venue' ? day?.closes : own.status === 'ready' ? own.data[symbol] : undefined;
    return drawsSpark(line) ? (
      <MarketSpark
        opening={day?.opening}
        times={day?.times}
        points={line}
        trend={trendOf(holdingMap.get(asset)?.changeRatio ?? (tickers.status === 'ready' ? tickers.data[symbol]?.changePct24h : null))}
      />
    ) : null;
  };
  const price = (r: Holding) => {
    const item = byAsset.get(r.asset);
    if (r.priceUsd != null) return r.priceUsd;
    if (!item || tickers.status !== 'ready') return null;
    const last = dec(tickers.data[item.symbol]?.last);
    const rate = dec(item.market.quote === 'USD' ? '1' : holdingMap.get(item.market.quote)?.priceUsd);
    return last !== null && last > 0n && rate !== null && rate > 0n ? str(times(last, rate)) : null;
  };
  const exclusions = standing?.unpriced ?? bank?.unpriced ?? [];

  const select = (asset: string) => {
    choose(asset);
    setView('exposure');
  };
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
  const metrics = (asset: string) => ({ ...risk(asset), impact: holdingMap.get(asset)?.usdChange24h ?? null });
  const mark = selected ? (price(selected) ?? null) : null;
  const favorite = pair && favorites.isFavorite(pair.symbol);
  const reopen = closed && (
    <Key variant="quiet" onPress={() => toggle(false)}>
      {t('Show panel')}
    </Key>
  );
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
    <TraceMarket.Provider value={{ asset: chosen, select, metrics, hidden }}>
      <div
        className="portfolio-workspace"
        ref={markPortfolioWhileMounted}
        data-closed={closed || undefined}
        data-directory={directory ? true : undefined}
      >
        {!directory && wide && <Watchlist markets={markets} tickers={tickers} />}
        {start ? (
          <div className="portfolio-main" data-start="">
            <section className="trace-history" data-testid="home-hero">
              <div className="portfolio-overview">{figure}</div>
              {start.arrival}
              <div className="trace-allocation">
                {reopen}
                {actions}
              </div>
            </section>
            {panels}
            {start.positions}
          </div>
        ) : (
          <div className="portfolio-main">
            <section className="portfolio-scene" data-testid={directory ? undefined : 'home-hero'}>
              {directory ? (
                figure
              ) : (
                <div className="trace-history">
                  <div className="portfolio-tools">
                    {series}
                    {reopen}
                    {ranges}
                  </div>
                  {figure && <div className="portfolio-overview">{figure}</div>}
                  {!hidden && exclusions.length > 0 && <span>{t('Not counted • {assets}', { assets: exclusions.join(', ') })}</span>}
                  {!hidden && partial && <span>{t('Some balances are unavailable and excluded.')}</span>}
                  <div className="portfolio-plot">{chart}</div>
                </div>
              )}
              <div className="trace-statement">
                {period}
                <Contributors
                  rows={holdings}
                  hidden={hidden}
                  total={launch ? (valuation?.change24hUsd ?? null) : (bank?.change24hUsd ?? null)}
                  onSelect={select}
                />
              </div>
            </section>
            {!directory && (
              <div className="trace-allocation">
                {balances}
                {actions}
              </div>
            )}
            {directory ? (
              <div className="trace-directory">
                {reopen}
                {directory}
                {open.status === 'ready' && open.data.positions.length > 0 && (
                  <div className="portfolio-panels">
                    <PositionsRead trace hidden={hidden} open={open} />
                  </div>
                )}
                {actions}
              </div>
            ) : (
              <>
                <nav className="portfolio-tabs" aria-label={t('Portfolio')}>
                  <Key variant="quiet" type="button" aria-pressed={view === 'exposure'} onClick={() => setView('exposure')}>
                    {t('Exposure')} {allRows.length || null}
                  </Key>
                  <Key variant="quiet" type="button" aria-pressed={view === 'holdings'} onClick={() => setView('holdings')}>
                    {t('Holdings')} {holdings.length || null}
                  </Key>
                  <Key
                    variant="quiet"
                    type="button"
                    data-testid="portfolio-positions"
                    aria-pressed={view === 'positions'}
                    onClick={() => setView('positions')}
                  >
                    {t('Positions')} {open.status === 'ready' && !hidden ? open.data.positions.length : null}
                  </Key>
                  {!isHiddenPath('/money/activity') && <a href="/money/activity?tab=orders">{t('Orders')}</a>}
                  <Key variant="quiet" type="button" aria-pressed={view === 'activity'} onClick={() => setView('activity')}>
                    {t('More')}
                  </Key>
                </nav>
                <section
                  className="portfolio-table"
                  aria-label={t('Holdings by value')}
                  hidden={view !== 'holdings' && view !== 'exposure'}
                >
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
                          {view === 'exposure' ? (
                            <>
                              {sortColumn('usdValue', t('Spot value'))}
                              <th scope="col">{t('Leveraged')}</th>
                              <th scope="col">{t('Net exposure')}</th>
                            </>
                          ) : (
                            <>
                              <th scope="col">{t('Amount')}</th>
                              {sortColumn('usdValue', t('Worth'))}
                              {sortColumn('share', t('Allocation'))}
                            </>
                          )}
                          {sortColumn('usdChange24h', t('Spot impact'))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => {
                          const position = risk(r.asset);
                          return (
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
                              <td>
                                {!holdingMap.has(r.asset) && byCoin.has(r.asset) && <small>{t('Perp mark')} </small>}
                                {price(r) == null && exclusions.includes(r.asset) ? t('Rate missing') : num.exactPrice(price(r))}
                              </td>
                              <td data-trend={trendOf(r.changeRatio)}>{moveText(r.changeRatio) ?? UNKNOWN}</td>
                              <td>
                                <div className="portfolio-spark">{spark(r.asset) ?? UNKNOWN}</div>
                              </td>
                              {view === 'exposure' ? (
                                <>
                                  <td>{masked(hidden, num.money(position.spot))}</td>
                                  <td>
                                    {!hidden &&
                                      byCoin.get(r.asset)?.map((item, i) => (
                                        <small key={i} className="trace-side" data-trend={item.side === 'long' ? 'gain' : 'loss'}>
                                          {t(item.side === 'long' ? 'Long' : 'Short')}{' '}
                                          {num.coin(str(BigInt(item.leverageBps) * 10n ** 14n))}×{' '}
                                        </small>
                                      ))}
                                    {masked(hidden, num.moneyChange(position.leveraged))}
                                  </td>
                                  <td>
                                    <strong>{masked(hidden, num.money(position.net))}</strong>
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td>{masked(hidden, num.coin(r.amount), 'amount')}</td>
                                  <td>{masked(hidden, num.money(r.usdValue))}</td>
                                  <td>{masked(hidden, r.share === null ? UNKNOWN : num.share(r.share))}</td>
                                </>
                              )}
                              <td data-trend={hidden ? undefined : trendOf(r.usdChange24h)}>
                                {masked(hidden, num.moneyChange(r.usdChange24h))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </section>
                <div className="portfolio-panels" data-inactive={view !== 'positions' || undefined}>
                  <PositionsRead trace hidden={hidden} open={open} />
                  {owner && !hidden && <ActiveOrders key={owner} owner={owner} />}
                </div>
              </>
            )}
          </div>
        )}
        <aside className="portfolio-companion" hidden={closed}>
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
                    {pair && userId && (
                      <Key
                        variant="quiet"
                        aria-label={t(favorite ? 'Remove {asset}' : 'Star {asset}', { asset: selected.asset })}
                        aria-pressed={favorite}
                        onPress={() => favorites.toggle(pair.symbol)}
                      >
                        {favorite ? '★' : '☆'}
                      </Key>
                    )}
                    <a className="trace-link" href={directory ? '/home' : '/trade'}>
                      {t(directory ? (userId ? 'Markets home' : 'Sign in for Home') : 'Trade')} ↗
                    </a>
                    <Key variant="quiet" aria-label={t('Hide panel')} onPress={() => toggle(true)}>
                      ×
                    </Key>
                  </h2>
                  <div className="portfolio-price">
                    <div>
                      <strong>{mark !== null ? num.moneyExact(mark) : pair ? num.marketPrice(pair, quote?.last) : UNKNOWN}</strong>
                      <span data-trend={trendOf(selected.changeRatio ?? quote?.changePct24h)}>
                        {moveText(selected.changeRatio ?? quote?.changePct24h) ?? UNKNOWN}
                      </span>
                      <span className="trace-link">
                        {t('Volume 24 h')} {pair ? num.volume(quote?.quoteVolume24h, pair.quote) : UNKNOWN}
                      </span>
                    </div>
                    {spark(selected.asset)}
                    {quote && pair && (
                      <div className="trace-range">
                        <span>{num.marketPrice(pair, quote.low24h)}</span>
                        <span>{t('Day range')}</span>
                        <span>{num.marketPrice(pair, quote.high24h)}</span>
                      </div>
                    )}
                  </div>
                  {quote && pair && (
                    <section className="trace-depth" aria-label={t('Market data')}>
                      <div>
                        <span>{t('Price unit')}</span>
                        <bdi>{marketName(pair.symbol)}</bdi>
                      </div>
                      <div>
                        <span>{t('Pair price')}</span>
                        <bdi>{num.marketPrice(pair, quote.last)}</bdi>
                      </div>
                      <div>
                        <span>{t('Bid price')}</span>
                        <bdi>{num.marketPrice(pair, quote.bid)}</bdi>
                      </div>
                      <div>
                        <span>{t('Ask price')}</span>
                        <bdi>{num.marketPrice(pair, quote.ask)}</bdi>
                      </div>
                      <div>
                        <span>{t('Day high')}</span>
                        <bdi>{num.marketPrice(pair, quote.high24h)}</bdi>
                      </div>
                      <div>
                        <span>{t('Day low')}</span>
                        <bdi>{num.marketPrice(pair, quote.low24h)}</bdi>
                      </div>
                    </section>
                  )}
                  <div className="portfolio-owned">
                    <strong>{t('Your asset', { asset: selected.asset })}</strong>
                    <span>{t('Amount')}</span>
                    <span>{t('Exposure')}</span>
                    <span>{t('Spot value')}</span>
                    <bdi>{masked(hidden, num.coin(selected.amount), 'amount')}</bdi>
                    <bdi>{masked(hidden, num.money(selectedRisk?.spot))}</bdi>
                    <span>{t('Leveraged')}</span>
                    <bdi>{masked(hidden, num.coin(size))}</bdi>
                    <bdi>{masked(hidden, num.moneyChange(selectedRisk?.leveraged))}</bdi>
                    <strong>{t('Combined')}</strong>
                    <bdi>{masked(hidden, num.coin(units))}</bdi>
                    <bdi>{masked(hidden, num.money(selectedRisk?.net))}</bdi>
                    {selectedRisk?.distance != null && !hidden && (
                      <>
                        <span>{t('Liq distance')}</span>
                        <span />
                        <bdi>{num.share(selectedRisk.distance)}</bdi>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <p>{t('Choose a market')}</p>
              )}
            </div>
            <div
              className="portfolio-ticket"
              onFocusCapture={() => {
                if (chosen && chosen !== choice) choose(chosen);
              }}
            >
              {connect}
              {start?.refused ? null : launch && owner && chosen && !hidden && !isHiddenPath('/trade/buy') ? (
                <Suspense fallback={<Skel rows={3} label={t('Trade')} />}>
                  <PortfolioTicket
                    key={owner + ':' + chosen}
                    view={{
                      work,
                      remember,
                      net: selectedRisk?.net ?? null,
                      mark,
                      spot: selectedRisk?.spot ?? null,
                      total: complete ? (standing?.totalUsd ?? null) : null,
                      cashMark: holdingMap.get('USDC')?.priceUsd ?? null,
                    }}
                    asset={chosen}
                    owner={owner}
                    status={launch}
                    fallback={fallback}
                  />
                </Suspense>
              ) : (
                fallback
              )}
            </div>
          </section>
        </aside>
        {!directory && !start && (
          <div className="portfolio-optional" data-open={view === 'activity' || undefined}>
            {panels}
          </div>
        )}
      </div>
    </TraceMarket.Provider>
  );
}
