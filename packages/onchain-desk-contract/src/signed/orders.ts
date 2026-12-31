import { concatHex, getAddress, hashTypedData, keccak256, numberToHex, stringToHex, type Address, type Hex } from 'viem';
import { NETWORK } from '../network.js';
import type { CowOrderWire, TypedData } from '../schemas.js';
import { hexOf, lowerHex } from './hex.js';

/** What a wallet signs here, and nothing else: an order, the end of one order, and the proof that the wallet is this person's. */
export const DOMAIN = {
  name: 'Gnosis Protocol',
  version: 'v2',
  chainId: NETWORK.chainId,
  verifyingContract: NETWORK.cow.settlement,
} as const;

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

export function orderDigest(order: CowOrderWire): Hex {
  const message = {
    ...order,
    sellAmount: BigInt(order.sellAmount),
    buyAmount: BigInt(order.buyAmount),
    feeAmount: BigInt(order.feeAmount),
    sellToken: getAddress(order.sellToken),
    buyToken: getAddress(order.buyToken),
    receiver: getAddress(order.receiver),
    appData: hexOf(order.appData),
  };
  return hashTypedData({ domain: DOMAIN, types: { Order: ORDER_FIELDS }, primaryType: 'Order', message });
}

/** CoW's number for an order: hash, owner, last second. */
export const uidOf = (digest: Hex, owner: Address, validTo: number): Hex =>
  lowerHex(concatHex([digest, owner, numberToHex(validTo, { size: 4 })]));
export const orderUid = (order: CowOrderWire, owner: Address): Hex => uidOf(orderDigest(order), owner, order.validTo);

export const orderToSign = (order: CowOrderWire): TypedData => ({
  domain: { ...DOMAIN },
  types: { Order: ORDER_FIELDS.map((f) => ({ ...f })) },
  primaryType: 'Order',
  message: { ...order },
});

/** An order of this desk: it sells all of it or nothing, from the wallet's own balance, to the wallet itself. */
export const orderOf = (is: {
  sellToken: Address;
  buyToken: Address;
  wallet: Address;
  sellUnits: bigint;
  buyUnits: bigint;
  validTo: number;
  appData: Hex;
}): CowOrderWire => ({
  sellToken: is.sellToken,
  buyToken: is.buyToken,
  receiver: getAddress(is.wallet),
  sellAmount: is.sellUnits.toString(),
  buyAmount: is.buyUnits.toString(),
  validTo: is.validTo,
  appData: is.appData,
  feeAmount: '0',
  kind: 'sell',
  partiallyFillable: false,
  sellTokenBalance: 'erc20',
  buyTokenBalance: 'erc20',
});

const CANCEL_FIELDS = [{ name: 'orderUids', type: 'bytes[]' }] as const;
export const cancellationToSign = (uid: Hex): TypedData => ({
  domain: { ...DOMAIN },
  types: { OrderCancellations: CANCEL_FIELDS.map((f) => ({ ...f })) },
  primaryType: 'OrderCancellations',
  message: { orderUids: [uid] },
});
export const cancellationDigest = (uid: Hex): Hex =>
  hashTypedData({
    domain: DOMAIN,
    types: { OrderCancellations: CANCEL_FIELDS },
    primaryType: 'OrderCancellations',
    message: { orderUids: [uid] },
  });

export const PROOF_DOMAIN = { name: 'INTAFACED', version: '1', chainId: NETWORK.chainId } as const;
export const PROOF_TYPES = {
  WalletProof: [
    { name: 'statement', type: 'string' },
    { name: 'wallet', type: 'address' },
    { name: 'account', type: 'string' },
    { name: 'at', type: 'uint256' },
  ],
} as const;
export const PROVES = 'I use this wallet in my INTAFACED account. This moves no money and allows nothing.';
export const proofToSign = ({ person, wallet, at }: { person: string; wallet: Address; at: number }): TypedData => ({
  domain: { ...PROOF_DOMAIN },
  types: { WalletProof: PROOF_TYPES.WalletProof.map((f) => ({ ...f })) },
  primaryType: 'WalletProof',
  message: { statement: PROVES, wallet: getAddress(wallet), account: person, at: String(at) },
});

export interface Fee {
  readonly bps: number;
  readonly recipient: string | null;
}
const partnerFee = (fee: Fee) =>
  fee.bps === 0 ? {} : { partnerFee: { volumeBps: fee.bps, recipient: fee.recipient?.toLowerCase() ?? null } };
export const APP_CODE = 'intafaced-onchain-desk-test';
const filed = (document: string): { document: string; hash: Hex } => ({ document, hash: keccak256(stringToHex(document)) });

/** CoW stores this text, which holds our fee; the order itself carries only its hash. The same input always gives the same text. */
export const orderAppData = (fee: Fee): { document: string; hash: Hex } =>
  filed(JSON.stringify({ appCode: APP_CODE, metadata: { ...partnerFee(fee) }, version: '1.16.0' }));

/** Before each part trades, CoW's settlement asks the poller to fetch the money. */
export const FUNDING_GAS = 900_000;
export const planAppData = (fee: Fee, fundingCall: Hex): { document: string; hash: Hex } =>
  filed(
    JSON.stringify({
      appCode: APP_CODE,
      metadata: {
        hooks: { pre: [{ callData: fundingCall, gasLimit: String(FUNDING_GAS), target: NETWORK.cow.poller }], version: '0.1.0' },
        ...partnerFee(fee),
      },
      version: '1.16.0',
    }),
  );
