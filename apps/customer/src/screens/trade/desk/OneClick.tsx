/**
 * One-click trading on the DOM (J-charts-desk-14 #6 and #7, C-trade-dom-02):
 * - Instant placement: off by default. Turning it on shows the settings summary first, and it turns on only once the
 *   person accepts it; the account then holds the agreement and its time (`trade.instant`). Off, every ladder click, chart
 *   Buy or Sell, one-click close and one-click cancel opens its review. On, each sends at once; the order check, the fresh
 *   preview and every refusal still apply. Turning it off is one click.
 * - Size presets: the person's own quick sizes (Account, Trading). A preset fills the click size and sends nothing.
 * - One-click close: a limit sell of all the base asset free on this market at the best bid, reviewed or instant.
 * - A market order (the chart's Market kind) always opens the review, instant placement or not: its price can move
 *   (SP-desk-account-01, "Always on for market orders").
 * - One-click cancel: on a ladder row holding my orders, cancels them, after a review unless instant placement is on.
 *   One cancel request per order per press; a doubtful answer is never retried.
 */
import { useRef, useState } from 'react';
import type { Order } from '../../../features/trade/trade-api';
import type { ActionResult } from '../../../features/trade/venue/VenueKit';
import { fitsPlaces } from '../../../features/account/trading-settings';
import { useDataEnv } from '../../../data/hooks';
import { useDeskApi } from './data';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPrice } from '../../../data';
import type { InstantState, InstantWrite } from './instant';
import type { FlowMarket } from './order-flow';
import { flowCopy } from './order-flow-copy';
import { placesOf } from './text';
import type { Preferences } from '../../../shared/preferences';
import { dayTime } from './time';
import { useBalance, useDeskView } from '../futures/desk-view';

type Zone = Preferences['timeZone'];

export interface InstantControl {
  state: InstantState;
  on: boolean;
  turnOn: (agreedAt: Date) => Promise<InstantWrite>;
  turnOff: () => Promise<InstantWrite>;
}

function InstantSwitch({ instant, zone }: { instant: InstantControl; zone: Zone }) {
  const { t } = flowCopy.useCopy();
  const [asking, setAsking] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ready = instant.state.status === 'ready';
  const agreedAt = instant.state.status === 'ready' && instant.state.value.on ? instant.state.value.agreedAt : null;

  const outcome = (written: InstantWrite) =>
    written === 'saved' ? null : written === 'unknown' ? t('Instant unknown') : t('Instant not saved');

  const press = async () => {
    setNote(null);
    if (!instant.on) {
      setAgreed(false);
      setAsking(true);
      return;
    }
    setSaving(true);
    setNote(outcome(await instant.turnOff()));
    setSaving(false);
  };
  const accept = async () => {
    if (!agreed) return;
    setSaving(true);
    const written = await instant.turnOn(new Date());
    setSaving(false);
    setAsking(false);
    setNote(outcome(written));
  };

  let status: string;
  if (instant.state.status === 'signed-out') status = t('Instant signed out');
  else if (instant.state.status === 'loading') status = t('Instant loading');
  else if (instant.state.status === 'failed') status = t('Instant unreadable');
  else if (instant.on && agreedAt) status = t('Instant on since', { at: dayTime(Date.parse(agreedAt), zone) });
  else status = t('Instant off');

  return (
    <div className="lt-row lt-chips">
      <button
        type="button"
        role="switch"
        aria-checked={instant.on}
        data-testid="of-instant"
        data-on={instant.on ? 'true' : 'false'}
        disabled={!ready || saving}
        onClick={() => void press()}
      >
        {t('Instant placement')}
      </button>
      <span className="lt-note" role="status" data-testid="of-instant-status" data-agreed-at={agreedAt ?? ''}>
        {status}
      </span>
      {note ? (
        <span className="lt-note lt-note-bad" role="alert">
          {note}
        </span>
      ) : null}
      {asking ? (
        <Sheet
          open
          role="alertdialog"
          title={t('Instant summary title')}
          description={t('Instant summary intro')}
          testId="of-instant-summary"
          onClose={() => {
            if (!saving) setAsking(false);
          }}
          footer={
            <>
              <Button tone="secondary" size="md" disabled={saving} onClick={() => setAsking(false)}>
                {t('Instant keep off')}
              </Button>
              <Button busy={saving} tone="primary" size="md" disabled={!agreed} onClick={() => void accept()}>
                {t('Instant turn on')}
              </Button>
            </>
          }
        >
          <ul className="lt-stack-tight lt-tight">
            <li>{t('Instant summary sends')}</li>
            <li>{t('Instant summary market')}</li>
            <li>{t('Instant summary one click')}</li>
            <li>{t('Instant summary checks')}</li>
            <li>{t('Instant summary off')}</li>
          </ul>
          <label className="lt-field">
            <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
            <span>{t('Instant agree')}</span>
          </label>
        </Sheet>
      ) : null}
    </div>
  );
}

