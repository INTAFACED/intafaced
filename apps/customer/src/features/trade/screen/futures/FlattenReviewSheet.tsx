import { displayAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePreview } from '../../venue-api';
import { SendReviewSheet } from '../../venue/SendReviewSheet';
import type { SendReview } from '../../venue/use-send-review';
import { orderPrice, word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { useBalance } from './desk-view';
import { closeIntent, type CloseLeg, type FlattenLeg } from './flatten-logic';
import { futuresVenueCopy } from './venue-copy';

export type FlattenAsk = { readonly only: string | null; readonly retry: CloseLeg | null };
export type CloseQuote = { readonly fees: Pick<VenuePreview, 'venueFee' | 'builderFee'> } | { readonly refuses: string };
export interface FlattenReview {
  readonly ask: FlattenAsk;
  readonly draft: string;
  readonly legs: readonly FlattenLeg[];
  readonly quotes: ReadonlyMap<string, CloseQuote>;
  readonly stays: number;
  readonly readAt: string | null;
}

export function FlattenReviewSheet({
  review,
  shown,
  markets,
  sessionSigns,
  venueName,
}: {
  review: SendReview<FlattenAsk, FlattenReview>;
  shown: FlattenReview;
  markets: readonly VenueMarket[];
  sessionSigns: boolean;
  venueName: string;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const amount = useBalance();
  const only = shown.ask.retry?.symbol ?? shown.ask.only;
  const cancels = shown.legs.filter((l) => l.kind === 'cancel');
  const fee = (value: VenuePreview['venueFee'] | undefined) =>
    value?.known ? `${amount(displayAmount(value.value.amount))} ${value.value.asset}` : v('Not known');
  const close = (leg: CloseLeg) => {
    const intent = closeIntent(leg);
    const market = markets.find((m) => m.symbol === leg.symbol);
    const quote = shown.quotes.get(leg.id);
    const fees = quote && 'fees' in quote ? quote.fees : null;
    return (
      <section
        key={leg.id}
        className="lt-stack"
        data-review-close={leg.symbol}
        data-checking={leg.checking || undefined}
        aria-label={t('Flatten review close', { symbol: leg.symbol, side: word(v, 'side', leg.position.side) })}
      >
        <h3 className="lt-panel-title">{t('Flatten review close', { symbol: leg.symbol, side: word(v, 'side', leg.position.side) })}</h3>
        {leg.checking ? (
          <p className="lt-quiet" role="status">
            {t('Flatten review checking')}
          </p>
        ) : null}
        <dl className="lt-kv">
          <div>
            <dt>{t('Close review size')}</dt>
            <dd className="lt-num" data-line="close-size" data-value={intent.amount}>
              {amount(displayAmount(intent.amount))} {market?.baseAsset}
            </dd>
          </div>
          <div>
            <dt>{t('Close review side')}</dt>
            <dd data-line="close-side" data-value={intent.side}>
              {t('Close review side value', { side: word(v, 'side', intent.side) })}
            </dd>
          </div>
          <div>
            <dt>{t('Close review worst')}</dt>
            <dd className="lt-num" data-line="worst-price" data-value={intent.price}>
              {displayAmount(intent.price)} {market?.quoteAsset}
            </dd>
          </div>
          <div>
            <dt>{v('Venue fee')}</dt>
            <dd className="lt-num" data-line="venue-fee">
              {fee(fees?.venueFee)}
            </dd>
          </div>
          <div>
            <dt>{v('Our builder fee')}</dt>
            <dd className="lt-num" data-line="builder-fee">
              {fee(fees?.builderFee)}
            </dd>
          </div>
        </dl>
        {quote && 'refuses' in quote ? (
          <p className="lt-callout lt-callout-warn" data-testid="flatten-review-refuses">
            {t('Flatten review refuses', { detail: quote.refuses })}
          </p>
        ) : null}
      </section>
    );
  };
  return (
    <SendReviewSheet
      review={review}
      testId="venue-flatten-review"
      title={only === null ? t('Flatten review title') : t('Flatten review title on', { symbol: only })}
      confirmLabel={t('Flatten confirm')}
      asOf={shown.readAt}
    >
      {shown.legs.map((leg) => (leg.kind === 'close' ? close(leg) : null))}
      {cancels.length > 0 ? (
        <section className="lt-stack" aria-label={t('Flatten review cancels')}>
          <h3 className="lt-panel-title">{t('Flatten review cancels')}</h3>
          <ul className="lt-stack">
            {cancels.map((leg) => (
              <li key={leg.id} className="lt-num" data-review-cancel={leg.order.venueClientOrderId}>
                {t('Flatten cancel line', {
                  symbol: leg.symbol,
                  side: leg.order.side,
                  amount: amount(displayAmount(leg.order.remaining)),
                  price: displayAmount(orderPrice(leg.order)),
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {shown.stays > 0 ? (
        <p className="lt-quiet" data-testid="flatten-review-stays">
          {t('Flatten review stays', { count: shown.stays, venue: venueName })}
        </p>
      ) : null}
      {shown.readAt === null ? (
        <p className="lt-quiet" role="status" data-testid="flatten-review-last-figures">
          {t('Flatten review last figures')}
        </p>
      ) : null}
      <p className="lt-quiet">{sessionSigns ? t('Flatten session signs') : t('Flatten wallet signs')}</p>
    </SendReviewSheet>
  );
}
