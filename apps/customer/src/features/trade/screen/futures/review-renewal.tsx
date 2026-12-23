import { useRef, useState } from 'react';
import { displayAmount } from '../../../../shared/money';
import { pageShown, useInterval, useTimeout } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import { priceAtTick } from '../../venue/own-step';
import { REVIEW_LOOK_MS, REVIEW_RETRY_MS, REVIEW_SETTLE_MS } from '../../venue/use-send-review';
import { futuresVenueCopy } from './venue-copy';

/** What a review of a market order says its price is; a renewal is compared with it. */
export interface PriceShown {
  readonly price: string;
  readonly size: string;
  readonly orders: number;
  readonly venue: string | null;
  readonly fillsAt: string | null;
}

/** Marks a review that took the place of one whose price ran out; `was` holds the figures it replaced, or null when they are the same. */
export interface Renewed {
  readonly was: PriceShown | null;
}

const FIGURES = ['price', 'size', 'orders', 'venue', 'fillsAt'] as const satisfies readonly (keyof PriceShown)[];
const sameFigures = (a: PriceShown, b: PriceShown) => FIGURES.every((figure) => a[figure] === b[figure]);

export function renewedFrom(before: { shows: PriceShown; renewed: Renewed | null }, now: PriceShown): Renewed {
  return { was: sameFigures(before.shows, now) ? (before.renewed?.was ?? null) : before.shows };
}

/**
 * Reads an open review again when its price runs out. The one it brings is `settled`, so that it can be confirmed, only
 * after it has been on the screen for a moment: a press meant for the old price never sends the new one.
 */
export function useReviewRenewal({
  shown,
  onScreen,
  endsAt,
  may,
  read,
}: {
  shown: { readonly renewed: Renewed | null } | null;
  onScreen: boolean;
  endsAt: number | null;
  may: () => boolean;
  read: () => Promise<boolean>;
}) {
  const [settledFor, setSettledFor] = useState<object | null>(null);
  const [failedFor, setFailedFor] = useState<object | null>(null);
  const [reading, setReading] = useState(false);
  const readingNow = useRef(false);
  const nextTry = useRef(0);
  const settled = shown === null || shown.renewed === null || settledFor === shown;
  useTimeout(() => setSettledFor(shown), settled || !onScreen ? null : REVIEW_SETTLE_MS, shown);

  async function renew() {
    if (readingNow.current || !may()) return;
    readingNow.current = true;
    setReading(true);
    try {
      if (!(await read())) setFailedFor(shown);
    } finally {
      readingNow.current = false;
      nextTry.current = Date.now() + REVIEW_RETRY_MS;
      setReading(false);
    }
  }
  useInterval(
    () => {
      if (endsAt !== null && pageShown() && Date.now() >= Math.max(endsAt, nextTry.current)) void renew();
    },
    endsAt === null ? null : REVIEW_LOOK_MS,
  );

  return { settled, reading, failed: shown !== null && failedFor === shown, renew };
}

export function RenewedNotice({ was, now, market }: { was: PriceShown | null; now: PriceShown; market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  if (was === null) return null;
  const quote = market.quoteAsset;
  const at = (price: string) => priceAtTick(price, market.tickSize);
  return (
    <p className="lt-callout lt-callout-warn" role="alert" data-testid="venue-review-renewed">
      {[
        t('Price renewed'),
        was.price === now.price ? null : t('Worst price was', { was: displayAmount(was.price), now: displayAmount(now.price), quote }),
        was.fillsAt === now.fillsAt || was.fillsAt === null || now.fillsAt === null
          ? null
          : t('Fill price was', { was: at(was.fillsAt), now: at(now.fillsAt), quote }),
        was.size === now.size ? null : t('Size was', { was: was.size, now: now.size, base: deskName(market.baseAsset) }),
        was.orders === now.orders ? null : t('Orders was', { was: String(was.orders), now: String(now.orders) }),
        was.venue === now.venue || was.venue === null || now.venue === null ? null : t('Venue was', { was: was.venue, now: now.venue }),
        t('Check before confirm'),
      ]
        .filter((said) => said !== null)
        .join(' ')}
    </p>
  );
}
