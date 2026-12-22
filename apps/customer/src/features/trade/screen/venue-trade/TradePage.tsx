import { DESK_PATH } from '../../../../app/way-in';
import { isHiddenPath } from '../../../../app/feature-registry';
import { useMemo, useState, type ReactNode } from 'react';
import {
  Coin,
  Col,
  ErrLine,
  Icon,
  Key,
  Note,
  OnlyOn,
  PageHead,
  Panel,
  PanelLink,
  PLine,
  Row,
  Rows,
  StatusWord,
  Table,
  TableMark,
  TextKey,
} from '@intafaced/ui/app';
import { marketName, num, useVenueTickers } from '../../../../data';
import { usePolled } from '../../../protocol';
import { useAccountMode } from '../../account/AccountMode';
import type { VenueBalance, VenueOrder, VenueUp } from '../../venue-api';
import type { Conversion, ConvertPair } from '../../venue-convert-api';
import { heldKeys, orderPrice, useVenueAccount, useVenueActions, useVenueApi, word, type ActionResult } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { entryKindOf } from '../../venue/waiting-entry';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { useConvertApi } from '../convert/venue-conversion';
import { sendOneCancel } from '../futures/cancel-one';
import { useOrderDrop } from '../futures/order-drop';
import type { CancelTerms } from '../futures/stop-cover';
import { useOwnFigures, type OwnFigure } from '../own-figures';
import { DrawnIcon, SheetLines, SheetState } from '../sheet-parts';
import { coinNameOf, venueTradeCopy, type TradeCopy } from './copy';
import { Grey, inUnit, pairName, useStamp } from './figures';
import { cents, freeOf, inOrder, PAY, PERP_CASH, units } from './math';
import { ACTIVITY_HREF, LinkedLegs } from './steps';
import { futuresFree } from './use-move-to-spot';
import { formatAmount } from '../../../../shared/money';

export const POLL_MS = 5_000;
const ORDERS_SHOWN = 8;
const CONVERSIONS_SHOWN = 8;
export const THIRTY_DAYS_MS = 30 * 24 * 3_600_000;
export const isOpen = (o: VenueOrder) => o.status === 'open' || o.status === 'partially_filled';

type Placed = { order: VenueOrder; placedAt: string | null };

export function TradeHead({ status }: { status: VenueUp | null }) {
  const { t } = venueTradeCopy.useCopy();
  return <PageHead title={t('Trade')} words={t('Page words')} aside={status ? t('Prices live') : undefined} />;
}

export function NothingYet({ onOpen }: { onOpen: () => void }) {
  const { t } = venueTradeCopy.useCopy();
  return (
    <>
      <Col on="phone">
        <p className="app-lede">{t('Page words short')}</p>
      </Col>
      <Col>
        <Panel label={t('Your orders')} testId="trade-empty">
          <Note center disc="trade" name={t('No orders')} sub={t('Nothing made')} keys={<OpenKey onOpen={onOpen} />} />
        </Panel>
      </Col>
    </>
  );
}

function OpenKey({ onOpen }: { onOpen: () => void }) {
  const { t } = venueTradeCopy.useCopy();
  return (
    <Key variant="lime" data-testid="trade-open" onClick={onOpen}>
      <DrawnIcon name="swap" />
      {t('Buy, sell or convert')}
    </Key>
  );
}

