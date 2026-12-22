import { useState } from 'react';
import { ArrivalCard, ChipGroup, Icon, Key, Lines, Note, Panel, PanelKeys, Row, Rows } from '@intafaced/ui/app';
import { num } from '../../../data';
import { useNow } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { payCopy } from '../copy';
import { AppFailure, AppState, ExactAmount } from '../p2p-app/parts';
import type { PersonalPayApi } from '../pay-api';
import { orderHistoryCopy } from '../personal/order-history-copy';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { useOrderPages } from '../personal/order-pages';
import { useTraders } from '../personal/Trader';
import type { OrderPage, OrderTab } from '../schemas';
import { boardCopy } from './board-copy';
import { methodNames, personName, shortDay, useWindowLeft } from './parts';

type Order = OrderPage['trades'][number];

const PAGE = 20;
const RECENT = 5;
const TABS = [
  ['in_progress', 'ordersActive'],
  ['in_dispute', 'ordersDisputed'],
  ['completed', 'ordersCompleted'],
  ['cancelled', 'ordersCancelled'],
] as const;
const orderHref = (order: Order) => `/uc/order?tradeId=${encodeURIComponent(order.id)}`;
const shortDeal = (deal: string) => (deal.length > 12 ? `${deal.slice(0, 6)}…${deal.slice(-4)}` : deal);
const finished = (order: Order) => order.tab === 'completed' || order.tab === 'cancelled';

