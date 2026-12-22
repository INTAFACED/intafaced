import { useRef, useState } from 'react';
import type { Order } from '../../trade-api';
import type { ActionResult } from '../../venue/VenueKit';
import { fitsPlaces } from '../../../account';
import { useDataEnv } from '../../../../data/hooks';
import { useDeskApi } from './data';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPrice } from '../../../../data';
import type { FlowMarket } from './order-flow';
import { flowCopy } from './order-flow-copy';
import { placesOf } from './text';
import { useBalance, useDeskView } from '../futures/desk-view';

export function OneClickBar({
  market,
  presets,
  clickAmount,
  onAmount,
  free,
  bestBid,
  onCloseAll,
}: {
  market: FlowMarket;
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
    <section className="lt-stack" aria-label={t('One-click trading')} data-testid="of-oneclick">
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
      <p className="lt-note">{t('One click review hint')}</p>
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
  onDone,
  cancelOne,
}: {
  market: FlowMarket;
  orders: readonly O[];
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
        onClick={() => setAsked(orders)}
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

export function RowCancel({ market, orders, onDone }: { market: FlowMarket; orders: readonly Order[]; onDone: () => void }) {
  const env = useDataEnv();
  const api = useDeskApi();
  const cancelOne = async (order: Order): Promise<CancelOutcome> => {
    env.poller.recordExternalRequest();
    const result = await api.cancel(order);
    return result.ok ? 'done' : result.reason === 'uncertain' ? 'uncertain' : 'refused';
  };
  return <RowCancelView market={market} orders={orders} onDone={onDone} cancelOne={cancelOne} />;
}
