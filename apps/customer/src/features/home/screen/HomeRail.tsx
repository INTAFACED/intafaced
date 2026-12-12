import { Door, EmptyPreview, Fail, Note, Row, Rows, Skel } from '@intafaced/ui/app';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { VenueOrder, VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { useSession } from '../../session';
import { orderPrice, venueApi } from '../../trade';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { commandCopy } from './command-copy';
import { tradingAccounts } from './trading-accounts';
import { dec, fmtAmount, fmtUsd, isHiddenPath, str } from './deps';
import { HomePanel, Shown } from './app-parts';
import { localeNumber } from '@intafaced/i18n/display';

type Open = { positions: VenuePosition[]; orders: VenueOrder[]; wallets: number };

function useOpenPositionsRead(): Resource<Open> {
  const { api, userId } = useSession();
  return useResource(async (signal): Promise<ApiResult<Open>> => {
    if (!userId) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    const accounts = await tradingAccounts(api, signal);
    if (!accounts.ok) return accounts;
    const { owners, ownUnread } = accounts.data;
    if (owners.length === 0 && ownUnread) return authoredRefusal('error', { key: 'loadFailed' });
    const venue = venueApi(api);
    const reads = await Promise.all(
      owners.map(async (owner) => {
        const [positions, orders] = await Promise.all([venue.positions(owner, signal), venue.openOrders(owner, signal)]);
        return positions.ok && orders.ok ? { positions: positions.data.value, orders: orders.data.value } : null;
      }),
    );
    if (reads.some((read) => read === null)) return authoredRefusal('error', { key: 'loadFailed' });
    return {
      ok: true,
      data: {
        positions: reads.flatMap((read) => read?.positions ?? []),
        orders: reads.flatMap((read) => read?.orders ?? []),
        wallets: owners.length,
      },
    };
  }, `home-open:${userId}`).resource;
}

const valueOf = (position: VenuePosition) => {
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  return size === null || mark === null ? null : str((size * mark) / 10n ** 18n);
};
const times = (bps: number) => `${localeNumber(bps / 10_000, { maximumFractionDigits: 2 }, 'en-US')}x`;
const signedUsd = (value: string) => fmtUsd(value, { showPlus: true });

const DESK = '/trade/positions';

export function OpenPositions({ hidden }: { hidden: boolean }) {
  const { t } = commandCopy.useCopy();
  const open = useOpenPositionsRead();
  const count = open.status === 'ready' ? open.data.positions.length + open.data.orders.length : 0;
  return (
    <HomePanel
      id="home-open-title"
      testId="home-open"
      title={t('Positions')}
      count={count > 0 ? t('{count} open', { count: String(count) }) : undefined}
      action={isHiddenPath(DESK) ? undefined : <Door href={DESK}>{t('Open the desk')}</Door>}
    >
      {open.status === 'loading' ? (
        <Skel rows={2} label={t('Positions')} />
      ) : open.status === 'failed' ? (
        <div data-state="failed">
          <Fail name={t('Open unread')} />
        </div>
      ) : open.data.wallets === 0 ? (
        <div data-state="no-wallet">
          <Note name={t('Open no wallet')} />
        </div>
      ) : count === 0 ? (
        <div data-state="none">
          <Note name={t('Open none')} />
        </div>
      ) : (
        <Rows label={t('Positions')}>
          {open.data.positions.map((position) => (
            <li key={`p:${position.symbol}:${position.side}`} data-row="position">
              <Row
                lead={position.symbol.slice(0, 1)}
                name={position.symbol}
                sub={
                  <>
                    {t(position.side === 'long' ? 'Long {times}' : 'Short {times}', { times: times(position.leverageBps) })}
                    {' · '}
                    <Shown value={fmtUsd(valueOf(position))} hidden={hidden} slot="amount" />
                  </>
                }
                value={<Shown value={signedUsd(position.unrealisedPnl)} hidden={hidden} slot="amount" />}
                trend={hidden ? 'flat' : position.unrealisedPnl.startsWith('-') ? 'loss' : 'gain'}
              />
            </li>
          ))}
          {open.data.orders.map((order, index) => (
            <li key={`o:${order.venueOrderId ?? order.venueClientOrderId ?? index}`} data-row="order">
              <Row
                lead={order.symbol.slice(0, 1)}
                name={order.symbol}
                sub={t(order.side === 'buy' ? 'Order buy {amount} at {price}' : 'Order sell {amount} at {price}', {
                  amount: hidden ? HIDDEN_MASK : fmtAmount(order.remaining),
                  price: hidden ? HIDDEN_MASK : fmtUsd(orderPrice(order)),
                })}
                note={t('Order open')}
              />
            </li>
          ))}
        </Rows>
      )}
    </HomePanel>
  );
}

export function PositionsPreview() {
  const { t } = commandCopy.useCopy();
  return (
    <HomePanel id="home-open-title" testId="home-open" title={t('Positions')}>
      <EmptyPreview preview={<Skel rows={3} label={t('Positions')} />} words={t('Positions preview')} />
    </HomePanel>
  );
}