export function TradePage({
  owner,
  status,
  pairs,
  onOpen,
}: {
  owner: string;
  status: VenueUp;
  pairs: readonly ConvertPair[];
  onOpen: (coin?: string) => void;
}) {
  const { t } = venueTradeCopy.useCopy();
  const convert = useConvertApi();
  const venue = useVenueApi();
  const account = useVenueAccount(owner);
  const placed = usePolled((signal) => venue.orderHistory(owner, { limit: '20' }, signal), `trade-orders:${owner}`, POLL_MS);
  const history = usePolled((signal) => convert.history(owner, signal), `trade-conversions:${owner}`, POLL_MS);
  const cancel = useCancel(owner, status, () => {
    account.openOrders.reload();
    placed.reload();
    history.reload();
  });
  const open = account.openOrders.data?.value ?? null;
  const orders = useMemo(() => merged(open, placed.data?.orders ?? null), [open, placed.data]);
  const conversions = history.data?.conversions ?? null;
  if (orders?.length === 0 && conversions?.length === 0) return <NothingYet onOpen={() => onOpen()} />;
  return (
    <>
      <Col on="phone">
        <div className="app-phead">
          <p className="app-lede">{t('Page words short')}</p>
          <OpenKey onOpen={() => onOpen()} />
        </div>
      </Col>
      <Col span={8} stack="col">
        <Panel
          title={t('Your orders')}
          count={t('Open first')}
          action={<PanelLink href={ACTIVITY_HREF}>{t('Open in Activity')}</PanelLink>}
          label={t('Your orders')}
          testId="trade-orders"
        >
          <Listed
            rows={orders}
            failed={placed.failure !== null || account.openOrders.failure !== null}
            label={t('Your orders')}
            unread={t('Orders unread')}
            onRetry={() => {
              placed.reload();
              account.openOrders.reload();
            }}
            none={t('Orders show here')}
          >
            {(rows) => <Orders rows={rows} cancel={cancel} />}
          </Listed>
          {cancel.said ? <PLine>{cancel.said}</PLine> : null}
          {cancel.review}
        </Panel>
        <OnlyOn on="desktop">
          <div>
            <Prices pairs={pairs} balances={account.balances.data?.value ?? null} onOpen={onOpen} />
          </div>
        </OnlyOn>
      </Col>
      <Col span={4} stack="col">
        <OnlyOn on="desktop">
          <div>
            <Panel label={t('Buy, sell or convert')}>
              <Row
                size="card"
                lead={<DrawnIcon name="swap" />}
                name={t('Buy, sell or convert')}
                sub={t('One sheet', { asset: PAY })}
                trailing={
                  <Key variant="grey" data-testid="trade-open-card" onClick={() => onOpen()}>
                    {t('Open')}
                  </Key>
                }
              />
            </Panel>
          </div>
        </OnlyOn>
        <OnlyOn on="desktop">
          <div>
            <TradingAccount owner={owner} account={account} />
          </div>
        </OnlyOn>
        <Conversions read={history} rows={conversions} />
        <Waiting rows={conversions} open={open} pairs={pairs} cancel={cancel} />
        {!isHiddenPath(DESK_PATH) && (
          <Panel label={t('More order types')}>
            <Row
              size="one"
              lead={<Icon name="desk" />}
              name={t('More order types')}
              trailing={<span className="app-door">{t('Open the desk')}</span>}
              href={DESK_PATH}
              chevron
            />
          </Panel>
        )}
      </Col>
    </>
  );
}

const idOf = (o: VenueOrder): string => o.venueClientOrderId ?? o.venueOrderId ?? `${o.symbol}:${o.price}`;

export function merged(open: readonly VenueOrder[] | null, placed: readonly Placed[] | null): Placed[] | null {
  if (open === null || placed === null) return null;
  const known = new Set(placed.map((r) => idOf(r.order)));
  const all = [...open.filter((o) => !known.has(idOf(o))).map((order): Placed => ({ order, placedAt: null })), ...placed];
  const at = (r: Placed) => (r.placedAt === null ? Number.MAX_SAFE_INTEGER : Date.parse(r.placedAt));
  return all.sort((a, b) => Number(isOpen(b.order)) - Number(isOpen(a.order)) || at(b) - at(a)).slice(0, ORDERS_SHOWN);
}

type Named = Pick<VenueOrder, 'symbol' | 'venueClientOrderId'>;
export type Cancel = {
  can: (id: string | null) => boolean;
  press: (order: Named, row: VenueOrder | null) => void;
  busy: string | null;
  said: string | null;
  review: ReactNode;
};

