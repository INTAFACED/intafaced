/** What the wallet signs by itself to close a trade, held against the order that was reviewed. In a part of its own: only a close without a key needs it. */
import { isRecord } from '@intafaced/contracts/guards';
import { signedClose } from '@intafaced/contracts/signed-close';
import { exactKeys, sameDecimal, type OwnerActionContext } from './owner-action';

export interface OwnClose {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: string;
  /** The worst price it may close at. */
  readonly price: string;
  readonly clientOrderKey: string;
}

/** Exactly the reviewed order, and nothing beside it. */
export function isOwnClose(typedData: unknown, reviewed: OwnClose, context: OwnerActionContext): boolean {
  if (!context.test || !isRecord(typedData) || !exactKeys(typedData, ['domain', 'types', 'primaryType', 'message'])) return false;
  const { domain, types, primaryType, message } = typedData;
  const close = signedClose({ domain, types, primaryType, message }, context.owner);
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
