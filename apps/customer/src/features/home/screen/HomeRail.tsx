import { DESK_PATH } from '../../../app/way-in';
import { useCommandValue } from '../../../shared/command-values';
import { Coin, Door, EmptyPreview, Fail, Icon, Note, OnlyOn, Row, Rows, Skel, Table, TableMark, type TableColumn } from '@intafaced/ui/app';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { usePolled } from '../../protocol';
import { useSession } from '../../session';
import { venueApi } from '../../trade';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { navigate } from '../../../app/location';
import { commandCopy } from './command-copy';
import { tradingAccounts } from './trading-accounts';
import { dec, decOrNull, isHiddenPath, marketCoin, marketName, num, ratio, sharedNames, venueNote, type Decimal } from './deps';
import { useHomeOwner, useLaunchVenue } from './HomeStanding';
import { HomePanel, Shown, moveText, sumOf, trendOf } from './app-parts';
import { PracticeMark } from '../../../shared/PracticeMark';

type Open = { positions: VenuePosition[]; wallets: number; active: VenuePosition[] | null };

const POSITION_REFRESH_MS = 5_000;

export function useOpenPositionsRead(includeActive = false): Resource<Open> {
  const { api, userId } = useSession();
  const currentOwner = useHomeOwner();
  const owner = includeActive ? currentOwner : null;
  const { resource: accounts } = useResource(
    (signal) => (userId ? tradingAccounts(api, signal) : Promise.resolve(authoredRefusal('aborted', { key: 'beforeDispatch' }))),
    `home-open-accounts:${userId}:${owner}`,
  );
  const owners = accounts.status === 'ready' ? accounts.data.owners : [];
  const active = owner?.toLowerCase();
  const addresses = active && !owners.includes(active) ? [...owners, active] : owners;
  const { data, failure } = usePolled(
    async (signal): Promise<ApiResult<Open> | null> => {
      if (accounts.status !== 'ready' || !addresses.length) return null;
      const venue = venueApi(api);
      const reads = await Promise.all(addresses.map((address) => venue.positions(address, signal))).catch(() => null);
      if (!reads || reads.slice(0, owners.length).some((read) => !read.ok)) return authoredRefusal('error', { key: 'loadFailed' });
      const current = active ? reads[addresses.indexOf(active)] : null;
      return {
        ok: true,
        data: {
          positions: reads.slice(0, owners.length).flatMap((read) => (read.ok ? read.data.value : [])),
          wallets: owners.length,
          active: current?.ok ? current.data.value : null,
        },
      };
    },
    `home-open:${userId}:${active}:${owners.join(',')}`,
    POSITION_REFRESH_MS,
    'foreground',
  );
  if (accounts.status !== 'ready') return accounts;
  if (!addresses.length)
    return accounts.data.ownUnread
      ? { status: 'failed', failure: authoredRefusal('error', { key: 'loadFailed' }) }
      : { status: 'ready', data: { positions: [], wallets: 0, active: null } };
  if (failure) return { status: 'failed', failure };
  return data ? { status: 'ready', data } : { status: 'loading' };
}

function unrealisedShare(position: Pick<VenuePosition, 'size' | 'entryPrice' | 'unrealisedPnl'>): Decimal | null {
  const size = dec(position.size);
  const entry = dec(position.entryPrice);
  const pnl = dec(position.unrealisedPnl);
  if (size === null || entry === null || pnl === null) return null;
  const opened = ((size < 0n ? -size : size) * entry) / 10n ** 18n;
  return opened > 0n ? decOrNull(ratio(pnl, opened)) : null;
}

const deskOf = (symbol: string) => (isHiddenPath(DESK_PATH) ? '/trade/positions' : `${DESK_PATH}/${encodeURIComponent(symbol)}`);
const tone = (value: Decimal | null, hidden: boolean) => {
  const trend = hidden ? 'flat' : trendOf(value);
  return trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : '';
};