export function useCancel(owner: string, status: VenueUp, onDone: () => void): Cancel {
  const { t } = venueTradeCopy.useCopy();
  const { run } = useVenueActions(owner);
  const held = useMemo(() => heldKeys(owner), [owner]);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const cancelsPerAction = status.cancelsPerAction ?? 0;
  const words = (result: ActionResult): string =>
    result.kind === 'outcome'
      ? result.outcome.accepted
        ? t('Order cancelled')
        : t('Cancel refused', { detail: result.outcome.refusal.detail })
      : result.kind === 'unknown'
        ? t('Cancel unconfirmed')
        : result.kind === 'rejected'
          ? t('Cancel declined')
          : result.kind === 'waiting'
            ? t('Move waiting')
            : t('Cancel refused', { detail: result.message });
  async function send(order: Named, terms: CancelTerms) {
    setBusy(order.venueClientOrderId);
    const key = held.get(order.venueClientOrderId ?? '');
    const answer = await sendOneCancel({ run, owner, order, key, cancelsPerAction, terms });
    setBusy(null);
    if (answer) setSaid(words(answer));
    onDone();
  }
  const drop = useOrderDrop({ owner, send });
  return {
    busy,
    said,
    can: (id) => id !== null && (cancelsPerAction >= 1 || held.get(id) !== undefined),
    press: (order, row) => {
      if (busy) return;
      setSaid(null);
      if (row) drop.cancel(row);
      else void send(order, {});
    },
    review: drop.review,
  };
}

export function Listed<R>({
  rows,
  failed,
  label,
  unread,
  onRetry,
  none,
  children,
}: {
  rows: readonly R[] | null;
  failed: boolean;
  label: string;
  unread: string;
  onRetry: () => void;
  none: string;
  children: (rows: readonly R[]) => ReactNode;
}) {
  const { t } = venueTradeCopy.useCopy();
  if (rows === null)
    return failed ? (
      <ErrLine
        action={
          <Key variant="quiet" onClick={onRetry}>
            {t('Try again')}
          </Key>
        }
      >
        {unread}
      </ErrLine>
    ) : (
      <SheetState kind="loading" rows={2} label={label} />
    );
  return rows.length === 0 ? <PLine>{none}</PLine> : <>{children(rows)}</>;
}

function amountWords(o: VenueOrder, t: TradeCopy, own: OwnFigure): string {
  const amount = `${own(num.exact(o.amount))} ${marketName(o.symbol.split('-')[0] ?? o.symbol)}`;
  const priced = o.trigger != null || (o.type !== 'market' && o.timeInForce !== 'IOC');
  return priced ? t('{amount} at {price}', { amount, price: num.exactPrice(orderPrice(o)) }) : amount;
}

