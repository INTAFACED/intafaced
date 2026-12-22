import type { VenueFill } from '@intafaced/contracts/trade-venue-door';
import type { Order } from '@intafaced/exchange-contract/customer-reads';
import type { Trade } from '@intafaced/exchange-contract/schemas';
import { Fail, Icon, Note, Row, Rows, Skel, OnlyOn } from '@intafaced/ui/app';
import { CoinLink } from './parts';
import { coinCopy } from './copy';
import type { CoinAccount } from './coin-account';
import {
  add,
  Amount,
  dec,
  FILLS_PAGE,
  isClosingPerpFill,
  marketName,
  Money,
  num,
  PAR_ASSETS,
  str,
  useFills,
  useOpenOrders,
  usePreferences,
} from './deps';
import { dayAndTime } from './time';
import type { Resource } from '../../../shared/resource';

export const SHOWN = 5;

type Activity = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; fills: VenueFill[]; full: boolean };

const deskFill = (trade: Trade): VenueFill => ({
  fillId: trade.id,
  venueClientOrderId: trade.order,
  symbol: trade.symbol,
  side: trade.side,
  price: trade.price,
  amount: trade.amount,
  role: trade.takerOrMaker ?? 'taker',
  venueFee: trade.fee?.cost ?? '',
  builderFee: '0',
  feeAsset: trade.fee?.currency ?? marketName(trade.symbol).split('/')[1] ?? '',
  realisedPnl: null,
  filledAt: trade.datetime,
});

export function useActivity(asset: string, account: Resource<CoinAccount>, own: boolean): Activity {
  const onDesk = own && account.status === 'ready' && account.data.wallets === 0;
  const desk = useFills(false, onDesk);
  if (!onDesk) {
    if (account.status === 'loading') return { status: 'loading' };
    if (account.status === 'failed') return { status: 'failed' };
    return { status: 'ready', fills: account.data.fills, full: false };
  }
  if (desk.status === 'loading' || desk.status === 'empty') return { status: 'loading' };
  if (desk.status !== 'ready') return { status: 'failed' };
  const fills = desk.data
    .filter((trade) => marketName(trade.symbol).split('/').includes(asset))
    .sort((a, b) => b.timestamp - a.timestamp)
    .map(deskFill);
  return { status: 'ready', fills, full: desk.data.length >= FILLS_PAGE };
}

export type OpenOrder = {
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  price: string | null;
  amount: string;
  filled: string;
  reduceOnly: boolean;
};
export type CoinOrders = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; orders: OpenOrder[] };

export const OPEN_ORDERS_PAGE = 100;

export function deskOrders(rows: readonly Order[], asset: string): CoinOrders {
  const orders = rows
    .filter((order) => marketName(order.symbol).split('/')[0] === asset)
    .map((order) => ({
      id: order.id,
      symbol: order.symbol,
      side: order.side,
      price: order.price ?? order.stopPrice,
      amount: order.amount,
      filled: order.filled,
      reduceOnly: order.reduceOnly,
    }));
  return orders.length === 0 && rows.length >= OPEN_ORDERS_PAGE ? { status: 'failed' } : { status: 'ready', orders };
}

export function useCoinOrders(asset: string, account: Resource<CoinAccount>): CoinOrders {
  const onDesk = account.status === 'ready' && account.data.wallets === 0;
  const desk = useOpenOrders(onDesk);
  if (account.status === 'loading') return { status: 'loading' };
  if (account.status === 'failed') return { status: 'failed' };
  if (onDesk) {
    if (desk.status === 'loading') return { status: 'loading' };
    if (desk.status === 'empty') return { status: 'ready', orders: [] };
    return desk.status === 'ready' ? deskOrders(desk.data, asset) : { status: 'failed' };
  }
  if (account.data.orders === null) return { status: 'failed' };
  return {
    status: 'ready',
    orders: account.data.orders.map((order) => ({
      id: order.venueOrderId ?? order.venueClientOrderId ?? `${order.symbol}:${order.side}:${order.price}`,
      symbol: order.symbol,
      side: order.side,
      price: order.price,
      amount: order.amount,
      filled: order.filled,
      reduceOnly: order.reduceOnly,
    })),
  };
}

export function CoinActivity({ asset, name, account, own }: { asset: string; name: string; account: Resource<CoinAccount>; own: boolean }) {
  const { t } = coinCopy.useCopy();
  const all = `/money/activity?asset=${encodeURIComponent(asset)}`;
  const { hideBalances } = usePreferences();
  const activity = useActivity(asset, account, own && !hideBalances);
  return (
    <section className="app-panel coin-recent" aria-labelledby="coin-recent-title" data-testid="recent">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-recent-title" data-testid="coin-h2">
          {t('Your {name} activity', { name })}
        </h2>
        <CoinLink href={all} testId="coin-recent__all">
          <span>{t('All')}</span>
        </CoinLink>
      </div>
      {hideBalances ? (
        <Amount value="" hidden />
      ) : activity.status === 'loading' ? (
        <Skel rows={2} label={t('Your {name} activity', { name })} />
      ) : activity.status === 'failed' ? (
        <div data-state="failed">
          <Fail name={t('Couldn’t load your trades')} />
        </div>
      ) : activity.fills.length === 0 ? (
        <div data-testid="coin-recent__empty" data-state="none">
          {activity.full ? (
            <Note name={t('No latest activity', { asset, count: FILLS_PAGE })} sub={t('No latest activity body', { asset })} />
          ) : (
            <Note name={t('No activity yet', { asset })} sub={t('No activity body', { asset })} />
          )}
        </div>
      ) : (
        <Rows label={t('Your {name} activity', { name })}>
          {activity.fills.slice(0, SHOWN).map((fill) => (
            <li key={fill.fillId} data-row="fill" data-fill={fill.fillId}>
              <FillRow fill={fill} asset={asset} />
            </li>
          ))}
        </Rows>
      )}
    </section>
  );
}

function FillRow({ fill, asset }: { fill: VenueFill; asset: string }) {
  const { t } = coinCopy.useCopy();
  const { timeZone, hideBalances } = usePreferences();
  const charged = dec(fill.venueFee);
  const fee = charged === null ? null : add(charged, dec(fill.builderFee) ?? 0n);
  const result = dec(fill.realisedPnl);
  const closed = isClosingPerpFill(fill) || (result !== null && result !== 0n);
  const paid = fee === null ? null : PAR_ASSETS.has(fill.feeAsset) ? num.cents(str(-fee)) : num.coin(str(-fee));
  const value = closed
    ? result === null
      ? t('Not reported')
      : `${num.exactPrice(fill.realisedPnl)} ${fill.feeAsset}`
    : paid === null
      ? t('Not reported')
      : `${paid} ${fill.feeAsset}`;
  return (
    <Row
      lead={<Icon name="trade" small />}
      name={t(fill.side === 'buy' ? 'Bought on {market}' : 'Sold on {market}', { market: marketName(fill.symbol) })}
      sub={
        <>
          {dayAndTime(Date.parse(fill.filledAt), timeZone)}
          <OnlyOn on="desktop">
            <span>{t(', {amount} {asset} at {price}', { amount: num.coin(fill.amount), asset, price: num.price(fill.price) })}</span>
          </OnlyOn>
        </>
      }
      value={<Money value={value} hidden={hideBalances} />}
      trend={result === null || result === 0n ? undefined : result > 0n ? 'gain' : 'loss'}
      note={closed ? t('Result before fees') : t('Fee paid')}
    />
  );
}
