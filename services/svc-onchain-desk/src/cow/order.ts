import { lower, type CowOrderOnChain } from '../chain/chain.js';
import type { CowOrderWire } from '@intafaced/onchain-desk-contract';
import { getAddress, keccak256, sliceHex, stringToHex, type Address, type Hex } from 'viem';

/** What the wallet signs stands in the contract package, because the screen holds it against the same. */
export {
  APP_CODE,
  cancellationDigest,
  cancellationToSign,
  DOMAIN,
  FUNDING_GAS,
  ORDER_FIELDS,
  orderAppData,
  orderDigest,
  orderOf,
  orderToSign,
  orderUid,
  planAppData,
  uidOf,
  type Fee,
} from '@intafaced/onchain-desk-contract/signed';

export const KIND_SELL = keccak256(stringToHex('sell'));
export const BALANCE_ERC20 = keccak256(stringToHex('erc20'));
export const digestInUid = (uid: Hex): Hex => sliceHex(uid, 0, 32);
export const ownerInUid = (uid: Hex): Address => lower(sliceHex(uid, 32, 52));
export const validToInUid = (uid: Hex): number => Number.parseInt(uid.slice(-8), 16);

/** An order as the contracts give it, in the shape CoW's order book takes. Null when it is of a kind this desk does not make. */
export function onTheWire(o: CowOrderOnChain): CowOrderWire | null {
  if (o.kind !== KIND_SELL || o.partiallyFillable || o.sellTokenBalance !== BALANCE_ERC20 || o.buyTokenBalance !== BALANCE_ERC20)
    return null;
  return {
    sellToken: getAddress(o.sellToken),
    buyToken: getAddress(o.buyToken),
    receiver: getAddress(o.receiver),
    sellAmount: o.sellAmount.toString(),
    buyAmount: o.buyAmount.toString(),
    validTo: o.validTo,
    appData: o.appData,
    feeAmount: o.feeAmount.toString(),
    kind: 'sell',
    partiallyFillable: false,
    sellTokenBalance: 'erc20',
    buyTokenBalance: 'erc20',
  };
}
