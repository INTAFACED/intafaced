import { Suspense, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Coin, Key, Skel, Workspace, Press } from '@intafaced/ui/app';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { str, times } from '../../../data/decimal';
import { useDetailsPane } from '../../../shared/details-pane';
import { useWorkspace } from '../../../shared/trace';
import { levelName, uiCopy } from '../../../shared/ui-copy';
import { drawsSpark, MarketSpark } from '../../../shared/MarketSpark';
import { useSession } from '../../session';
import { PortfolioTicket } from '../../trade';
import { assetName, homeCopy } from './copy';
import { commandCopy } from './command-copy';
import { useHomeOwner, useHomeValuation, useLaunchVenue } from './HomeStanding';
import { ActiveOrders, PositionsRead, useOpenPositionsRead } from './HomeRail';
import { moveText, Shown, trendOf, UNKNOWN } from './app-parts';
import { AssetPane } from './AssetPane';
import {
  allocation,
  countedPositions,
  deskRows,
  deskTotals,
  sortRows,
  unrealised,
  type DeskHolding,
  type DeskRow,
  type DeskSort,
  heldState,
} from './desk-rows';
import {
  coinHref,
  dec,
  isHiddenPath,
  num,
  useSparklines,
  useVenueSparklines,
  type Decimal,
  type HomePortfolio,
  type Loadable,
  type TickerRow,
} from './deps';
import type { Listing } from './select';
import type { HomePanelId } from './tiles';
import '@intafaced/ui/app/rooms/home.css';

export type DeskView = 'exposure' | 'holdings' | 'positions' | 'orders' | 'activity';

type Setup = { refused: boolean; arrival: ReactNode; steps: ReactNode; positions: ReactNode };

type Props = {
  view: DeskView;
  setView: (view: DeskView) => void;
  figure: ReactNode;
  hidden: boolean;
  portfolio: Loadable<HomePortfolio>;
  launch: ReturnType<typeof useLaunchVenue>;
  source: string;
  listed: readonly Listing[];
  tickers: Loadable<Record<string, TickerRow>>;
  series: ReactNode;
  ranges: ReactNode;
  chart: ReactNode;
  statement: ReactNode;
  actions: ReactNode;
  balances: ReactNode;
  connect: ReactNode;
  notices: ReactNode;
  setup: Setup | null;
  panels: readonly { id: HomePanelId; node: ReactNode }[];
  suggested: string | null;
};

type Order = { scope: string; choice: string | null; sort: DeskSort; ascending: boolean };

function orderFromHistory(scope: string): Order {
  const saved: Partial<Order> | undefined = typeof history === 'undefined' ? undefined : history.state?.homeDesk;
  if (
    saved?.scope === scope &&
    (saved.choice === null || typeof saved.choice === 'string') &&
    (saved.sort === 'usdValue' || saved.sort === 'net' || saved.sort === 'usdChange24h' || saved.sort === 'share') &&
    typeof saved.ascending === 'boolean'
  )
    return { scope, choice: saved.choice, sort: saved.sort, ascending: saved.ascending };
  return { scope, choice: null, sort: 'usdValue', ascending: false };
}

const masked = (hidden: boolean, text: ReactNode, slot?: 'amount') => (hidden ? <Shown value={null} hidden slot={slot} /> : text);

function Side({ position }: { position: VenuePosition }) {
  const { t } = commandCopy.useCopy();
  return (
    <small className="hd-side" data-trend={position.side === 'long' ? 'gain' : 'loss'}>
      {t(position.side === 'long' ? 'Long {times}' : 'Short {times}', { times: num.times(position.leverageBps) })}
    </small>
  );
}

function stepRows(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  const row = event.currentTarget.closest('tr');
  const next = event.key === 'ArrowUp' ? row?.previousElementSibling : row?.nextElementSibling;
  const key = next?.querySelector<HTMLButtonElement>('th button');
  key?.focus();
  key?.click();
}

