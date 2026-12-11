import { useId, useImperativeHandle, useState, type Ref } from 'react';
import { Field, Segmented } from '@intafaced/ui/lit';
import { KeyValue } from '@intafaced/ui/lit/templates';
import { useVenueBest } from '../../venue/live-reads';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { displayAmount } from '../../../../shared/money';
import { fmtPrice } from '../../../../data';
import { ticketSummary } from './ticket-summary';
import { bpsToPercent } from './venue-risk-logic';
import { futuresVenueCopy } from './venue-copy';
import { ticketPreviewCopy } from './ticket-preview-copy';
import { WalletStep } from './NextStep';
import type { TicketHandle } from './VenueTicket';

export function TicketPreview({
  status,
  market,
  side,
  setSide,
  handle,
}: {
  status: VenueUp;
  market: VenueMarket;
  side: 'buy' | 'sell';
  setSide: (s: 'buy' | 'sell') => void;
  handle?: Ref<TicketHandle>;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const p = ticketPreviewCopy.useCopy().t;
  const best = useVenueBest(market.symbol);
  const [size, setSize] = useState('');
  const [leverage, setLeverage] = useState('');
  const [limit, setLimit] = useState<string | null>(null);
  const [notTaken, setNotTaken] = useState<string | null>(null);
  const sizeId = useId();
  useImperativeHandle(handle, () => ({
    fill(on, { size: given, price: at }) {
      setSide(on);
      setSize(given);
      setNotTaken(null);
      if (at === undefined) return setLimit(null);
      if (!market.orderTypes.includes('limit')) {
        setLimit(null);
        return setNotTaken(t('Ladder price no limit', { venue: status.venue.displayName, symbol: market.symbol, price: at }));
      }
      setLimit(at);
    },
    key(on, kind) {
      setSide(on);
      setNotTaken(null);
      if (kind === 'market') return setLimit(null);
      if (!market.orderTypes.includes('limit')) {
        setLimit(null);
        return setNotTaken(t('Key not offered', { venue: status.venue.displayName, type: t('Order kind limit'), symbol: market.symbol }));
      }
      const at = (on === 'buy' ? best.data?.value.ask : best.data?.value.bid) ?? null;
      setLimit(at ?? '');
      if (at === null) setNotTaken(t(on === 'buy' ? 'Key no ask' : 'Key no bid'));
    },
    focusSize() {
      document.getElementById(sizeId)?.focus();
    },
  }));
  const max = market.maxLeverageBps === null ? null : market.maxLeverageBps / 10_000;
  const times = /^\d+$/.test(leverage.trim()) ? Number(leverage.trim()) : null;
  const leverageProblem =
    leverage.trim() === ''
      ? null
      : times === null || times < 1
        ? p('Leverage bad')
        : max !== null && times > max
          ? p('Leverage over', { symbol: market.symbol, max: String(max) })
          : null;
  const usable = leverageProblem === null && times !== null ? times : null;
  const limitPrice = limit?.trim() || null;
  const entry =
    limitPrice ?? (side === 'buy' ? best.data?.value.ask : best.data?.value.bid) ?? (market.mark.known ? market.mark.value : null);
  const summary = ticketSummary({
    market,
    side,
    type: limitPrice === null ? 'market' : 'limit',
    book: limitPrice === null || !best.data ? null : { bestBid: best.data.value.bid, bestAsk: best.data.value.ask },
    size,
    entry,
    position: usable === null ? undefined : { leverageBps: usable * 10_000, marginMode: 'cross' },
    held: undefined,
    reduceOnly: false,
    builderFeeBps: status.builder?.feeBps ?? null,
  });
  const quoted = (value: string | null) => (value === null ? p('At review') : `${displayAmount(value)} ${market.quoteAsset}`);
  const fees =
    market.takerFeeBps.known && market.makerFeeBps.known
      ? p('Venue fees', { taker: bpsToPercent(market.takerFeeBps.value), maker: bpsToPercent(market.makerFeeBps.value) })
      : p('Venue fees by tier');
  return (
    <section className="lt-panel" aria-label={t('Ticket')} data-testid="venue-ticket-preview">
      <h2 className="lt-panel-title">{t('Ticket')}</h2>
      <Segmented
        options={[
          { value: 'buy', label: t('Long') },
          { value: 'sell', label: t('Short') },
        ]}
        value={side}
        onChange={(s) => setSide(s as 'buy' | 'sell')}
        label={t('Ticket')}
      />
      <Field
        id={sizeId}
        label={t('Size', { asset: market.baseAsset })}
        aria-label={t('Size', { asset: market.baseAsset })}
        inputMode="decimal"
        value={size}
        onChange={(e) => setSize(e.target.value)}
      />
      {limit === null ? null : (
        <Field label={t('Price')} aria-label={t('Price')} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
      )}
      {notTaken ? (
        <p className="lt-refusal" role="alert">
          {notTaken}
        </p>
      ) : null}
      <Field
        label={t('Leverage x')}
        aria-label={t('Leverage x')}
        inputMode="numeric"
        value={leverage}
        hint={max === null ? undefined : t('Max leverage') + `: ${max}x`}
        onChange={(e) => setLeverage(e.target.value)}
      />
      {leverageProblem ? (
        <p className="lt-refusal" role="alert">
          {leverageProblem}
        </p>
      ) : null}
      <div data-testid="venue-ticket-preview-summary">
        <KeyValue
          rows={[
            { label: t('Order value'), value: quoted(summary?.value ?? null) },
            {
              label: summary?.leverage ? t('Margin at', { times: summary.leverage }) : t('Margin'),
              value: quoted(summary?.margin ?? null),
            },
            {
              label: summary?.feeRole === 'taker' && summary.fee !== null ? t('Opening fee taker') : t('Opening fee'),
              value: quoted(summary?.fee ?? null),
            },
            {
              label: t('Liquidation price'),
              value:
                summary === null
                  ? p('At review')
                  : summary.liquidationGap === 'leverage' || summary.liquidationGap === 'not-published'
                    ? p(`Liquidation gap ${summary.liquidationGap}`)
                    : summary.liquidationMarginAlone === null
                      ? p('At review')
                      : fmtPrice(summary.liquidationMarginAlone, market.tickSize),
              note: summary?.liquidationMarginAlone == null ? undefined : p('Liquidation margin alone'),
            },
          ]}
        />
      </div>
      <p className="lt-note" data-testid="venue-ticket-preview-fees">
        {fees}
      </p>
      <p className="lt-hint">{status.tradesSignedBy === 'session_key' ? p('Next step') : p('Next step wallet')}</p>
      <WalletStep testId="venue-ticket-preview-go" />
    </section>
  );
}
