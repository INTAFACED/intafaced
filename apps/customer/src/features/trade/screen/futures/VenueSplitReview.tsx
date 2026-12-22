import { useState, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import { amountAtStep, priceAtTick } from '../../venue/own-step';
import { uiCopy } from '../../../../shared/ui-copy';
import {
  draftId,
  keys,
  sumDecimals,
  sumKnown,
  type AsOf,
  type OrderIntent,
  type VenueMarket,
  type VenuePreview,
  type VenueUp,
} from '../../venue-api';
import { AsOfLine, Known, OutcomeLine, type ActionResult, type RunAction, type VenueAccount } from '../../venue/VenueKit';
import { builderApprovalLine, builderApproved, carriesBuilderFee, fillsNothing } from '../../venue/VenueReview';
import { aHeldKeyPressesNothing, ConfirmKey } from '../../venue/ConfirmKey';
import { venueCopy } from '../../venue/venue-copy';
import { useOnDesk } from '../summit/on-desk';
import { futuresVenueCopy } from './venue-copy';
import { orderWords, type PositionEffect } from './position-effect';
import { venueRiskCopy } from './venue-risk-copy';
import { bpsToPercent, percentOf, type ProjectedVenueTier } from './venue-risk-logic';
import { useChecklistHold } from './PreTradeChecklist';
import type { Checklist } from './pre-trade-checklist';
import { DailyLossRefused, dailyLossRefusal } from '../../risk/DailyLossParts';
import { CooldownRefused } from '../../risk/CooldownParts';
import {
  coolDownRefusal,
  tradeLimitRefusal,
  type CoolDownView,
  type CountedDailyLoss,
  type TradeLimitView,
} from '../../risk/daily-loss-source';
import { TradeLimitRefused } from '../../risk/TradeLimitParts';
import { useOpeningHolds } from './OpeningHolds';
import { ladderCopy } from './ladder-copy';

export interface SplitReviewData {
  actionKey: string;
  orders: OrderIntent[];
  previews: AsOf<VenuePreview>[];
  priceCorrected: { asked: string; applied: string } | null;
  tier: ProjectedVenueTier | 'unread' | null;
}

export function VenueSplitReview({
  effect,
  expiryNotice,
  data,
  size,
  market,
  status,
  account,
  owner,
  run,
  result,
  checklist,
  dailyLoss,
  coolDown = null,
  tradeLimit = null,
  sending = false,
  onConfirm,
  onClose,
}: {
  data: SplitReviewData;
  effect: PositionEffect;
  expiryNotice?: string | null;
  size?: ReactNode;
  market: VenueMarket;
  status: VenueUp;
  account: VenueAccount;
  owner: string;
  run: RunAction;
  result: ActionResult | null;
  checklist: Checklist;
  dailyLoss: CountedDailyLoss | null;
  coolDown?: CoolDownView | null;
  tradeLimit?: TradeLimitView | null;
  sending?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = venueRiskCopy.useCopy();
  const f = futuresVenueCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const l = ladderCopy.useCopy().t;
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  const onDesk = useOnDesk();
  const [approving, setApproving] = useState<ActionResult | null>(null);
  const [approvalDraft] = useState(() => draftId());
  const [busy, setBusy] = useState(false);
  const hold = useChecklistHold(checklist, data.orders[0]!);

  const first = data.previews[0]!;
  const carries = data.previews.some((p) => carriesBuilderFee(p.value));
  const approved = carries ? builderApproved(account, status) : true;
  const lockTotal = sumDecimals(data.previews.map((p) => p.value.lock.amount));
  const venueFeeTotal = sumKnown(
    data.previews.map((p) =>
      p.value.venueFee.known ? { known: true as const, value: p.value.venueFee.value.amount } : { known: false as const },
    ),
  );
  const builderFeeTotal = sumKnown(
    data.previews.map((p) =>
      p.value.builderFee.known ? { known: true as const, value: p.value.builderFee.value.amount } : { known: false as const },
    ),
  );
  const marginTotal = sumKnown(data.previews.map((p) => p.value.perpetual?.initialMargin ?? { known: false as const }));
  const perp = first.value.perpetual;
  const holds = useOpeningHolds({
    symbol: market.symbol,
    venue: status.venue.displayName,
    reduceOnly: data.orders[0]!.reduceOnly,
    tier: data.tier,
    leverageBps: perp?.leverageBps ?? null,
    dailyLoss,
    coolDown,
    tradeLimit,
  });
  const band = market.priceBand?.known ? market.priceBand.value : null;
  const money = (value: string) => amountAtStep(value, market.quoteAsset);

  async function approve() {
    if (!status.builder || busy) return;
    setBusy(true);
    const answer = await run(
      { kind: 'approve_builder_fee', builder: status.builder.address, maxFeeBps: status.builder.feeBps },
      {
        actionKey: keys.builderApproval(owner, status.builder.address, status.builder.feeBps, undefined, approvalDraft),
        resendLostWithSameSignature: true,
      },
    );
    setBusy(false);
    setApproving(answer);
    account.reload();
  }

  const side = data.orders[0]!.side;
  const ladder = new Set(data.orders.map((o) => o.price)).size > 1;
  const type = data.orders[0]!.type;
  const lossRefused = result?.kind === 'refused' ? dailyLossRefusal(result.code) : null;
  const { does, confirm: confirmLabel } = orderWords(f, effect, side, market.symbol);

  const off =
    !!expiryNotice ||
    approved !== true ||
    holds.waits ||
    (result !== null && result.kind !== 'rejected' && result.kind !== 'wallet_failed');
  const back = (
    <Button
      tone="secondary"
      data-autofocus={onDesk ? '' : undefined}
      onKeyDown={onDesk ? aHeldKeyPressesNothing : undefined}
      onClick={onClose}
    >
      {v('Close review')}
    </Button>
  );
  const confirmKey = (
    <ConfirmKey
      phase={sending ? 'sending' : off ? 'waits' : 'ready'}
      words={confirmLabel}
      tone={approved === false ? 'secondary' : 'primary'}
      busy={onDesk && sending}
      disabled={off}
      onClick={() => {
        if (hold.held()) return;
        setApproving(null);
        onConfirm();
      }}
    />
  );
  return (
    <Sheet
      open
      closeButton={!onDesk}
      title={
        ladder
          ? l('Ladder review title', { count: String(data.orders.length), does })
          : t('Split review title', { count: String(data.orders.length), does })
      }
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <div data-testid="venue-split-review" data-order-first={onDesk || undefined} className="lt-stack">
        <dl className="lt-kv">
          <div>
            <dt>{t('Split review row')}</dt>
            <dd data-line="split">
              {ladder
                ? l('Ladder review value', {
                    count: data.orders.length,
                    rungs: data.orders
                      .map((o) =>
                        l('Rung value', {
                          size: o.amount,
                          base: market.baseAsset,
                          price: displayAmount(o.price),
                          quote: market.quoteAsset,
                        }),
                      )
                      .join('; '),
                  })
                : t('Split review value', {
                    count: String(data.orders.length),
                    venue: status.venue.displayName,
                    sizes: data.orders.map((o) => `${o.amount} ${market.baseAsset}`).join(', '),
                  })}
            </dd>
          </div>
          {size}
          {ladder ? (
            <div>
              <dt>{l('Ladder prices')}</dt>
              <dd className="lt-num" data-line="ladder-prices">
                {l('Ladder prices value', {
                  start: displayAmount(data.orders[0]!.price),
                  end: displayAmount(data.orders[data.orders.length - 1]!.price),
                  quote: market.quoteAsset,
                })}
              </dd>
            </div>
          ) : (
            <div>
              <dt>{type === 'limit' ? f('Limit price') : f('Worst price')}</dt>
              <dd className="lt-num" data-line={type === 'limit' ? 'limit-price' : 'worst-price'} data-price={data.orders[0]!.price}>
                {f('Worst price value', { price: displayAmount(data.orders[0]!.price), quote: market.quoteAsset })}
              </dd>
            </div>
          )}
          {data.priceCorrected ? (
            <div>
              <dt>{t('Price moved')}</dt>
              <dd className="lt-num" data-line="price-moved">
                {t('Price moved value', {
                  asked: data.priceCorrected.asked,
                  applied: data.priceCorrected.applied,
                  quote: market.quoteAsset,
                })}
              </dd>
            </div>
          ) : null}
          {band ? (
            <div>
              <dt>{t('Price band')}</dt>
              <dd className="lt-num" data-line="price-band">
                {t('Price band range', {
                  low: priceAtTick(band.bandLow, market.tickSize),
                  high: priceAtTick(band.bandHigh, market.tickSize),
                  quote: market.quoteAsset,
                  width: bpsToPercent(band.widthBps),
                })}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>{v('Venue locks')}</dt>
            <dd className="lt-num" data-line="lock">
              {money(lockTotal)} {first.value.lock.asset}
            </dd>
          </div>
          <div>
            <dt>{f('Initial margin')}</dt>
            <dd className="lt-num" data-line="initial-margin">
              <Known value={marginTotal === null ? { known: false } : { known: true, value: marginTotal }} render={money} />{' '}
              {market.quoteAsset}
            </dd>
          </div>
          <div>
            <dt>{v('Venue fee')}</dt>
            <dd className="lt-num" data-line="venue-fee">
              <Known value={venueFeeTotal === null ? { known: false } : { known: true, value: venueFeeTotal }} render={money} />{' '}
              {market.quoteAsset}
            </dd>
          </div>
          <div>
            <dt>{v('Our builder fee')}</dt>
            <dd className="lt-num" data-line="builder-fee">
              {data.previews.every((p) => fillsNothing(p.value)) ? (
                v('Builder none no fill')
              ) : (
                <>
                  <Known value={builderFeeTotal === null ? { known: false } : { known: true, value: builderFeeTotal }} render={money} />{' '}
                  {market.quoteAsset}
                </>
              )}
            </dd>
          </div>
          {data.tier && data.tier !== 'unread' ? (
            <div>
              <dt>{t('Margin tier')}</dt>
              <dd data-line="margin-tier">
                {t('Margin tier value', {
                  tier: String(data.tier.projected),
                  rate: percentOf(data.tier.maintenanceRate),
                  maxLeverage: String(data.tier.maxLeverageBps / 10_000),
                })}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>{v('Builder approval')}</dt>
            <dd data-line="builder-approval">
              {v(builderApprovalLine(status.builder !== null, approved, carries), { bps: status.builder?.feeBps ?? '' })}
            </dd>
          </div>
        </dl>
        <AsOfLine asOf={first.asOf} />
        {approved === false ? (
          <Button tone="primary" disabled={busy || !!expiryNotice} onClick={() => void approve()}>
            {v('Approve in wallet')}
          </Button>
        ) : null}
        <OutcomeLine result={approving} owner={owner} approval={{ confirm: confirmLabel }} />
        {expiryNotice && !result ? <p role="alert">{expiryNotice}</p> : null}
        {holds.ticks}
        {hold.ticks}
        {onDesk ? (
          <div className="lt-row">
            {back}
            {confirmKey}
          </div>
        ) : (
          <>
            {confirmKey} {back}
          </>
        )}
        <OutcomeLine result={result} owner={owner} />
        {lossRefused ? <DailyLossRefused view={dailyLoss} code={lossRefused} /> : null}
        {result?.kind === 'refused' && coolDownRefusal(result.code) ? <CooldownRefused view={coolDown} code={result.code ?? ''} /> : null}
        {result?.kind === 'refused' && tradeLimitRefusal(result.code) ? (
          <TradeLimitRefused view={tradeLimit} code={result.code ?? ''} />
        ) : null}
      </div>
    </Sheet>
  );
}
