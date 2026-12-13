import { PayError } from '../payment-service.js';
import { normaliseSubscriptionPath } from './mandate-product.js';

export const COLLECTION_METHODS = ['send_invoice', 'charge_automatically'] as const;
export type CollectionMethod = (typeof COLLECTION_METHODS)[number];

export function collectionMethodOf(path: string): CollectionMethod {
  return normaliseSubscriptionPath(path) === 'crypto_invoice' ? 'send_invoice' : 'charge_automatically';
}

class NotLiveCardRefusal extends PayError {
  readonly blockers = [{ code: 'rail.card' }] as const;
  constructor() {
    super('Card charging is not connected yet. The collection method was not changed.', 'pay.mandate_rail_absent', {
      notLive: 'rail.card',
    });
    this.name = 'NotLiveCardRefusal';
  }
}

export function assertCollectionMethodAvailable(method: CollectionMethod): void {
  if (method === 'charge_automatically') throw new NotLiveCardRefusal();
}
