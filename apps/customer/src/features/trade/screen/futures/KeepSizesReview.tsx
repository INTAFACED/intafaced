import { displayAmount } from '../../../../shared/money';
import { deskName } from '../../venue/desk-name';
import { amountWithCoin } from '../../venue/own-step';
import type { SendReview } from '../../venue/use-send-review';
import { orderPrice, word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import type { VenuePreview } from '../../venue-api';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import { useBalance } from './desk-view';
import { keepSizeCopy } from './keep-size-copy';
import type { KeepAsk, KeepLeg, KeepReview } from './use-keep-send';
import { futuresVenueCopy } from './venue-copy';

/** Every size typed in the positions, each as the signed amount of its coin that is sold or bought back. */
export function KeepSizesReview({
  review,
  shown,
  leverage,
  resultOf,
}: {
  review: SendReview<readonly KeepAsk[], KeepReview>;
  shown: KeepReview;
  leverage: string | null;
  resultOf: (leg: KeepLeg) => string;
}) {
  const { t } = keepSizeCopy.useCopy();
  const f = futuresVenueCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const amount = useBalance();
  const { legs, readAt } = shown;
  const fee = (value: VenuePreview['venueFee'] | undefined) =>
    value?.known ? amountWithCoin(value.value.amount, value.value.asset, amount) : v('Not known');
  const line = (leg: KeepLeg) => {
    const { position, market, intent, ask, part, quote, exits } = leg;
    const coin = deskName(market.baseAsset);
    const fees = quote && 'fees' in quote ? quote.fees : null;
    return (
      <li key={position.symbol} data-review-keep={position.symbol}>
        <span className="lt-num">
          {deskName(position.symbol)}
          {' · '}
          <b data-line="closes" data-value={intent.amount}>
            −{amount(displayAmount(intent.amount))} {coin}
          </b>
          {' · '}
          <span data-line="keeps" data-value={ask.keep}>
            {part === 100
              ? t('Review closes whole')
              : t('Review keeps', { keep: amount(displayAmount(ask.keep)), of: amount(displayAmount(position.size)) })}
          </span>
        </span>
        <span className="lt-hint">
          <span data-line="close-side" data-value={intent.side}>
            {word(v, 'side', intent.side)}
          </span>
          {' · '}
          <span data-line="worst-price" data-value={intent.price}>
            {f('Flatten review worst', { price: displayAmount(intent.price), asset: market.quoteAsset })}
          </span>
          {' · '}
          <span>{f('Flatten review venue fee', { fee: fee(fees?.venueFee) })}</span>
          {' · '}
          <span>{f('Flatten review our fee', { fee: fee(fees?.builderFee) })}</span>
        </span>
        <span className="lt-hint lt-num" data-line="result">
          {t('Review result')}: {resultOf(leg)}
        </span>
        {exits.map((order) => (
          <span key={order.venueClientOrderId} className="lt-hint lt-num" data-review-cancel={order.venueClientOrderId}>
            {f(
              order.trigger?.role === 'stop_loss'
                ? 'Flatten review cancel stop'
                : order.trigger
                  ? 'Flatten review cancel target'
                  : 'Flatten review cancel',
              {
                symbol: deskName(position.symbol),
                side: word(v, 'side', order.side),
                amount: amount(displayAmount(order.remaining)),
                price: displayAmount(orderPrice(order)),
                base: coin,
                quote: market.quoteAsset,
              },
            )}
          </span>
        ))}
        {quote && 'refuses' in quote ? (
          <p className="lt-callout lt-callout-warn">{f('Flatten review refuses', { detail: quote.refuses })}</p>
        ) : null}
      </li>
    );
  };
  return (
    <SendReviewSheet
      review={review}
      testId="keep-sizes-review"
      title={t('Review title', { count: legs.length })}
      confirmLabel={t('Review confirm')}
      asOf={readAt}
      startsOnConfirm
    >
      <ul className="lt-rows" aria-label={t('Review legs')}>
        {legs.map(line)}
      </ul>
      {leverage === null ? null : (
        <p className="lt-num" data-testid="keep-sizes-leverage">
          {t('Review leverage')} <b>{leverage}</b>
        </p>
      )}
      <p className="lt-hint">
        {t('Review how')}
        {legs.some((leg) => leg.exits.length > 0) ? ` ${t('Review stop goes')}` : null}
      </p>
    </SendReviewSheet>
  );
}
