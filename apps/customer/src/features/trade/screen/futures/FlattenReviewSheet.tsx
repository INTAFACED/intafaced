import type { ReactNode } from 'react';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket, VenueOrder, VenuePreview } from '../../venue-api';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import type { SendReview } from '../../venue/use-send-review';
import { orderPrice, word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { useBalance } from './desk-view';
import { amountWithCoin } from '../../venue/own-step';
import { closeIntent, type CloseLeg, type FlattenLeg } from './flatten-logic';
import { futuresVenueCopy } from './venue-copy';
import { deskName } from '../../venue/desk-name';

const cancelWords = ({ reduceOnly, trigger }: VenueOrder) => {
  if (!reduceOnly || !trigger) return 'Flatten review cancel';
  return trigger.role === 'take_profit' ? 'Flatten review cancel target' : 'Flatten review cancel stop';
};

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

export interface ClosesOn {
  readonly venue: { readonly id: string; readonly name: string };
  readonly market: VenueMarket | undefined;
}

export function FlattenReviewSheet<A, T>({
  review,
  shown,
  markets,
  sessionSigns,
  venueName,
  words,
  closesOn,
  warned = false,
  children,
}: {
  review: SendReview<A, T>;
  shown: FlattenReview;
  markets: readonly VenueMarket[];
  sessionSigns: boolean;
  venueName: string;
  words?: { readonly title: string; readonly confirm: string; readonly back: string };
  closesOn?: (leg: CloseLeg) => ClosesOn;
  warned?: boolean;
  children?: ReactNode;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const amount = useBalance();
  const only = shown.ask.retry?.symbol ?? shown.ask.only;
  const cancels = shown.legs.filter((l) => l.kind === 'cancel');
  const closes = shown.legs.length > cancels.length;
  const marketOf = (symbol: string) => markets.find((m) => m.symbol === symbol);
  const fee = (value: VenuePreview['venueFee'] | undefined) =>
    value?.known ? amountWithCoin(value.value.amount, value.value.asset, amount) : v('Not known');
  const close = (leg: CloseLeg) => {
    const intent = closeIntent(leg);
    const on = closesOn?.(leg);
    const market = on ? on.market : marketOf(leg.symbol);
    const quote = shown.quotes.get(leg.id);
    const fees = quote && 'fees' in quote ? quote.fees : null;
    return (
      <li key={leg.id} data-review-close={leg.symbol} data-venue={on?.venue.id} data-checking={leg.checking || undefined}>
        <span className="lt-num">
          {t('Flatten review close', { symbol: deskName(leg.symbol), side: word(v, 'side', leg.position.side) })}
          {' · '}
          <span data-line="close-side" data-value={intent.side}>
            {word(v, 'side', intent.side)}
          </span>{' '}
          <span data-line="close-size" data-value={intent.amount}>
            {amount(displayAmount(intent.amount))} {deskName(market?.baseAsset ?? '')}
          </span>
          {on ? <span data-line="venue"> {t('Flatten review on venue', { venue: on.venue.name })}</span> : null}
        </span>
        <span className="lt-hint">
          <span data-line="worst-price" data-value={intent.price}>
            {t('Flatten review worst', { price: displayAmount(intent.price), asset: market?.quoteAsset ?? '' })}
          </span>
          {' · '}
          <span data-line="venue-fee">{t('Flatten review venue fee', { fee: fee(fees?.venueFee) })}</span>
          {' · '}
          <span data-line="builder-fee">{t('Flatten review our fee', { fee: fee(fees?.builderFee) })}</span>
        </span>
        {leg.checking ? (
          <p className="lt-hint" role="status">
            {t('Flatten review checking')}
          </p>
        ) : null}
        {quote && 'refuses' in quote ? (
          <p className="lt-callout lt-callout-warn" data-testid="flatten-review-refuses">
            {t('Flatten review refuses', { detail: quote.refuses })}
          </p>
        ) : null}
      </li>
    );
  };
  return (
    <SendReviewSheet
      review={review}
      testId="venue-flatten-review"
      title={words?.title ?? (only === null ? t('Flatten review title') : t('Flatten review title on', { symbol: only }))}
      confirmLabel={words?.confirm ?? t('Flatten confirm')}
      backLabel={words?.back}
      asOf={shown.readAt}
      note={shown.legs.some((l) => l.kind === 'close' && l.checking) ? t('Flatten review nothing new') : undefined}
      warned={warned || shown.readAt === null || [...shown.quotes.values()].some((quote) => 'refuses' in quote)}
    >
      {children}
      <ul className="lt-rows" aria-label={t('Flatten review legs')}>
        {shown.legs.map((leg) => (leg.kind === 'close' ? close(leg) : null))}
        {cancels.map((leg) => (
          <li key={leg.id} className="lt-num" data-review-cancel={leg.order.venueClientOrderId}>
            {t(cancelWords(leg.order), {
              symbol: deskName(leg.symbol),
              side: word(v, 'side', leg.order.side),
              amount: amount(displayAmount(leg.order.remaining)),
              price: displayAmount(orderPrice(leg.order)),
              base: deskName(marketOf(leg.symbol)?.baseAsset ?? ''),
              quote: marketOf(leg.symbol)?.quoteAsset ?? '',
            })}
          </li>
        ))}
      </ul>
      {shown.stays > 0 ? (
        <p className="lt-hint" data-testid="flatten-review-stays">
          {t('Flatten review stays', { count: shown.stays, venue: venueName })}
        </p>
      ) : null}
      {shown.readAt === null ? (
        <p className="lt-hint" role="status" data-testid="flatten-review-last-figures">
          {t('Flatten review last figures')}
        </p>
      ) : null}
      <p className="lt-hint">
        {closes ? `${t('Flatten review how')} ` : null}
        {sessionSigns ? t('Flatten session signs') : t('Flatten wallet signs')}
      </p>
    </SendReviewSheet>
  );
}