export function Orders({ rows, cancel }: { rows: readonly Placed[]; cancel: Cancel }) {
  const { t } = venueTradeCopy.useCopy();
  const { own } = useOwnFigures();
  const v = venueCopy.useCopy().t;
  const time = useStamp();
  const side = (o: VenueOrder) => (o.side === 'buy' ? t('Buy') : t('Sell'));
  const trigger = (o: VenueOrder) => (o.trigger ? word(v, 'type', entryKindOf(o) ?? o.trigger.role) : null);
  const named = (o: VenueOrder) => (entryKindOf(o) ? `${side(o)} · ${trigger(o)}` : (trigger(o) ?? side(o)));
  const key = (o: VenueOrder) => {
    if (!isOpen(o) || !cancel.can(o.venueClientOrderId)) return null;
    const kind = entryKindOf(o) ? null : trigger(o);
    const label = kind ? t('Cancel exit', { kind }) : t('Cancel order');
    return <CancelKey cancel={cancel} order={o} row={o} label={label} named={kind ? `${label}, ${marketName(o.symbol)}` : undefined} />;
  };
  return (
    <>
      <OnlyOn on="phone">
        <div>
          <Rows label={t('Your orders')}>
            {rows.map(({ order: o, placedAt }) => {
              const press = key(o);
              return (
                <li key={idOf(o)}>
                  <Row
                    lead={<Icon name={o.side === 'buy' ? 'deposit' : 'withdraw'} />}
                    name={`${named(o)} ${amountWords(o, t, own)}`}
                    sub={placedAt ? `${pairName(o.symbol)} · ${time(placedAt)}` : pairName(o.symbol)}
                    note={press ? undefined : <Grey>{word(v, 'status', o.status)}</Grey>}
                    trailing={press ?? undefined}
                  />
                </li>
              );
            })}
          </Rows>
        </div>
      </OnlyOn>
      <OnlyOn on="desktop">
        <div>
          <Table
            label={t('Your orders')}
            columns={[
              { id: 'time', label: t('Time'), start: true },
              { id: 'market', label: t('Market'), start: true },
              { id: 'side', label: t('Side'), start: true },
              { id: 'amount', label: t('Amount') },
              { id: 'filled', label: t('Filled') },
              { id: 'status', label: t('Status') },
              { id: 'cancel', label: '' },
            ]}
            rows={rows.map(({ order: o, placedAt }) => ({
              id: idOf(o),
              cells: {
                time: placedAt ? <span className="app-t2">{time(placedAt)}</span> : '—',
                market: <TableMark mark={<Coin asset={o.symbol.split('-')[0] ?? o.symbol} />}>{pairName(o.symbol)}</TableMark>,
                side: o.trigger ? `${side(o)} · ${trigger(o)}` : side(o),
                amount: <span className="app-num">{amountWords(o, t, own)}</span>,
                filled: <span className="app-num">{own(num.exact(o.filled))}</span>,
                status: isOpen(o) ? (
                  <StatusWord tone="live">{word(v, 'status', o.status)}</StatusWord>
                ) : (
                  <span className="app-t2">{word(v, 'status', o.status)}</span>
                ),
                cancel: key(o),
              },
            }))}
          />
        </div>
      </OnlyOn>
    </>
  );
}

export function CancelKey({
  cancel,
  order,
  row,
  label,
  named,
}: {
  cancel: Cancel;
  order: Pick<VenueOrder, 'symbol' | 'side' | 'venueClientOrderId'>;
  row: VenueOrder | null;
  label: string;
  named?: string;
}) {
  const { t } = venueTradeCopy.useCopy();
  const id = order.venueClientOrderId;
  if (!id) return null;
  return (
    <TextKey
      disabled={cancel.busy !== null}
      label={named ?? t('Cancel named', { side: order.side === 'buy' ? t('Buy') : t('Sell'), market: marketName(order.symbol) })}
      onPress={() => cancel.press(order, row)}
    >
      {cancel.busy === id ? t('Cancelling') : label}
    </TextKey>
  );
}