/** The one-click strip above the ladder: instant placement, size presets and one-click close. */
export function OneClickBar({
  market,
  instant,
  zone,
  presets,
  clickAmount,
  onAmount,
  free,
  bestBid,
  onCloseAll,
}: {
  market: FlowMarket;
  instant: InstantControl;
  zone: Zone;
  /** The person's quick sizes, in the base asset. */
  presets: readonly string[];
  clickAmount: string;
  onAmount: (amount: string) => void;
  /** The base asset free to sell on this market, or null while unknown or signed out. */
  free: string | null;
  /** The book's best bid: the price one-click close sells at. */
  bestBid: string | null;
  onCloseAll: (amount: string, price: string) => void;
}) {
  const { t } = flowCopy.useCopy();
  // Privacy mode (the desk's): the free amount shows as the mask; one-click close still sells the real amount.
  const balance = useBalance();
  const { hideBalances } = useDeskView();
  const amountPlaces = placesOf(market.lotSize);
  const canClose = market.open && free !== null && free !== '' && bestBid !== null;
  return (
    <section className="lt-stack" aria-label={t('One-click trading')} data-testid="of-oneclick" data-instant={instant.on ? 'on' : 'off'}>
      <InstantSwitch instant={instant} zone={zone} />
      <div className="lt-chips" role="group" aria-label={t('Size presets')}>
        {presets.length === 0 ? (
          <span className="lt-note" data-testid="of-presets-empty">
            {t('Presets none')}
          </span>
        ) : (
          presets.map((size) => (
            <button
              key={size}
              type="button"
              data-testid="of-preset"
              data-size={size}
              aria-pressed={clickAmount.trim() === size}
              disabled={!fitsPlaces(size, amountPlaces)}
              onClick={() => onAmount(size)}
            >
              {t('Preset', { size, asset: market.base })}
            </button>
          ))
        )}
      </div>
      <Button
        tone="secondary"
        size="sm"
        data-testid="of-close-all"
        data-amount={hideBalances ? undefined : (free ?? '')}
        data-price={bestBid ?? ''}
        disabled={!canClose}
        onClick={() => free && bestBid && onCloseAll(free, bestBid)}
      >
        {canClose && free && bestBid
          ? t('Close all', {
              amount: balance(fmtAmount(free, { places: amountPlaces })),
              asset: market.base,
              price: fmtPrice(bestBid, market.tickSize),
            })
          : t('Close none', { asset: market.base })}
      </Button>
      <p className="lt-note">{instant.on ? t('One click instant hint') : t('One click review hint')}</p>
    </section>
  );
}

type CancelState = 'idle' | 'busy' | 'done' | 'uncertain' | 'refused';
/** What one cancel request came to: done, refused, or an answer we couldn't read (never retried). */
export type CancelOutcome = 'done' | 'uncertain' | 'refused';

/** What one signed venue cancel came to, as one-click cancel reports it: a doubtful answer is never retried. */
export function cancelOutcome(answer: ActionResult): CancelOutcome {
  if (answer.kind === 'outcome') return answer.outcome.accepted ? 'done' : 'refused';
  return answer.kind === 'unknown' ? 'uncertain' : 'refused';
}

/** One of my working orders on a ladder row, as the cancel review names it. */
export interface CancelRow {
  id: string;
  side: 'buy' | 'sell';
  remaining: string;
  price: string | null;
}