export function ActiveOrders({ owner }: { owner: string }) {
  const { api, userId } = useSession();
  const { t } = commandCopy.useCopy();
  const { data, failure } = usePolled(
    (signal) => venueApi(api).openOrders(owner, signal),
    'home-orders:' + userId + ':' + owner,
    POSITION_REFRESH_MS,
    'foreground',
  );
  if (!data && !failure) return null;
  const orders = failure ? null : data?.value;
  return (
    <section className="trace-orders" aria-label={t('Open orders')}>
      <div>
        <strong>{t('Open orders')}</strong>
        <span>{orders?.length ?? t('Not read')}</span>
        <span>{t('Active account')}</span>
        {!isHiddenPath('/money/activity') && <a href="/money/activity?tab=orders">{t('Order history')} ›</a>}
      </div>
      {!!orders?.length && (
        <ul>
          {orders.map((order, i) => (
            <li key={order.venueOrderId ?? order.venueClientOrderId ?? i}>
              <Coin asset={order.symbol} />
              {marketName(order.symbol)}
              <span data-trend={order.side === 'buy' ? 'gain' : 'loss'}>
                {t(order.side === 'buy' ? 'Buy' : 'Sell order')} {num.coin(order.remaining)}
              </span>
              <span>{order.type}</span>
              <bdi>{num.price(order.price)}</bdi>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Column = 'market' | 'side' | 'size' | 'entry' | 'mark' | 'pnl' | 'liquidation' | 'margin' | 'go';

export function OpenPositions({ hidden }: { hidden: boolean }) {
  return <PositionsRead hidden={hidden} open={useOpenPositionsRead()} />;
}
export function PositionsRead({ hidden, open, trace }: { hidden: boolean; open: Resource<Open>; trace?: boolean }) {
  const { t } = commandCopy.useCopy();
  const positions = open.status === 'ready' ? open.data.positions : [];
  const total = positions.length > 0 ? sumOf(positions.map((position) => position.unrealisedPnl)) : null;
  useCommandValue('pnl', hidden ? null : total);
  const columns: TableColumn<Column>[] = [
    { id: 'market', label: t('Market'), start: true },
    { id: 'side', label: t('Side') },
    { id: 'size', label: t('Size') },
    { id: 'entry', label: t('Entry') },
    { id: 'mark', label: t('Mark') },
    ...(trace
      ? [
          { id: 'liquidation' as const, label: t('Est liquidation') },
          { id: 'margin' as const, label: t('Margin used') },
        ]
      : []),
    { id: 'pnl', label: t('Unrealised P&L') },
    { id: 'go', label: <span data-sr-only="">{t('Open the desk')}</span> },
  ];
  const main = useLaunchVenue()?.venue.displayName ?? '';
  const shared = sharedNames(positions.map((position) => position.symbol));
  const drawn = positions.map((position) => {
    const { symbol, unrealisedPnl } = position;
    const note = venueNote(symbol, shared, main);
    return {
      id: `${symbol}:${position.side}`,
      symbol,
      name: marketName(symbol),
      note,
      side: t(position.side === 'long' ? 'Long {times}' : 'Short {times}', { times: num.times(position.leverageBps) }),
      size: (
        <>
          <Shown value={num.coin(position.size)} hidden={hidden} slot="amount" /> <span className="app-t3">{marketCoin(symbol)}</span>
        </>
      ),
      pnl: <Shown value={num.moneyChange(unrealisedPnl)} hidden={hidden} slot="amount" />,
      share: moveText(unrealisedShare(position)),
      trend: hidden ? ('flat' as const) : trendOf(unrealisedPnl),
      tone: tone(unrealisedPnl, hidden),
      liquidation: position.liquidationPrice?.known ? num.price(position.liquidationPrice.value) : num.price(null),
      margin: num.money(position.margin),
      entry: num.price(position.entryPrice),
      mark: num.price(position.markPrice),
    };
  });
  return (
    <HomePanel
      id="home-open-title"
      testId="home-open"
      title={
        <>
          {t('Positions')}
          <PracticeMark />
        </>
      }
      count={positions.length > 0 ? t('{count} open', { count: String(positions.length) }) : undefined}
      action={
        <>
          {total !== null ? (
            <OnlyOn on="desktop">
              <span className="app-label app-t2 hm-unrealised" data-testid="home-unrealised">
                {t('Unrealised')}{' '}
                <span className={`app-num${tone(total, hidden)}`}>
                  <Shown value={num.moneyChange(total)} hidden={hidden} slot="amount" />
                </span>
              </span>
            </OnlyOn>
          ) : null}
          {isHiddenPath(DESK_PATH) ? null : <Door href={DESK_PATH}>{t('Open the desk')}</Door>}
        </>
      }
    >
      {open.status === 'loading' ? (
        <Skel rows={3} label={t('Positions')} />
      ) : open.status === 'failed' ? (
        <div data-state="failed">
          <Fail name={t('Open unread')} />
        </div>
      ) : open.data.wallets === 0 ? (
        <div data-state="no-wallet">
          <Note name={t('Open no wallet')} />
        </div>
      ) : drawn.length === 0 ? (
        <div data-state="none">
          <Note name={t('Open none')} />
        </div>
      ) : (
        <>
          <OnlyOn on="phone">
            <div>
              <Rows label={t('Positions')}>
                {drawn.map((row) => (
                  <li key={row.id} data-row="position">
                    <Row
                      href={deskOf(row.symbol)}
                      lead={<Coin asset={row.symbol} />}
                      name={row.name}
                      sub={
                        <>
                          {row.note}
                          <b className="hm-side">{row.side}</b> {row.size}
                        </>
                      }
                      value={row.pnl}
                      note={hidden ? undefined : (row.share ?? undefined)}
                      trend={row.trend}
                      noteTrend={row.trend}
                    />
                  </li>
                ))}
              </Rows>
            </div>
          </OnlyOn>
          <OnlyOn on="desktop">
            <div>
              <Table
                columns={columns}
                label={t('Positions')}
                rows={drawn.map((row) => ({
                  id: row.id,
                  onPress: () => navigate(deskOf(row.symbol)),
                  cells: {
                    market: (
                      <TableMark mark={<Coin asset={row.symbol} />}>
                        <a href={deskOf(row.symbol)} onClick={(event) => event.stopPropagation()}>
                          {row.name}
                        </a>
                        {row.note ? <span className="app-t3"> {row.note.replace(' · ', '')}</span> : null}
                      </TableMark>
                    ),
                    side: <b className="hm-side">{row.side}</b>,
                    size: <span className="app-num">{row.size}</span>,
                    entry: <span className="app-num">{row.entry}</span>,
                    mark: <span className="app-num">{row.mark}</span>,
                    liquidation: <Shown value={row.liquidation} hidden={hidden} slot="amount" />,
                    margin: <Shown value={row.margin} hidden={hidden} slot="amount" />,
                    pnl: (
                      <span className={`app-num${row.tone}`}>
                        {row.pnl} {hidden ? null : <span className="app-label">{row.share}</span>}
                      </span>
                    ),
                    go: (
                      <span className="app-table__go">
                        <Icon name="chev" small />
                      </span>
                    ),
                  },
                }))}
              />
            </div>
          </OnlyOn>
        </>
      )}
    </HomePanel>
  );
}

export function PositionsPreview() {
  const { t } = commandCopy.useCopy();
  return (
    <HomePanel id="home-open-title" testId="home-open" title={t('Positions')}>
      <EmptyPreview preview={<Skel rows={3} still />} words={t('Positions preview')} />
    </HomePanel>
  );
}