function Prices({
  pairs,
  balances,
  onOpen,
}: {
  pairs: readonly ConvertPair[];
  balances: readonly VenueBalance[] | null;
  onOpen: (coin: string) => void;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { hidden, own } = useOwnFigures();
  const tickers = useVenueTickers();
  const rows = tickers.status === 'ready' ? tickers.data.value : null;
  const listed = pairs.filter((p) => p.quote === PAY);
  const coins = inOrder(listed.map((p) => p.base));
  if (coins.length === 0) return null;
  return (
    <Panel
      title={t('Prices')}
      count={t('Against USDC', { asset: PAY })}
      action={<span className="app-label app-t3">{t('Day change')}</span>}
      label={t('Prices')}
      testId="trade-prices"
    >
      <Table
        label={t('Prices')}
        columns={[
          { id: 'coin', label: t('Coin'), start: true },
          { id: 'price', label: t('Price, USDC', { asset: PAY }) },
          { id: 'change', label: t('24 h') },
          { id: 'have', label: t('You have') },
          { id: 'go', label: '' },
        ]}
        rows={coins.map((base) => {
          const ticker = rows?.[listed.find((p) => p.base === base)?.symbol ?? ''];
          const price = ticker?.last ?? ticker?.mark ?? null;
          const change = ticker?.changePct ?? null;
          const name = coinNameOf(base, t);
          const held = balances?.find((b) => b.asset === base)?.total ?? null;
          return {
            id: base,
            cells: {
              coin: (
                <TableMark mark={<Coin asset={base} />}>
                  {name ?? marketName(base)} {name ? <span className="app-t2">{marketName(base)}</span> : null}
                </TableMark>
              ),
              price: <span className="app-num">{price === null ? '—' : num.price(price)}</span>,
              change: (() => {
                const trend = num.trend(change);
                return (
                  <span className={`app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
                    {change === null ? '—' : num.percent(change)}
                  </span>
                );
              })(),
              have: (
                <span className="app-num app-t2" data-testid="trade-have" data-asset={base} data-total={hidden ? undefined : (held ?? '')}>
                  {balances === null ? '—' : own(held === null || units(held) === 0n ? t('None') : `${num.coin(held)} ${marketName(base)}`)}
                </span>
              ),
              go: <TextKey onPress={() => onOpen(base)}>{t('Buy or sell')}</TextKey>,
            },
          };
        })}
      />
    </Panel>
  );
}

export const sum = (...values: (string | null | undefined)[]): string =>
  formatAmount(values.reduce((all, v) => all + (units(v) ?? 0n), 0n));

function TradingAccount({ owner, account }: { owner: string; account: ReturnType<typeof useVenueAccount> }) {
  const { t } = venueTradeCopy.useCopy();
  const { own } = useOwnFigures();
  const mode = useAccountMode(owner);
  const held = account.balances.failure ? null : (account.balances.data?.value ?? null);
  const spotFree = freeOf(held, PAY);
  const futures = futuresFree(mode, held);
  const spot = held?.find((b) => b.asset === PAY) ?? null;
  const perps =
    (mode.state === 'known' ? mode.read.perps : null)?.find((b) => b.asset === PAY) ?? held?.find((b) => b.asset === PERP_CASH) ?? null;
  return (
    <section className="app-panel" aria-label={t('Trading account')} data-testid="trade-account">
      <a className="app-panel__head" href="/money" aria-label={t('Open Money')}>
        <h2 className="app-head">
          {t('Trading account')}
          <span className="app-panel__count">{PAY}</span>
        </h2>
        <Icon name="chev" small />
      </a>
      {held === null ? (
        account.balances.failure ? (
          <ErrLine
            action={
              <Key variant="quiet" onClick={account.balances.reload}>
                {t('Try again')}
              </Key>
            }
          >
            {t('Balances unread')}
          </ErrLine>
        ) : (
          <SheetState kind="loading" rows={2} label={t('Trading account')} />
        )
      ) : (
        <SheetLines
          lines={[
            { label: t('Spot available'), value: own(cents(spotFree)), line: 'spot-free' },
            ...(futures === null
              ? []
              : [
                  { label: t('Futures available'), value: own(cents(futures)), line: 'futures-free' },
                  { label: t('Available to trade'), value: own(cents(sum(spotFree, futures))), line: 'free' },
                ]),
            {
              label: t('Set aside'),
              value: own(cents(sum(spot?.lockedBy?.inOrders ?? spot?.locked, perps?.lockedBy?.inOrders))),
              line: 'locked',
            },
          ]}
        />
      )}
    </section>
  );
}

function Conversions({ read, rows }: { read: { failure: unknown; reload: () => void }; rows: readonly Conversion[] | null }) {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const { own } = useOwnFigures();
  const time = useStamp();
  const [since] = useState(() => Date.now() - THIRTY_DAYS_MS);
  const recent =
    rows?.filter((c) => c.state !== 'resting' && Date.parse(c.filledAt ?? c.acceptedAt) >= since).slice(0, CONVERSIONS_SHOWN) ?? null;
  return (
    <Panel title={t('Recent conversions')} count={t('Last 30 days')} label={t('Recent conversions')} testId="cvt-recent">
      <Listed
        rows={recent}
        failed={read.failure !== null}
        label={t('Recent conversions')}
        unread={vt('Recent unread')}
        onRetry={read.reload}
        none={t('No conversions')}
      >
        {(shown) => (
          <Rows label={t('Recent conversions')}>
            {shown.map((c) => (
              <li
                key={c.actionKey}
                data-testid="cvt-recent-row"
                data-key={c.actionKey}
                data-client-id={c.venueClientOrderId ?? ''}
                data-state={c.state}
              >
                <Row
                  lead={<DrawnIcon name="swap" />}
                  name={
                    <>
                      {t('You paid')} <span data-cell="paid">{inUnit(c.paid.amount, c.paid.asset, own)}</span>
                    </>
                  }
                  sub={<span data-cell="time">{time(c.filledAt ?? c.acceptedAt)}</span>}
                  value={<span data-cell="received">{inUnit(c.received.amount, c.received.asset, own)}</span>}
                  note={<Grey>{vt(`state_${c.state}` as 'state_filled')}</Grey>}
                  href={ACTIVITY_HREF}
                />
                {c.legs ? <LinkedLegs own={own} legs={c.legs} testId="cvt-recent-legs" /> : null}
              </li>
            ))}
          </Rows>
        )}
      </Listed>
    </Panel>
  );
}

function Waiting({
  rows,
  open,
  pairs,
  cancel,
}: {
  rows: readonly Conversion[] | null;
  open: readonly VenueOrder[] | null;
  pairs: readonly ConvertPair[];
  cancel: Cancel;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { own } = useOwnFigures();
  const tickers = useVenueTickers();
  const now = (symbol: string) => {
    const ticker = tickers.status === 'ready' ? tickers.data.value[symbol] : undefined;
    return ticker?.last ?? ticker?.mark ?? null;
  };
  const resting = rows?.filter((c) => c.state === 'resting') ?? null;
  return (
    <Panel title={t('Waiting limit converts')} label={t('Waiting limit converts')} testId="cvt-waiting">
      {resting === null ? (
        <SheetState kind="loading" rows={1} label={t('Waiting limit converts')} />
      ) : resting.length === 0 ? (
        <PLine>{t('No limit converts')}</PLine>
      ) : (
        <Rows label={t('Waiting limit converts')}>
          {resting.map((c) => {
            const order = open?.find((o) => o.venueClientOrderId !== null && o.venueClientOrderId === c.venueClientOrderId) ?? null;
            const base = marketName(c.side === 'buy' ? c.to : c.from);
            const said = {
              base,
              sign: c.side === 'buy' ? '≤' : '≥',
              price: num.exactPrice(c.limitPrice),
            };
            const live = now(pairs.find((p) => p.symbol === c.market)?.symbol ?? c.market);
            const held = order ? inUnit(order.locked, order.lockedAsset, own) : null;
            return (
              <li key={c.actionKey} data-testid="cvt-waiting-row" data-client-id={c.venueClientOrderId ?? ''}>
                <Row
                  lead={<Icon name="clock" />}
                  name={t('Convert {amount} to {to}', { amount: held ?? marketName(c.from), to: marketName(c.to) })}
                  sub={live === null ? t('Waits for {price}', said) : t('Waits for now', { ...said, now: num.price(live) })}
                  trailing={
                    cancel.can(c.venueClientOrderId) ? (
                      <CancelKey
                        cancel={cancel}
                        order={{ symbol: c.market, side: c.side, venueClientOrderId: c.venueClientOrderId }}
                        row={order}
                        label={t('Cancel')}
                      />
                    ) : undefined
                  }
                />
                {held ? <PLine>{t('Set aside until', { amount: held })}</PLine> : null}
              </li>
            );
          })}
        </Rows>
      )}
    </Panel>
  );
}
