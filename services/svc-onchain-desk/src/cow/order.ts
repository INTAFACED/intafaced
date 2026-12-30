import type { CowOrderOnChain } from '../chain/chain.js';
import type { CowOrderWire, TypedData } from '@intafaced/onchain-desk-contract';
import { hexOf, lowerHex } from '@intafaced/feature-kit';
import { concatHex, getAddress, hashTypedData, keccak256, numberToHex, sliceHex, stringToHex, toHex, type Address, type Hex } from 'viem';
import { CHAIN, COW } from '../chain/network.js';

export const ORDER_FIELDS = [
  { name: 'sellToken', type: 'address' },
  { name: 'buyToken', type: 'address' },
  { name: 'receiver', type: 'address' },
  { name: 'sellAmount', type: 'uint256' },
  { name: 'buyAmount', type: 'uint256' },
  { name: 'validTo', type: 'uint32' },
  { name: 'appData', type: 'bytes32' },
  { name: 'feeAmount', type: 'uint256' },
  { name: 'kind', type: 'string' },
  { name: 'partiallyFillable', type: 'bool' },
  { name: 'sellTokenBalance', type: 'string' },
  { name: 'buyTokenBalance', type: 'string' },
] as const;

export const DOMAIN = {
  name: 'Gnosis Protocol',
  version: 'v2',
  chainId: CHAIN.id,
  verifyingContract: COW.settlement.address,
} as const;

export const KIND_SELL = keccak256(stringToHex('sell'));
export const BALANCE_ERC20 = keccak256(stringToHex('erc20'));

const signedMessage = (order: CowOrderWire) => ({
  ...order,
  sellAmount: BigInt(order.sellAmount),
  buyAmount: BigInt(order.buyAmount),
  feeAmount: BigInt(order.feeAmount),
  sellToken: getAddress(order.sellToken),
  buyToken: getAddress(order.buyToken),
  receiver: getAddress(order.receiver),
  appData: hexOf(order.appData),
});

export function orderDigest(order: CowOrderWire): Hex {
  return hashTypedData({ domain: DOMAIN, types: { Order: ORDER_FIELDS }, primaryType: 'Order', message: signedMessage(order) });
}

/** CoW's number for an order: hash, owner, last second. */
export const uidOf = (digest: Hex, owner: Address, validTo: number): Hex =>
  lowerHex(concatHex([digest, owner, numberToHex(validTo, { size: 4 })]));

export function orderUid(order: CowOrderWire, owner: Address): Hex {
  return uidOf(orderDigest(order), owner, order.validTo);
}

export const digestInUid = (uid: Hex): Hex => sliceHex(uid, 0, 32);
export const validToInUid = (uid: Hex): number => Number.parseInt(uid.slice(-8), 16);

export function orderToSign(order: CowOrderWire): TypedData {
  return { domain: { ...DOMAIN }, types: { Order: ORDER_FIELDS.map((f) => ({ ...f })) }, primaryType: 'Order', message: { ...order } };
}

const CANCEL_FIELDS = [{ name: 'orderUids', type: 'bytes[]' }] as const;

export function cancellationToSign(uid: Hex): TypedData {
  return {
    domain: { ...DOMAIN },
    types: { OrderCancellations: CANCEL_FIELDS.map((f) => ({ ...f })) },
    primaryType: 'OrderCancellations',
    message: { orderUids: [uid] },
  };
}

export function cancellationDigest(uid: Hex): Hex {
  return hashTypedData({
    domain: DOMAIN,
    types: { OrderCancellations: CANCEL_FIELDS },
    primaryType: 'OrderCancellations',
    message: { orderUids: [uid] },
  });
}

export interface Fee {
  readonly bps: number;
  readonly recipient: Address | null;
}

const partnerFee = (fee: Fee) => (fee.bps === 0 ? {} : { partnerFee: { volumeBps: fee.bps, recipient: fee.recipient } });
export const APP_CODE = 'intafaced-onchain-desk-test';

/** CoW stores this text; the order itself carries only its hash. The same input always gives the same text. */
export function orderAppData(fee: Fee): { document: string; hash: Hex } {
  const document = JSON.stringify({ appCode: APP_CODE, metadata: { ...partnerFee(fee) }, version: '1.16.0' });
  return { document, hash: keccak256(toHex(document)) };
}

/** Before each part trades, CoW's settlement asks the poller to fetch the money. */
export const FUNDING_GAS = 900_000;
export function planAppData(fee: Fee, poller: Address, fundingCall: Hex): { document: string; hash: Hex } {
  const document = JSON.stringify({
    appCode: APP_CODE,
    metadata: {
      hooks: { pre: [{ callData: fundingCall, gasLimit: String(FUNDING_GAS), target: poller }], version: '0.1.0' },
      ...partnerFee(fee),
    },
    version: '1.16.0',
  });
  return { document, hash: keccak256(toHex(document)) };
}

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
