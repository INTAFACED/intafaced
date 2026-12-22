import { useRef, useState } from 'react';
import type { Order } from '../../trade-api';
import type { ActionResult } from '../../venue/VenueKit';
import { fitsPlaces } from '../../../account';
import { useDataEnv } from '../../../../data/hooks';
import { useDeskApi } from './data';
import { Button, Checkbox, Switch } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPrice } from '../../../../data';
import type { InstantState, InstantWrite } from './instant';
import type { FlowMarket } from './order-flow';
import { flowCopy } from './order-flow-copy';
import { placesOf } from './text';
import type { Preferences } from '../../../../shared/preferences';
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
    <div className="of-instant">
      <Switch
        checked={instant.on}
        onChange={() => void press()}
        label={t('Instant placement')}
        data-testid="of-instant"
        data-on={instant.on ? 'true' : 'false'}
        disabled={!ready || saving}
      />
      <span className="lt-strong" aria-hidden="true">
        {t('Instant placement')}
      </span>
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
          <Checkbox checked={agreed} onCheckedChange={setAgreed}>
            {t('Instant agree')}
          </Checkbox>
        </Sheet>
      ) : null}
    </div>
  );
}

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
  presets: readonly string[];
  clickAmount: string;
  onAmount: (amount: string) => void;
  free: string | null;
  bestBid: string | null;
  onCloseAll: (amount: string, price: string) => void;
}) {
  const { t } = flowCopy.useCopy();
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
            <Button
              tone="bare"
              key={size}
              type="button"
              data-testid="of-preset"
              data-size={size}
              aria-pressed={clickAmount.trim() === size}
              disabled={!fitsPlaces(size, amountPlaces)}
              onClick={() => onAmount(size)}
            >
              {t('Preset', { size, asset: market.base })}
            </Button>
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
export type CancelOutcome = 'done' | 'uncertain' | 'refused';

export function cancelOutcome(answer: ActionResult): CancelOutcome {
  if (answer.kind === 'outcome') return answer.outcome.accepted ? 'done' : 'refused';
  return answer.kind === 'unknown' ? 'uncertain' : 'refused';
}

export interface CancelRow {
  id: string;
  side: 'buy' | 'sell';
  remaining: string;
  price: string | null;
}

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
  const [asked, setAsked] = useState<readonly O[] | null>(null);
  const amountPlaces = placesOf(market.lotSize);
  const describe = (order: O) =>
    t('Cancel line', {
      side: order.side === 'buy' ? t('Side buy') : t('Side sell'),
      amount: fmtAmount(order.remaining, { places: amountPlaces }),
      asset: market.base,
      price: fmtPrice(order.price ?? '', market.tickSize),
    });

  async function cancel(reviewed: readonly O[]) {
    if (busy.current) return;
    busy.current = true;
    setState('busy');
    setAsked(null);
    let outcome: CancelState = 'done';
    for (const order of reviewed) {
      const result = await cancelOne(order).catch((): CancelOutcome => 'uncertain');
      if (result !== 'done') outcome = result === 'uncertain' ? 'uncertain' : outcome === 'uncertain' ? outcome : 'refused';
    }
    busy.current = false;
    setState(outcome);
    onDone();
  }

  if (orders.length === 0 && asked === null) return null;
  return (
    <>
      <Button
        tone="bare"
        type="button"
        className="lt-icon-button"
        data-testid="of-row-cancel"
        data-state={state}
        disabled={state === 'busy' || orders.length === 0}
        aria-label={t(orders.length === 1 ? 'Cancel mine at one' : 'Cancel mine at many', {
          count: orders.length,
          price: fmtPrice(orders[0]?.price ?? '', market.tickSize),
        })}
        onClick={() => (instant ? void cancel(orders) : setAsked(orders))}
      >
        ×
      </Button>
      {state === 'uncertain' || state === 'refused' ? (
        <span className="lt-note lt-note-bad" role="alert" data-testid="of-row-cancel-note">
          {state === 'uncertain' ? t('Cancel unsure') : t('Cancel not done')}
        </span>
      ) : null}
      {asked ? (
        <Sheet
          open
          role="alertdialog"
          title={t(asked.length === 1 ? 'Cancel review title one' : 'Cancel review title many', { count: asked.length })}
          description={t('Cancel review intro')}
          testId="of-cancel-review"
          onClose={() => setAsked(null)}
          footer={
            <>
              <Button tone="secondary" size="md" onClick={() => setAsked(null)}>
                {t('Keep orders')}
              </Button>
              <Button tone="primary" size="md" onClick={() => void cancel(asked)}>
                {t(asked.length === 1 ? 'Cancel review confirm one' : 'Cancel review confirm many', { count: asked.length })}
              </Button>
            </>
          }
        >
          <ul className="lt-stack-tight lt-tight">
            {asked.map((order) => (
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