/**
 * One-click cancel on a ladder row: my orders in that row's bucket. Off: a review naming each order, then one cancel per
 * order. On: the same cancels at once. A press while one is running does nothing. `cancelOne` sends one cancel for one
 * order (today's engine, or the venue's signed cancel) and is never retried here.
 */
export function RowCancelView<O extends CancelRow>({
  market,
  orders,
  instant,
  onDone,
  cancelOne,
}: {
  market: FlowMarket;
  orders: readonly O[];
  instant: boolean;
  onDone: () => void;
  cancelOne: (order: O) => Promise<CancelOutcome>;
}) {
  const { t } = flowCopy.useCopy();
  const busy = useRef(false);
  const [state, setState] = useState<CancelState>('idle');
  const [asking, setAsking] = useState(false);
  const amountPlaces = placesOf(market.lotSize);
  const describe = (order: O) =>
    t('Cancel line', {
      side: order.side === 'buy' ? t('Side buy') : t('Side sell'),
      amount: fmtAmount(order.remaining, { places: amountPlaces }),
      asset: market.base,
      price: fmtPrice(order.price ?? '', market.tickSize),
    });

  async function cancel() {
    if (busy.current) return;
    busy.current = true;
    setState('busy');
    // The review closes on confirm: a venue cancel is signed in the wallet, whose own sheet must be the only one showing.
    setAsking(false);
    let outcome: CancelState = 'done';
    for (const order of orders) {
      // One cancel per order per press. Nothing retries it: on a doubtful answer the person checks Open orders.
      const result = await cancelOne(order);
      if (result !== 'done') outcome = result === 'uncertain' ? 'uncertain' : outcome === 'uncertain' ? outcome : 'refused';
    }
    busy.current = false;
    setState(outcome);
    setAsking(false);
    onDone();
  }

  if (orders.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className="lt-icon-button"
        data-testid="of-row-cancel"
        data-state={state}
        disabled={state === 'busy'}
        aria-label={t(orders.length === 1 ? 'Cancel mine at one' : 'Cancel mine at many', {
          n: orders.length,
          price: fmtPrice(orders[0]?.price ?? '', market.tickSize),
        })}
        onClick={() => (instant ? void cancel() : setAsking(true))}
      >
        ×
      </button>
      {state === 'uncertain' || state === 'refused' ? (
        <span className="lt-note lt-note-bad" role="alert" data-testid="of-row-cancel-note">
          {state === 'uncertain' ? t('Cancel unsure') : t('Cancel not done')}
        </span>
      ) : null}
      {asking ? (
        <Sheet
          open
          role="alertdialog"
          title={t(orders.length === 1 ? 'Cancel review title one' : 'Cancel review title many', { n: orders.length })}
          description={t('Cancel review intro')}
          testId="of-cancel-review"
          onClose={() => {
            if (state !== 'busy') setAsking(false);
          }}
          footer={
            <>
              <Button tone="secondary" size="md" disabled={state === 'busy'} onClick={() => setAsking(false)}>
                {t('Keep orders')}
              </Button>
              <Button busy={state === 'busy'} tone="primary" size="md" onClick={() => void cancel()}>
                {t(orders.length === 1 ? 'Cancel review confirm one' : 'Cancel review confirm many', { n: orders.length })}
              </Button>
            </>
          }
        >
          <ul className="lt-stack-tight lt-tight">
            {orders.map((order) => (
              <li key={order.id} data-testid="of-cancel-line" data-order-id={order.id}>
                {describe(order)}
              </li>
            ))}
          </ul>
        </Sheet>
      ) : null}
    </>
  );
}

/** One-click cancel on today's desk: one DELETE per order on our engine. */
export function RowCancel({
  market,
  orders,
  instant,
  onDone,
}: {
  market: FlowMarket;
  orders: readonly Order[];
  instant: boolean;
  onDone: () => void;
}) {
  const env = useDataEnv();
  const api = useDeskApi();
  const cancelOne = async (order: Order): Promise<CancelOutcome> => {
    env.poller.recordExternalRequest();
    const result = await api.cancel(order);
    return result.ok ? 'done' : result.reason === 'uncertain' ? 'uncertain' : 'refused';
  };
  return <RowCancelView market={market} orders={orders} instant={instant} onDone={onDone} cancelOne={cancelOne} />;
}
