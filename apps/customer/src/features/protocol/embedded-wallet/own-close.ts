/** What the wallet signs by itself, held against what was reviewed. In a part of its own: only a close or a cancel without a key needs it. */
import { isRecord } from '@intafaced/contracts/guards';
import { signedClose, signedTakeBack } from '@intafaced/contracts/signed-close';
import { exactKeys, sameDecimal, type OwnerActionContext } from './owner-action';

export interface OwnClose {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: string;
  /** The worst price it may close at. */
  readonly price: string;
  readonly clientOrderKey: string;
}

const partsOf = (typedData: unknown, { test }: OwnerActionContext) => {
  if (!test || !isRecord(typedData) || !exactKeys(typedData, ['domain', 'types', 'primaryType', 'message'])) return null;
  const { domain, types, primaryType, message } = typedData;
  return { domain, types, primaryType, message };
};

/** Exactly the reviewed order, and nothing beside it. */
export function isOwnClose(typedData: unknown, reviewed: OwnClose, context: OwnerActionContext): boolean {
  const typed = partsOf(typedData, context);
  const close = typed && signedClose(typed, context.owner);
  return (
    close !== null &&
    close.venue === context.venueId &&
    close.symbol === reviewed.symbol &&
    close.side === reviewed.side &&
    sameDecimal(close.amount, reviewed.amount) &&
    sameDecimal(close.price, reviewed.price) &&
    close.clientOrderKey === reviewed.clientOrderKey
  );
}

type Waiting = { readonly symbol: string; readonly venueClientOrderId: string };
/** Exactly the orders that were reviewed, and no other one with them. */
export function isOwnTakeBack(typedData: unknown, reviewed: readonly Waiting[], context: OwnerActionContext): boolean {
  const typed = partsOf(typedData, context);
  const back = typed && signedTakeBack(typed, context.owner);
  const nameOf = ({ symbol, venueClientOrderId }: Waiting) => `${symbol} ${venueClientOrderId.toLowerCase()}`;
  return back !== null && back.venue === context.venueId && back.orders.map(nameOf).join() === reviewed.map(nameOf).join();
}
