import { movedLimitPrice } from '@intafaced/contracts/venue-price';
import { displayAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import type { SendReview } from '../../venue/use-send-review';
import { orderPrice, word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { resultWords, rWords } from './exit-line-words';
import { lateStop, samePrice } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { LateStop } from './late-stop';
import { StopsCover, type StopsPart } from './stops-cover-after';
import type { PathResult } from './pointed-path';
import { closingSide } from './venue-protect-logic';
import type { TakeShare } from './point-price';
import { deskName } from '../../venue/desk-name';

/** 'stop' and 'target' move the one that rests; 'entry' sets a first stop and 'take' a new target. */
export type LineKind = 'stop' | 'target' | 'entry' | 'take';
export interface ExitReview {
  readonly kind: LineKind;
  readonly to: string;
  readonly size: string;
  readonly share?: TakeShare | undefined;
  readonly position: VenuePosition;
  readonly order: VenueOrder | null;
  readonly clientOrderId: string | null;
  /** What waited on the venue when this was read. Absent where the review doesn't count it. */
  readonly orders?: readonly VenueOrder[] | undefined;
  readonly readAt: string;
}

export function ExitLineReview<A>({
  review,
  shown,
  market,
  figures,
  covers = null,
  warning = null,
  byKeyboard = false,
}: {
  review: SendReview<A, ExitReview>;
  shown: ExitReview;
  market: VenueMarket;
  /** `whole`: what the whole position makes there, for an exit that closes a part of it. */
  figures: ({ net: string | null; r?: string | null; whole?: string | null } & Partial<Pick<PathResult, 'met' | 'left'>>) | null;
  /** What the stops cover once this one stands, where that is less than all of it. */
  covers?: StopsPart | null;
  warning?: string | null;
  byKeyboard?: boolean;
}) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const { kind, to, size, position, order, readAt } = shown;
  const from = order?.trigger?.price ?? null;
  const stop = kind === 'stop' || kind === 'entry' ? to : null;
  const late = lateStop(position, stop);
  const side = closingSide(position.side);
  const limit =
    order?.type === 'limit' && from !== null ? movedLimitPrice(side, { limit: order.price, from, to, tick: market.tickSize }) : null;
  return (
    <SendReviewSheet
      review={review}
      testId="exit-line-review"
      title={t(`Exit review ${kind}`, { symbol: deskName(market.symbol) })}
      confirmLabel={t(order ? 'Confirm move' : kind === 'take' ? 'Confirm target' : 'Confirm stop')}
      asOf={readAt}
      startsOnConfirm={byKeyboard && warning === null && !late}
    >
      <LateStop held={position} stop={stop} tick={market.tickSize} />
      <StopsCover part={covers} className="lt-callout lt-callout-warn" />
      {warning !== null && !late ? (
        <p className="lt-callout lt-callout-warn" role="alert" data-testid="exit-line-review-warning">
          {warning}
        </p>
      ) : null}
      <dl className="lt-kv">
        {from !== null ? (
          <div>
            <dt>{t('Exit review from')}</dt>
            <dd className="lt-num" data-line="from" data-value={from}>
              {displayAmount(from)} {market.quoteAsset}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{t('Exit review to')}</dt>
          <dd className="lt-num" data-line="to" data-value={to}>
            {displayAmount(to)} {market.quoteAsset}
          </dd>
        </div>
        {limit !== null ? (
          <div>
            <dt>{t('Exit review limit')}</dt>
            <dd className="lt-num" data-line="limit" data-value={limit}>
              {displayAmount(limit)} {market.quoteAsset}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{t('Exit review size')}</dt>
          <dd className="lt-num" data-line="size" data-value={size}>
            {displayAmount(size)} {deskName(market.baseAsset)}
          </dd>
        </div>
        <div>
          <dt>{t('Exit review side')}</dt>
          <dd data-line="side" data-value={side}>
            {t(order?.type === 'limit' ? 'Exit review side limit' : 'Exit review side market', { side: word(v, 'side', side) })}
          </dd>
        </div>
        <div>
          <dt>{t('Exit review judged')}</dt>
          <dd data-line="judged">{word(t, 'judged', order?.trigger?.source ?? 'mark')}</dd>
        </div>
        <div>
          <dt>{t('Exit review mark')}</dt>
          <dd className="lt-num" data-line="mark" data-value={position.markPrice}>
            {priceAtTick(position.markPrice, market.tickSize)} {market.quoteAsset}
          </dd>
        </div>
        {figures !== null ? (
          <div>
            <dt>{t('Exit review result')}</dt>
            <dd className="lt-num" data-line="result" data-value={figures.net ?? ''}>
              {resultWords(t, figures.net, market.quoteAsset)}
              {figures.r === undefined ? null : ` · ${rWords(t, figures.r)}`}
            </dd>
          </div>
        ) : null}
        {figures?.whole ? (
          <div>
            <dt>{t('Exit review whole')}</dt>
            <dd className="lt-num" data-line="whole" data-value={figures.whole}>
              {resultWords(t, figures.whole, market.quoteAsset)}
            </dd>
          </div>
        ) : null}
        {figures?.met?.length ? (
          <div>
            <dt>{t('Exit review counted')}</dt>
            <dd className="lt-num" data-line="counted" data-value={figures.met.length}>
              {figures.met
                .map((one) =>
                  t('Exit review counted value', {
                    side: word(v, 'side', one.side),
                    size: displayAmount(one.remaining),
                    base: deskName(market.baseAsset),
                    price: displayAmount(orderPrice(one)),
                  }),
                )
                .join(', ')}
            </dd>
          </div>
        ) : null}
        {figures?.left ? (
          <div>
            <dt>{t('Exit review left')}</dt>
            <dd className="lt-num" data-line="left" data-value={figures.left.size}>
              {t(order === null && samePrice(size, position.size) ? 'Exit review left closed' : 'Exit review left value', {
                side: word(v, 'side', figures.left.side),
                size: displayAmount(figures.left.size),
                base: deskName(market.baseAsset),
              })}
            </dd>
          </div>
        ) : null}
      </dl>
    </SendReviewSheet>
  );
}