export function MyOrders({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { t } = boardCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const [tab, setTab] = useState<OrderTab>('in_progress');
  const all = useResource((signal) => pay.orderPage({ limit: PAGE }, signal), `pay:my-orders:${userId}`);
  return (
    <Panel title={payCopy.t('yourOrders')}>
      <AppState resource={all.resource} retry={all.reload}>
        {({ counts, trades }) =>
          Object.values(counts).every((count) => count === 0) ? (
            <Note center tight name={t('noOrders')} />
          ) : (
            <>
              <div className="app-filters" data-testid="order-filters">
                <ChipGroup
                  scroll
                  label={depth.t('ordersFilterLabel')}
                  options={TABS.map(([id, label]) => ({ id, label: depth.t(label), count: num.count(counts[id]) }))}
                  chosen={tab}
                  onChoose={setTab}
                />
              </div>
              <TabOrders key={tab} pay={pay} userId={userId} tab={tab} recent={trades.filter(finished).slice(0, RECENT)} />
            </>
          )
        }
      </AppState>
    </Panel>
  );
}

function TabOrders({ pay, userId, tab, recent }: { pay: PersonalPayApi; userId: string | null; tab: OrderTab; recent: Order[] }) {
  const first = useResource((signal) => pay.orderPage({ limit: PAGE, tab }, signal), `pay:my-orders:${userId}:${tab}`);
  return (
    <AppState resource={first.resource} retry={first.reload}>
      {(page) => <OrderRows pay={pay} userId={userId} first={page} tab={tab} recent={recent} />}
    </AppState>
  );
}

function OrderRows({
  pay,
  userId,
  first,
  tab,
  recent,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  first: OrderPage;
  tab: OrderTab;
  recent: Order[];
}) {
  const history = orderHistoryCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const { t } = boardCopy.useCopy();
  const { rows, older, loading, failure, more } = useOrderPages(pay, first, { limit: PAGE, tab });
  const open = tab === 'in_progress' || tab === 'in_dispute' ? rows : [];
  const listed = open === rows ? (tab === 'in_progress' ? recent : []) : rows;
  const otherOf = (order: Order) => (order.buyerId === userId ? order.sellerId : order.buyerId);
  const people = useTraders(pay, [...open, ...listed].map(otherOf));
  const nameOf = (order: Order) => personName(people[otherOf(order).toLowerCase()]);
  return (
    <>
      {open.map((order) => (
        <OpenOrder key={order.id} pay={pay} order={order} buying={order.buyerId === userId} person={nameOf(order)} />
      ))}
      {listed.length && open.length > 0 ? <h3 className="app-p2p-past">{t('pastOrders')}</h3> : null}
      {listed.length ? (
        <Rows label={open.length > 0 ? t('pastOrders') : payCopy.t('yourP2pOrders')}>
          {listed.map((order) => (
            <li key={order.id} data-order={order.id}>
              <FinishedOrder order={order} buying={order.buyerId === userId} person={nameOf(order)} />
            </li>
          ))}
        </Rows>
      ) : open.length === 0 ? (
        <Note center tight name={depth.t('ordersNone')} />
      ) : null}
      {failure ? <AppFailure result={failure} retry={older} /> : null}
      {more ? (
        <PanelKeys>
          <Key variant="line" onClick={older} disabled={loading}>
            {loading ? history.t('loadingOlder') : history.t('loadOlder')}
          </Key>
        </PanelKeys>
      ) : null}
    </>
  );
}

function OpenOrder({ pay, order, buying, person }: { pay: PersonalPayApi; order: Order; buying: boolean; person: string | null }) {
  const { t } = boardCopy.useCopy();
  const history = orderHistoryCopy.useCopy();
  const leftOf = useWindowLeft();
  const methods = useResource((signal) => pay.methods(signal), 'pay:registered-methods');
  const now = useNow(order.deadlineAt ? 1_000 : null);
  const name = person ?? t(buying ? 'theSeller' : 'theBuyer');
  const held = order.status === 'escrowed';
  const paid = order.status === 'fiat_sent';
  const left = order.deadlineAt ? Date.parse(order.deadlineAt) - now : null;
  const method = (methods.resource.status === 'ready' ? methodNames(methods.resource.data).get(order.method) : undefined) ?? order.method;
  const label = paid
    ? t(buying ? 'orderPaidWaiting' : 'orderReleaseNow', { name })
    : held
      ? t(buying ? 'orderPayNow' : 'orderWaitPay', { name })
      : history.t(order.displayStatus);
  const stays = held || paid ? (buying ? t('orderStays', { name }) : t('orderStaysYou')) : null;
  const ends =
    left === null || !(held || paid)
      ? null
      : left <= 0
        ? t('windowEnded')
        : t(paid ? 'releaseLeft' : 'paymentLeft', { left: leftOf(left) });
  const escrow = t(order.escrowKind === 'contract' ? 'contractEscrow' : 'ledgerEscrow');
  const deal = order.contract?.dealId;
  return (
    <a className="app-p2p-open" href={orderHref(order)} data-order={order.id}>
      <ArrivalCard
        inPanel
        label={label}
        title={<ExactAmount value={order.amount} unit={order.asset} />}
        sub={[stays, ends].filter(Boolean).join(' ') || undefined}
        stages={[
          { label: t('stepPlaced'), state: held || paid ? 'done' : 'now' },
          { label: t(buying ? 'stepYouPaid' : 'stepPaid'), state: paid ? 'done' : held ? 'now' : 'next' },
          { label: t('stepReleased'), state: paid ? 'now' : 'next' },
        ]}
      />
      <Lines
        lines={[
          {
            label: t(!buying ? 'lineYouReceive' : paid ? 'lineYouPaid' : 'lineToPay'),
            value: (
              <span>
                <ExactAmount value={order.fiatAmount} unit={order.fiatCurrency} show={num.exact} />, {method}
              </span>
            ),
          },
          {
            label: t('escrow'),
            value: deal ? (
              <span>
                {t('lineDeal', { escrow, deal: '' })}
                <span className="app-mono">{shortDeal(deal)}</span>
              </span>
            ) : (
              escrow
            ),
          },
          { label: t('lineOrder'), value: <span className="app-mono">{order.id.slice(0, 8)}</span> },
        ]}
      />
    </a>
  );
}

function FinishedOrder({ order, buying, person }: { order: Order; buying: boolean; person: string | null }) {
  const { t } = boardCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const done = order.tab === 'completed';
  const how = done
    ? t(order.escrowKind === 'contract' ? 'contractEscrow' : 'ledgerEscrow')
    : order.displayStatus === 'cancelled_by_timeout'
      ? t('expired')
      : null;
  return (
    <Row
      href={orderHref(order)}
      lead={<Icon name={done ? 'check' : 'close'} small />}
      name={t(buying ? 'boughtFrom' : 'soldTo', {
        amount: num.exact(order.amount),
        asset: order.asset,
        name: person ?? t(buying ? 'theSeller' : 'theBuyer'),
      })}
      sub={[shortDay(order.createdAt), how].filter(Boolean).join(' · ')}
      trailing={
        <span className="app-row__end">
          <span className="app-row__note app-t2" data-status={done ? 'done' : 'failed'}>
            {depth.t(done ? 'ordersCompleted' : 'ordersCancelled')}
          </span>
          {done ? <span className="app-row__note app-t1">{t('receipt')}</span> : null}
        </span>
      }
    />
  );
}
