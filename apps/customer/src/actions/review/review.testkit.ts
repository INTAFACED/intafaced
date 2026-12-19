import { act } from 'react';
import type { Guard } from '@intafaced/contracts/actions/guard';
import { accountRefSchema, makeRef, type Ref } from '@intafaced/contracts/actions/ref';
import type { ReviewedOrder, VenueReviewReady } from '@intafaced/contracts/trade-venue-review-procedures';

export const TEST_ACCOUNT = accountRefSchema.parse(`acc-${'0'.repeat(31)}1`);

export const testPositionRef = (venue: string, symbol: string, side: 'long' | 'short'): Ref =>
  makeRef({ kind: 'position', account: TEST_ACCOUNT, venue, symbol, side, opened: '2026-12-01T00:00:00.000Z' });

export interface ReviewFacts {
  readonly target: Ref;
  readonly order: ReviewedOrder;
  readonly preview: VenueReviewReady['preview'];
  readonly version?: string;
  readonly pending?: VenueReviewReady['pending'];
  readonly position?: VenueReviewReady['position'];
}

export function reviewReady({ target, order, preview, version = 'flat', pending = null, position }: ReviewFacts): VenueReviewReady {
  const guard: Guard = {
    account: TEST_ACCOUNT,
    target: { ref: target, version },
    side: order.side,
    size: order.amount,
    reduceOnly: order.reduceOnly,
    worstPrice: order.price,
    maxFee: '0.25',
    quotedAt: '2026-12-13T00:00:00.000Z',
    maxAgeMs: 60_000,
    deadline: '2026-12-13T00:02:00.000Z',
  };
  return {
    state: 'ready',
    order,
    guard,
    preview,
    price: { best: order.price, asOf: preview.asOf },
    position: position ?? { before: null, after: { side: order.side === 'buy' ? 'long' : 'short', size: order.amount } },
    pending,
  };
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const painted = () =>
  act(async () => {
    await frame();
    await frame();
    await frame();
  });

export function byAPerson<E extends Event>(event: E): E {
  Object.defineProperty(event, 'isTrusted', { value: true });
  return event;
}

export const press = (button: HTMLButtonElement) =>
  act(async () => {
    button.dispatchEvent(byAPerson(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));
  });

export async function confirmReview(button: HTMLButtonElement): Promise<void> {
  await painted();
  await press(button);
}
