import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Button, Field, Segmented } from '@intafaced/ui/lit';
import { KeyValue } from '@intafaced/ui/lit/templates';
import { useAppProduct } from '@intafaced/ui/product';
import { useVenueBest } from '../../venue/live-reads';
import { usePublicState } from '../../venue/public-figures';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { displayAmount } from '../../../../shared/money';
import { slippageLimit } from '../desk/venue-desk';
import { ticketFigures } from './ticket-figures';
import { ticketSummary } from './ticket-summary';
import { feeRows } from './ticket-fee-rows';
import { bpsToPercent } from './venue-risk-logic';
import { futuresVenueCopy } from './venue-copy';
import { ticketPreviewCopy } from './ticket-preview-copy';
import { AccessStep, focusMissingStep, useMissingStep } from './AccessStep';
import { WalletStep } from './NextStep';
import { BEFORE_WALLET, draftPlace } from './access-draft';
import { blankDraft, useTicketDraft } from './ticket-draft';
import { word } from '../../venue/venue-words';
import { venueCopy } from '../../venue/venue-copy';
import { venueProtectCopy } from './venue-protect-copy';
import type { TicketHandle } from './VenueTicket';

const IN_COINS = { unit: null, typedIn: 'base' } as const;
const IN_VALUE = { unit: 'quote', typedIn: 'quote' } as const;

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
  const tiersUnread = usePublicState(market.symbol) !== null && !market.marginTiers;
  const desktop = useAppProduct() === 'desktop';
  const v = venueCopy.useCopy().t;
  const offers = (kind: 'limit' | 'market') => market.orderTypes.length === 0 || market.orderTypes.includes(kind);
  const [opensOn, other] = desktop ? (['limit', 'market'] as const) : (['market', 'limit'] as const);
  const { draft, edit } = useTicketDraft({
    owner: BEFORE_WALLET,
    market: draftPlace({ venue: status.venue, symbol: market.symbol }),
    blank: blankDraft(offers(opensOn) ? opensOn : other, market.quoteAsset),
    offers: (kept) => offers(kept.type),
  });
  const byValue = draft.typedIn === 'quote';
  const leverage = draft.leverage.times ?? '';
  const bookPrice = (on: 'buy' | 'sell') => (on === 'buy' ? best.data?.value.ask : best.data?.value.bid) ?? null;
  const limit = draft.type === 'market' ? null : draft.priceTyped ? draft.price : (bookPrice(side) ?? '');
  const cap = best.data?.slippageCapBps.known ? best.data.slippageCapBps.value : null;
  const worst = best.data && cap !== null ? slippageLimit(side, best.data.value, cap, market.tickSize) : null;
  const fromRisk = draft.fromRisk
    ? ticketFigures({
        market,
        quotes: best.data?.value ?? null,
        builderFeeBps: status.builder?.feeBps ?? null,
        feeUnread: false,
        held: undefined,
        inUse: undefined,
        crossAvailable: null,
        free: null,
        reduceOnly: false,
      }).riskSized({ on: side, type: draft.type, at: limit ?? worst, price: limit ?? '', risk: draft.risk, stop: draft.stopLoss })
    : null;
  const size = fromRisk ? (fromRisk.ok ? fromRisk.size : '') : draft.size;
  const [notTaken, setNotTaken] = useState<string | null>(null);
  const sizeId = useId();
  const missing = useMissingStep();
  const panel = useRef<HTMLElement | null>(null);
  useImperativeHandle(handle, () => ({
    fill(on, { size: given, price: at, whole }) {
      setSide(on);
      const value = whole?.value ?? '';
      edit({
        type: 'market',
        ...(value ? IN_VALUE : IN_COINS),
        value,
        size: given,
        price: '',
        priceTyped: false,
        fromRisk: Boolean(whole?.risk),
        risk: whole?.risk ?? '',
        stopLoss: { unit: 'price', text: whole?.stop ?? '' },
        takeProfit: { unit: 'price', text: whole?.target ?? '' },
        ...(whole?.leverage ? { leverage: { times: String(whole.leverage), mode: null } } : {}),
      });
      setNotTaken(null);
      if (at === undefined) return;
      if (!offers('limit')) {
        return setNotTaken(t('Ladder price no limit', { venue: status.venue.displayName, symbol: market.symbol, price: at }));
      }
      edit({ type: 'limit', price: at, priceTyped: true });
    },
    key(on, kind) {
      setSide(on);
      setNotTaken(null);
      edit({ type: 'market', price: '', priceTyped: false });
      if (kind === 'market') return;
      if (!offers('limit')) {
        return setNotTaken(t('Key not offered', { venue: status.venue.displayName, type: t('Order kind limit'), symbol: market.symbol }));
      }
      const at = bookPrice(on);
      edit({ type: 'limit', price: at ?? '', priceTyped: at !== null });
      if (at === null) setNotTaken(t(on === 'buy' ? 'Key no ask' : 'Key no bid'));
    },
    focusSize() {
      document.getElementById(sizeId)?.focus();
    },
    sayMissing() {
      setNotTaken(missing);
      focusMissingStep(panel.current);
    },
    sizeKey: () => undefined,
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
  const entry = limitPrice ?? bookPrice(side) ?? (market.mark.known ? market.mark.value : null);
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
  const exit = venueProtectCopy.useCopy().t;
  const planned = [
    [t('Risk amount', { asset: market.quoteAsset }), draft.risk],
    [exit('kind_stop_loss'), draft.stopLoss.text],
    [exit('kind_take_profit'), draft.takeProfit.text],
  ].filter((row): row is [string, string] => Boolean(row[1]));
  const fees =
    market.takerFeeBps.known && market.makerFeeBps.known
      ? p('Venue fees', { taker: bpsToPercent(market.takerFeeBps.value), maker: bpsToPercent(market.makerFeeBps.value) })
      : p('Venue fees by tier');
  const fields = (
    <>
      <Segmented
        options={[
          { value: 'buy', label: t('Long') },
          { value: 'sell', label: t('Short') },
        ]}
        value={side}
        onChange={(s) => setSide(s as 'buy' | 'sell')}
        label={t('Ticket')}
        marks={{ 'data-lit-part': 'sides' }}
      />
      {desktop ? (
        <div role="group" aria-label={t('Order types')} data-lit-part="types" data-value={draft.type}>
          {([opensOn, other] as const).filter(offers).map((kind) => (
            <Button
              key={kind}
              tone="bare"
              className="sm-switch"
              aria-pressed={draft.type === kind}
              onClick={() => {
                edit({ type: kind, price: '', priceTyped: false });
                setNotTaken(null);
              }}
            >
              {word(v, 'type', kind)}
            </Button>
          ))}
        </div>
      ) : null}
      <Field
        id={sizeId}
        label={desktop ? t('Size column') : t('Size', { asset: byValue ? market.quoteAsset : market.baseAsset })}
        aria-label={t('Size', { asset: byValue ? market.quoteAsset : market.baseAsset })}
        inputMode="decimal"
        value={byValue ? draft.value : size}
        onChange={(e) =>
          edit({
            fromRisk: false,
            risk: '',
            ...(!byValue ? { size: e.target.value } : e.target.value ? { value: e.target.value } : { ...IN_COINS, value: '' }),
          })
        }
      />
      {limit === null ? null : (
        <Field
          label={t(desktop ? 'Limit price' : 'Price')}
          aria-label={t('Price')}
          inputMode="decimal"
          value={limit}
          onChange={(e) => edit({ price: e.target.value, priceTyped: true })}
        />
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
        onChange={(e) => edit({ leverage: { ...draft.leverage, times: e.target.value === '' ? null : e.target.value } })}
      />
      {leverageProblem ? (
        <p className="lt-refusal" role="alert">
          {leverageProblem}
        </p>
      ) : null}
    </>
  );
  const estimate = (
    <>
      <div data-testid="venue-ticket-preview-summary">
        <KeyValue
          rows={[
            ...planned.map(([label, value]) => ({ label, value: quoted(value) })),
            { label: t('Order value'), value: quoted(summary?.value ?? null) },
            {
              label: summary?.leverage ? t(desktop ? 'Margin at times' : 'Margin at', { times: summary.leverage }) : t('Margin'),
              value: quoted(summary?.margin ?? null),
            },
            ...feeRows(summary, t, market.quoteAsset, p('At review')),
            {
              label: t('Liquidation price'),
              value:
                summary === null || (tiersUnread && summary.liquidationGap === 'not-published')
                  ? p('At review')
                  : summary.liquidationGap === 'leverage' || summary.liquidationGap === 'not-published'
                    ? p(`Liquidation gap ${summary.liquidationGap}`)
                    : quoted(summary.liquidationMarginAlone),
              note: summary?.liquidationMarginAlone == null ? undefined : p('Liquidation margin alone'),
            },
          ]}
        />
      </div>
      <p className="lt-note" data-testid="venue-ticket-preview-fees">
        {fees}
      </p>
    </>
  );
  const foot = (
    <>
      {desktop && summary === null && !planned.length ? null : estimate}
      {desktop ? (
        <AccessStep status={status} />
      ) : (
        <>
          <p className="lt-hint">{status.tradesSignedBy === 'session_key' ? p('Next step') : p('Next step wallet')}</p>
          <WalletStep testId="venue-ticket-preview-go" />
        </>
      )}
    </>
  );
  return (
    <section className="lt-panel" aria-label={t('Ticket')} data-testid="venue-ticket-preview" ref={panel}>
      <h2 className={desktop ? 'lit-sr' : 'lt-panel-title'}>{t('Ticket')}</h2>
      {desktop ? <div className="pdt-fields">{fields}</div> : fields}
      {desktop ? (
        <div className="xd-ticket-go" data-lit-part="go">
          {foot}
        </div>
      ) : (
        foot
      )}
    </section>
  );
}