function AssetTable({
  view,
  rows,
  chosen,
  hidden,
  order,
  onSort,
  onChoose,
  price,
  spark,
  exclusions,
  restore,
  total,
}: {
  view: 'exposure' | 'holdings';
  rows: DeskRow[];
  chosen: string | undefined;
  hidden: boolean;
  order: Order;
  onSort: (sort: DeskSort) => void;
  onChoose: (asset: string) => void;
  price: (row: DeskRow) => Decimal | null;
  spark: (asset: string) => ReactNode;
  exclusions: readonly string[];
  restore: (row: HTMLTableRowElement | null) => void;
  total: Decimal | null;
}) {
  const { t } = commandCopy.useCopy();
  const copy = homeCopy.useCopy();
  const sums = deskTotals(rows, exclusions);
  const sortable = (field: DeskSort, title: string) => (
    <th scope="col" aria-sort={order.sort === field ? (order.ascending ? 'ascending' : 'descending') : undefined}>
      <Press onClick={() => onSort(field)}>
        {title}
        <span aria-hidden="true">{order.sort === field ? (order.ascending ? ' ↑' : ' ↓') : ''}</span>
      </Press>
    </th>
  );
  const exposure = view === 'exposure';
  return (
    <table className="hd-table" data-view={view}>
      <thead>
        <tr>
          <th scope="col">{t('Asset')}</th>
          <th scope="col">{t('Price')}</th>
          <th scope="col">{t('Day suffix')}</th>
          <th scope="col" data-col="trend">
            {t('Trend day')}
          </th>
          {exposure ? (
            <>
              <th scope="col" data-col="units">
                {t('Units')}
              </th>
              {sortable('usdValue', t('Spot value'))}
              <th scope="col">{t('Leveraged position')}</th>
              {sortable('net', t('Net exposure'))}
            </>
          ) : (
            <>
              <th scope="col">{t('Amount')}</th>
              {sortable('usdValue', t('Value'))}
              {sortable('share', t('Weight'))}
            </>
          )}
          {sortable('usdChange24h', t('Day impact'))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const name = assetName(r.asset, copy);
          const shown = price(r);
          return (
            <tr
              key={r.asset}
              ref={r.asset === order.choice ? restore : undefined}
              data-current={r.asset === chosen || undefined}
              data-cash={r.class === 'cash' || undefined}
              onClick={() => onChoose(r.asset)}
            >
              <th scope="row">
                <Press aria-pressed={r.asset === chosen} aria-label={t('Inspect {asset}', { asset: name ?? r.asset })} onKeyDown={stepRows}>
                  <Coin asset={r.asset} />
                  <b>{r.asset}</b>
                  {name && name !== r.asset ? <small>{name}</small> : null}
                </Press>
              </th>
              <td>
                {!r.held && r.positions.length > 0 && <small>{t('Perp mark')} </small>}
                {shown == null && exclusions.includes(r.asset) ? t('Rate missing') : num.exactPrice(shown)}
              </td>
              <td data-trend={trendOf(r.changeRatio)}>{r.class === 'cash' ? UNKNOWN : (moveText(r.changeRatio) ?? UNKNOWN)}</td>
              <td data-col="trend">{r.class === 'cash' ? UNKNOWN : (spark(r.asset) ?? UNKNOWN)}</td>
              {exposure ? (
                <>
                  <td data-col="units">{masked(hidden, num.coin(r.amount), 'amount')}</td>
                  <td>{masked(hidden, num.money(r.risk.spot))}</td>
                  <td>
                    {hidden ? (
                      masked(true, null)
                    ) : r.positions.length > 0 ? (
                      <span className="hd-lev">
                        {r.positions.map((position) => (
                          <Side key={position.symbol + position.side} position={position} />
                        ))}
                        <span>{num.moneyChange(r.risk.leveraged)}</span>
                      </span>
                    ) : r.risk.leveraged === null ? (
                      UNKNOWN
                    ) : (
                      <span className="hd-none">
                        <span aria-hidden="true">{t('None')}</span>
                        <span className="app-sr">{t('No position')}</span>
                      </span>
                    )}
                  </td>
                  <td>
                    <strong>{masked(hidden, num.money(r.risk.net))}</strong>
                  </td>
                </>
              ) : (
                <>
                  <td>{masked(hidden, num.coin(r.amount), 'amount')}</td>
                  <td>{masked(hidden, num.money(r.usdValue))}</td>
                  <td>
                    {hidden ? (
                      masked(true, null)
                    ) : (
                      <span className="hd-weight">
                        <svg aria-hidden="true" viewBox="0 0 10000 4" preserveAspectRatio="none">
                          <rect width="10000" height="4" />
                          <rect width={String(weightBasis(r.share))} height="4" />
                        </svg>
                        {r.share === null ? UNKNOWN : num.share(r.share)}
                      </span>
                    )}
                  </td>
                </>
              )}
              <td data-trend={hidden ? undefined : trendOf(r.usdChange24h)}>{masked(hidden, num.moneyChange(r.usdChange24h))}</td>
            </tr>
          );
        })}
      </tbody>
      {rows.length > 1 && (
        <tfoot>
          <tr>
            <th scope="row">{t('Total row')}</th>
            <td />
            <td />
            <td data-col="trend" />
            {exposure ? (
              <>
                <td data-col="units" />
                <td>{masked(hidden, num.money(sums.spot))}</td>
                <td>{masked(hidden, num.moneyChange(sums.leveraged))}</td>
                <td>
                  <strong>{masked(hidden, num.money(sums.net))}</strong>
                </td>
              </>
            ) : (
              <>
                <td />
                <td>{masked(hidden, num.money(total ?? sums.spot))}</td>
                <td />
              </>
            )}
            <td data-trend={hidden ? undefined : trendOf(sums.impact)}>{masked(hidden, num.moneyChange(sums.impact))}</td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

function weightBasis(share: Decimal | null): bigint {
  const value = dec(share);
  if (value === null || value <= 0n) return 0n;
  const basis = (value * 10000n) / 10n ** 18n;
  return basis > 10000n ? 10000n : basis;
}

function Allocation({
  shares,
  hidden,
  sources,
  wallet,
  unread,
  reading,
}: {
  shares: ReturnType<typeof allocation>;
  hidden: boolean;
  sources: ReactNode;
  wallet: boolean;
  unread: boolean;
  reading: boolean;
}) {
  const { t } = commandCopy.useCopy();
  const label = { cash: t('Cash after margin'), spot: t('Spot holdings'), margin: t('Position margin') } as const;
  let start = 0n;
  return (
    <section className="hd-alloc" aria-label={t('Allocation')}>
      {shares ? (
        <div className="hd-alloc-parts">
          <ul>
            {shares.parts.map((part) => (
              <li key={part.id} data-part={part.id}>
                <i aria-hidden="true" />
                <span>{label[part.id]}</span>
                <b>
                  <Shown value={num.money(part.value)} hidden={hidden} />
                </b>
                {!hidden && <small>{num.share(part.share)}</small>}
              </li>
            ))}
          </ul>
          {!hidden && (
            <svg aria-hidden="true" viewBox="0 0 10000 4" preserveAspectRatio="none">
              {shares.parts.map((part) => {
                const x = start;
                start += part.basis;
                return <rect key={part.id} data-part={part.id} x={String(x)} width={String(part.basis)} height="4" />;
              })}
            </svg>
          )}
        </div>
      ) : (
        <p className="hd-alloc-parts hd-quiet">
          {t(!wallet ? 'Holdings need wallet' : unread ? 'Allocation unread' : reading ? 'Reading' : 'Allocation unknown')}
        </p>
      )}
      {sources}
    </section>
  );
}

function Movers({
  rows,
  hidden,
  onChoose,
  chosen,
}: {
  rows: DeskRow[];
  hidden: boolean;
  onChoose: (asset: string) => void;
  chosen?: string;
}) {
  const { t } = commandCopy.useCopy();
  const ranked = rows
    .flatMap((row) => {
      const value = row.held ? dec(row.usdChange24h) : null;
      return value === null || value === 0n ? [] : [{ row, value, size: value < 0n ? -value : value }];
    })
    .sort((a, b) => (a.size === b.size ? a.row.asset.localeCompare(b.row.asset) : a.size > b.size ? -1 : 1))
    .slice(0, 7);
  const most = ranked[0]?.size ?? 0n;
  return (
    <section className="hd-movers" aria-labelledby="hd-movers-title">
      <h2 id="hd-movers-title">{t('Day impact')}</h2>
      {ranked.length === 0 && <p className="hd-quiet">{t('No price changes available')}</p>}
      <ul>
        {ranked.map(({ row: r, size }) => {
          const width = most === 0n ? 0n : (size * 10000n) / most;
          return (
            <li key={r.asset}>
              <Press aria-pressed={r.asset === chosen} onClick={() => onChoose(r.asset)}>
                <Coin asset={r.asset} />
                <b>{r.asset}</b>
                {!hidden && (
                  <svg aria-hidden="true" viewBox="0 0 10000 6" preserveAspectRatio="none" data-trend={trendOf(r.usdChange24h)}>
                    <rect width={String(width)} height="6" />
                  </svg>
                )}
                <span data-trend={hidden ? undefined : trendOf(r.usdChange24h)}>
                  <Shown value={num.moneyChange(r.usdChange24h)} hidden={hidden} />
                </span>
              </Press>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function HomeDesk(props: Props) {
  const { userId, session } = useSession();
  const owner = useHomeOwner();
  const scope = JSON.stringify([userId, session?.subAccountId, owner, props.launch?.chainId]);
  return <DeskContents key={scope} scope={scope} {...props} />;
}

function DeskContents({
  scope,
  view,
  setView,
  figure,
  hidden,
  portfolio,
  launch,
  source,
  listed,
  tickers,
  series,
  ranges,
  chart,
  statement,
  actions,
  balances,
  connect,
  notices,
  setup,
  panels,
  suggested,
}: Props & { scope: string }) {
  const { t } = commandCopy.useCopy();
  const { userId } = useSession();
  const ui = uiCopy.useCopy().t;
  const owner = useHomeOwner();
  const valued = useHomeValuation();
  const open = useOpenPositionsRead(true);
  const { work, remember } = useWorkspace(scope);
  const [closed, close] = useDetailsPane(userId);
  const [order, setOrder] = useState<Order>(() => {
    const saved = orderFromHistory(scope);
    return { ...saved, choice: saved.choice ?? work.selected ?? null };
  });
  const returning = useRef(order.choice);
  const keep = (next: Order) => {
    setOrder(next);
    try {
      history.replaceState({ ...history.state, homeDesk: next }, '');
    } catch {
      return;
    }
  };
  const choose = (asset: string) => {
    returning.current = null;
    work.selected = asset;
    remember();
    if (closed) close(false);
    keep({ ...order, choice: asset });
  };
  const sortBy = (sort: DeskSort) => keep({ ...order, sort, ascending: order.sort === sort ? !order.ascending : false });
  const restore = (row: HTMLTableRowElement | null) => {
    if (!row || !returning.current || returning.current !== order.choice || row.closest('[hidden], [inert]')) return;
    returning.current = null;
    if (document.activeElement === document.body || document.activeElement === document.getElementById('main'))
      row.querySelector<HTMLButtonElement>('th button')?.focus({ preventScroll: true });
  };

  const standing = valued?.standing ?? null;
  const valuation = standing?.valuation ?? null;
  const bank = !launch && portfolio.status === 'ready' ? portfolio.data : null;
  const holdings: DeskHolding[] = useMemo(
    () => (launch ? [...(valuation?.rows ?? [])] : (bank?.holdings.map((h) => ({ ...h, amount: h.total })) ?? [])),
    [launch, valuation, bank],
  );
  const positions = countedPositions(open.status === 'ready' ? open.data : null, { owner: Boolean(owner), launch: Boolean(launch) });
  const partial = !!valued?.partial;
  const unread = !!valued?.unread;
  const complete = launch ? !!valuation && !partial && !!valued?.wallet : !!bank || portfolio.status === 'empty';
  const rows = useMemo(() => deskRows(holdings, positions, complete), [holdings, positions, complete]);
  const exposure = view !== 'holdings';
  const sorted = useMemo(
    () => sortRows(view === 'holdings' ? rows.filter((r) => r.held) : rows, order, exposure),
    [rows, order, view, exposure],
  );
  const byAsset = new Map(listed.map((item) => [item.base, item]));
  const rowOf = new Map(rows.map((r) => [r.asset, r]));
  const pick =
    (order.choice && (rowOf.has(order.choice) || byAsset.has(order.choice)) ? order.choice : null) ??
    sorted.find((r) => r.class !== 'cash' && byAsset.has(r.asset))?.asset ??
    (suggested && byAsset.has(suggested) ? suggested : null) ??
    listed[0]?.base ??
    sorted[0]?.asset ??
    null;
  const selected = pick ? (rowOf.get(pick) ?? null) : null;
  const listing = pick ? byAsset.get(pick) : undefined;
  const quote = listing && tickers.status === 'ready' ? tickers.data[listing.symbol] : undefined;
  const cashMark = rowOf.get('USDC')?.priceUsd ?? null;

  const names = [...new Set([...(pick ? [pick] : []), ...sorted.map((r) => r.asset)].flatMap((a) => byAsset.get(a)?.symbol ?? []))].slice(
    0,
    16,
  );
  const own = useSparklines(source === 'own' ? names : []);
  const venue = useVenueSparklines(source === 'venue' ? names : []);
  const spark = (asset: string) => {
    const symbol = byAsset.get(asset)?.symbol;
    if (!symbol) return null;
    const day = venue.status === 'ready' ? venue.data[symbol] : undefined;
    const line = source === 'venue' ? day?.closes : own.status === 'ready' ? own.data[symbol] : undefined;
    return drawsSpark(line) ? (
      <span className="hd-spark">
        <MarketSpark
          opening={day?.opening}
          times={day?.times}
          points={line}
          trend={trendOf(rowOf.get(asset)?.changeRatio ?? (tickers.status === 'ready' ? tickers.data[symbol]?.changePct24h : null))}
        />
      </span>
    ) : null;
  };
  const price = (r: DeskRow): Decimal | null => {
    if (r.priceUsd != null) return r.priceUsd;
    const item = byAsset.get(r.asset);
    if (!item || tickers.status !== 'ready') return null;
    const last = dec(tickers.data[item.symbol]?.last);
    const rate = dec(item.market.quote === 'USD' ? '1' : rowOf.get(item.market.quote)?.priceUsd);
    return last !== null && last > 0n && rate !== null && rate > 0n ? str(times(last, rate)) : null;
  };
  const exclusions = standing?.unpriced ?? bank?.unpriced ?? [];
  const shares = complete ? allocation(launch ? valuation : bank, positions) : null;
  const reading = launch ? !standing || standing.reading : portfolio.status === 'loading';
  const mark = selected ? price(selected) : listing ? price({ ...emptyRow(listing.base) }) : null;
  const total = launch ? (valuation?.totalUsd ?? null) : (bank?.totalUsd ?? null);
  const openPnl = unrealised(positions);

  const ticket = setup?.refused ? null : launch && !owner ? (
    connect
  ) : launch && owner && pick && listing && !listing.perp && !hidden && !isHiddenPath('/trade/buy') ? (
    <Suspense fallback={<Skel rows={3} label={t('Trade')} />}>
      <PortfolioTicket
        key={owner + ':' + pick}
        view={{
          work,
          remember,
          net: selected ? selected.risk.net : complete && positions !== null ? '0' : null,
          mark,
          spot: selected ? selected.risk.spot : complete ? '0' : null,
          total: complete ? total : null,
          cashMark,
        }}
        asset={pick}
        owner={owner}
        status={launch}
        fallback={<TradeLinks asset={pick} listing={listing} />}
      />
    </Suspense>
  ) : pick ? (
    <TradeLinks asset={pick} listing={listing} />
  ) : null;

  const yours = selected && !complete ? { ...selected, amount: null, usdChange24h: null } : selected;
  const pane = pick ? (
    <AssetPane
      asset={pick}
      row={yours}
      listing={listing}
      quote={quote}
      mark={mark}
      source={source}
      hidden={hidden}
      known={heldState(yours, {
        wallet: Boolean(launch && !valued?.wallet),
        complete: complete && positions !== null,
        reading: reading || open.status === 'loading',
      })}
      cash={shares?.cash ?? null}
      ticket={ticket}
      onClose={() => close(true)}
    />
  ) : (
    <div className="hd-asset">
      <p className="hd-quiet">{t('Choose a market')}</p>
      {connect}
    </div>
  );

  const tabs = (
    <nav className="hd-tabs" aria-label={t('Portfolio')}>
      <div>
        <Press aria-pressed={view === 'exposure'} onClick={() => setView('exposure')}>
          {t('Exposure')} <small>{complete && positions !== null ? rows.length || null : null}</small>
        </Press>
        <Press aria-pressed={view === 'holdings'} onClick={() => setView('holdings')}>
          {t('Holdings')} <small>{complete ? rows.filter((r) => r.held).length || null : null}</small>
        </Press>
        <Press data-testid="portfolio-positions" aria-pressed={view === 'positions'} onClick={() => setView('positions')}>
          {t('Positions')} <small>{open.status === 'ready' && !hidden ? (positions ?? open.data.positions).length : null}</small>
        </Press>
        {owner && (
          <Press aria-pressed={view === 'orders'} onClick={() => setView('orders')}>
            {t('Orders')}
          </Press>
        )}
        <Press aria-pressed={view === 'activity'} onClick={() => setView('activity')}>
          {t('More')}
        </Press>
      </div>
      <span className="hd-tabs-tools">
        {view === 'exposure' && <span className="hd-quiet">{t('Net rule')}</span>}
        {view === 'holdings' && <span className="hd-quiet">{t('Holdings rule')}</span>}
        {closed && (
          <Key variant="quiet" onPress={() => close(false)}>
            {t('Show panel')}
          </Key>
        )}
      </span>
    </nav>
  );

  const unknownRows = !reading && !rows.length;
  const rowsNote = launch && !valued?.wallet ? 'Rows without wallet' : reading && !unread ? null : 'Rows partial';
  const table = (
    <section className="hd-assets" aria-label={t('Holdings by value')} hidden={view !== 'holdings' && view !== 'exposure'}>
      {reading && !rows.length ? (
        <Skel label={t('Holdings')} rows={6} />
      ) : unknownRows ? (
        <p className="hd-empty">
          {launch && !valued?.wallet
            ? t('Holdings need wallet')
            : (launch ? standing?.prices === null : false)
              ? t('Holdings need prices')
              : unread || standing?.parts.some((x) => x.elsewhere.length > 0)
                ? t('Some balances are unavailable and excluded.')
                : t('No priced holdings')}
        </p>
      ) : (
        <AssetTable
          view={view === 'holdings' ? 'holdings' : 'exposure'}
          rows={sorted}
          chosen={pick ?? undefined}
          hidden={hidden}
          order={order}
          onSort={sortBy}
          onChoose={choose}
          price={price}
          spark={spark}
          exclusions={exclusions}
          restore={restore}
          total={total}
        />
      )}
      {!hidden && !complete && rows.length > 0 && rowsNote && <p className="hd-note">{t(rowsNote)}</p>}
    </section>
  );

  const region = (
    <div className="hd-region">
      {table}
      {(view === 'exposure' || view === 'positions') && (
        <div className="hd-block" data-view={view}>
          <PositionsRead trace hidden={hidden} open={open} />
        </div>
      )}
      {(view === 'exposure' || view === 'positions' || view === 'orders') && owner && !hidden && (
        <div className="hd-block">
          <ActiveOrders key={owner} owner={owner} />
        </div>
      )}
      <div className="hd-more" data-open={view === 'activity' || undefined}>
        {panels.map((panel) => (
          <div key={panel.id} data-portfolio-panel={panel.id}>
            {panel.node}
          </div>
        ))}
      </div>
    </div>
  );

  if (setup)
    return (
      <Workspace side={pane} sideLabel={t('Selected asset')} closed={closed} testId="home-desk">
        {notices}
        <div className="hd-start-row">
          <section className="hd-value hd-start" data-testid="home-hero">
            <div className="hd-figure">
              {figure}
              <div className="hd-actions">{actions}</div>
            </div>
            {setup.arrival}
            {closed && (
              <Key variant="quiet" onPress={() => close(false)}>
                {t('Show panel')}
              </Key>
            )}
          </section>
          <div className="hd-steps">{setup.steps}</div>
        </div>
        <div className="hd-start-panels">
          {panels.map((panel) => (
            <div key={panel.id} data-portfolio-panel={panel.id}>
              {panel.node}
            </div>
          ))}
        </div>
        <div className="hd-block">{setup.positions}</div>
      </Workspace>
    );

  return (
    <Workspace side={pane} sideLabel={t('Selected asset')} closed={closed} testId="home-desk">
      {notices}
      <div className="hd-top">
        <section className="hd-value" data-testid="home-hero">
          <div className="hd-value-head">
            {series}
            {ranges}
          </div>
          <div className="hd-figure">
            {figure}
            <div className="hd-actions">
              {actions}
              {!hidden && exclusions.length > 0 && (
                <p className="hd-note">{t('Not counted • {assets}', { assets: shortList(exclusions) })}</p>
              )}
              {!hidden && unread && <p className="hd-note">{t('Some balances are unavailable and excluded.')}</p>}
              {!hidden && !unread && valued?.verify && (
                <p className="hd-note">
                  {valued.needs ? t('Spending needs level', { level: levelName(ui, valued.needs) }) : t('Spending needs verification')}
                </p>
              )}
            </div>
          </div>
          <div className="hd-plot">{chart}</div>
        </section>
        <section className="hd-statement" aria-label={t('What changed')}>
          {statement}
          {!hidden && (valuation?.change24hUsd != null || openPnl !== null) && (
            <dl className="hd-pairs hd-now">
              <div data-kind="head">
                <dt>{t('Right now')}</dt>
                <dd />
              </div>
              {valuation?.change24hUsd != null && (
                <div>
                  <dt>{t('Spot day')}</dt>
                  <dd data-trend={trendOf(valuation.change24hUsd)}>{num.moneyChange(valuation.change24hUsd)}</dd>
                </div>
              )}
              {openPnl !== null && (
                <div>
                  <dt>{t('Open positions result')}</dt>
                  <dd data-trend={trendOf(openPnl)}>{num.moneyChange(openPnl)}</dd>
                </div>
              )}
            </dl>
          )}
        </section>
        <Movers rows={rows} hidden={hidden} onChoose={choose} chosen={pick ?? undefined} />
      </div>
      <Allocation
        shares={shares}
        hidden={hidden}
        sources={balances}
        wallet={!launch || !!valued?.wallet}
        unread={unread}
        reading={reading}
      />
      {tabs}
      {region}
    </Workspace>
  );
}

const shortList = (assets: readonly string[]) =>
  assets.length > 4 ? `${assets.slice(0, 3).join(', ')} +${num.count(assets.length - 3)}` : assets.join(', ');

function emptyRow(asset: string): DeskRow {
  return {
    asset,
    amount: null,
    usdValue: null,
    usdChange24h: null,
    share: null,
    held: false,
    positions: [],
    risk: { spot: null, leveraged: null, net: null, distance: null },
  };
}

function TradeLinks({ asset, listing }: { asset: string; listing: Listing | undefined }) {
  const { t } = commandCopy.useCopy();
  if (listing?.perp)
    return (
      <p className="hd-trade-links">
        <Key variant="lime" href={'/trade/futures/' + encodeURIComponent(listing.symbol)}>
          {t('Trade {asset}', { asset })}
        </Key>
      </p>
    );
  if (!listing || isHiddenPath('/trade/buy'))
    return (
      <p className="hd-trade-links">
        <a href={coinHref(asset)}>{t('All markets')}</a>
      </p>
    );
  return (
    <p className="hd-trade-links">
      <Key variant="lime" href={'/trade/buy?asset=' + encodeURIComponent(asset)}>
        {t('Buy {asset}', { asset })}
      </Key>
      <Key variant="grey" href={'/trade/buy?side=sell&asset=' + encodeURIComponent(asset)}>
        {t('Sell {asset}', { asset })}
      </Key>
    </p>
  );
}
