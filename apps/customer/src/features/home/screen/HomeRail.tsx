import { useRef } from 'react';
import { DESK_PATH } from '../../../app/way-in';
import { useCommandValue } from '../../../shared/command-values';
import { Coin, Door, EmptyPreview, Fail, Icon, Note, OnlyOn, Row, Rows, Skel, Table, TableMark, type TableColumn } from '@intafaced/ui/app';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { useSession } from '../../session';
import { venueApi } from '../../trade';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { navigate } from '../../../app/location';
import { commandCopy } from './command-copy';
import { tradingAccounts } from './trading-accounts';
import { dec, decOrNull, isHiddenPath, marketCoin, marketName, num, ratio, sharedNames, venueNote, type Decimal } from './deps';
import { useLaunchVenue } from './HomeStanding';
import { HomePanel, Shown, moveText, sumOf, trendOf } from './app-parts';

type Open = { positions: VenuePosition[]; wallets: number };

function useOpenPositionsRead(): Resource<Open> {
  const { api, userId } = useSession();
  return useResource(async (signal): Promise<ApiResult<Open>> => {
    if (!userId) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    const accounts = await tradingAccounts(api, signal);
    if (!accounts.ok) return accounts;
    const { owners, ownUnread } = accounts.data;
    if (owners.length === 0 && ownUnread) return authoredRefusal('error', { key: 'loadFailed' });
    const venue = venueApi(api);
    const reads = await Promise.all(owners.map((owner) => venue.positions(owner, signal)));
    if (reads.some((read) => !read.ok)) return authoredRefusal('error', { key: 'loadFailed' });
    return { ok: true, data: { positions: reads.flatMap((read) => (read.ok ? read.data.value : [])), wallets: owners.length } };
  }, `home-open:${userId}`).resource;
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

type Column = 'market' | 'side' | 'size' | 'entry' | 'mark' | 'pnl' | 'go';

export function OpenPositions({
  hidden,
  restore,
  onVisit,
}: {
  hidden: boolean;
  restore?: string | undefined;
  onVisit?: (position: string) => void;
}) {
  const returning = useRef(restore);
  const focusPosition = (link: HTMLAnchorElement | null) => {
    if (!link || link.closest('[data-inactive], [hidden], [inert]')) return;
    returning.current = undefined;
    if (document.activeElement === document.body || document.activeElement === document.getElementById('main')) link.focus();
  };
  const { t } = commandCopy.useCopy();
  const open = useOpenPositionsRead();
  const positions = open.status === 'ready' ? open.data.positions : [];
  const total = positions.length > 0 ? sumOf(positions.map((position) => position.unrealisedPnl)) : null;
  useCommandValue('pnl', hidden ? null : total);
  const columns: TableColumn<Column>[] = [
    { id: 'market', label: t('Market'), start: true },
    { id: 'side', label: t('Side') },
    { id: 'size', label: t('Size') },
    { id: 'entry', label: t('Entry') },
    { id: 'mark', label: t('Mark') },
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
      entry: num.price(position.entryPrice),
      mark: num.price(position.markPrice),
    };
  });
  return (
    <HomePanel
      id="home-open-title"
      testId="home-open"
      title={t('Positions')}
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
                      lead={<Coin asset={marketCoin(row.symbol)} />}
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
                  onPress: () => {
                    onVisit?.(row.symbol);
                    navigate(deskOf(row.symbol));
                  },
                  cells: {
                    market: (
                      <TableMark mark={<Coin asset={marketCoin(row.symbol)} />}>
                        <a
                          href={deskOf(row.symbol)}
                          ref={returning.current === row.symbol ? focusPosition : undefined}
                          onClick={(event) => {
                            event.stopPropagation();
                            onVisit?.(row.symbol);
                          }}
                        >
                          {row.name}
                        </a>
                        {row.note ? <span className="app-t3"> {row.note.replace(' · ', '')}</span> : null}
                      </TableMark>
                    ),
                    side: (
                      <b className="hm-side">
                        <Shown value={row.side} hidden={hidden} slot="amount" />
                      </b>
                    ),
                    size: <span className="app-num">{row.size}</span>,
                    entry: (
                      <span className="app-num">
                        <Shown value={row.entry} hidden={hidden} slot="amount" />
                      </span>
                    ),
                    mark: <span className="app-num">{row.mark}</span>,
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
