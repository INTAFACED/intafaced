import type { CowOrderWire } from '@intafaced/onchain-desk-contract';
import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  keccak256,
  zeroHash,
  type Address,
  type Hex,
} from 'viem';
import type { RepeatOrder } from '../app.js';
import { COW, tokenAt, type Token } from '../chain/network.js';
import { ONE } from '../money.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI, POLLER_ABI, REPEAT_ABI, TOKEN_ABI } from './abi.js';

/** A repeated or a stop order: what CoW calls a conditional order, plus the schedule that lets each part be fetched from the wallet. */
export interface PlanParams {
  readonly handler: Address;
  readonly salt: Hex;
  readonly staticInput: Hex;
}

const PARAMS = [
  {
    type: 'tuple',
    components: [
      { name: 'handler', type: 'address' },
      { name: 'salt', type: 'bytes32' },
      { name: 'staticInput', type: 'bytes' },
    ],
  },
] as const;

/** The number under which CoW's contract keeps the order. */
export const planId = (params: PlanParams): Hex => keccak256(encodeAbiParameters(PARAMS, [params]));

export function scheduleId({ funder, handler, account, salt }: { funder: Address; handler: Address; account: Address; salt: Hex }): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'bytes32' }],
      [funder, handler, account, salt],
    ),
  );
}

const REPEAT = [
  {
    type: 'tuple',
    components: [
      { name: 'sellToken', type: 'address' },
      { name: 'buyToken', type: 'address' },
      { name: 'receiver', type: 'address' },
      { name: 'sellPerPart', type: 'uint256' },
      { name: 'leastPerPart', type: 'uint256' },
      { name: 'parts', type: 'uint32' },
      { name: 'firstAt', type: 'uint32' },
      { name: 'every', type: 'uint32' },
      { name: 'openFor', type: 'uint32' },
      { name: 'toleranceBps', type: 'uint16' },
      { name: 'appData', type: 'bytes32' },
    ],
  },
] as const;

export interface RepeatTerms {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly receiver: Address;
  readonly sellPerPart: bigint;
  readonly leastPerPart: bigint;
  readonly parts: number;
  readonly firstAt: number;
  readonly every: number;
  readonly openFor: number;
  readonly toleranceBps: number;
  readonly appData: Hex;
}
export const encodeRepeat = (terms: RepeatTerms): Hex => encodeAbiParameters(REPEAT, [terms]);

const STOP = [
  {
    type: 'tuple',
    components: [
      { name: 'sellToken', type: 'address' },
      { name: 'buyToken', type: 'address' },
      { name: 'sellAmount', type: 'uint256' },
      { name: 'buyAmount', type: 'uint256' },
      { name: 'appData', type: 'bytes32' },
      { name: 'receiver', type: 'address' },
      { name: 'isSellOrder', type: 'bool' },
      { name: 'isPartiallyFillable', type: 'bool' },
      { name: 'validTo', type: 'uint32' },
      { name: 'sellTokenPriceOracle', type: 'address' },
      { name: 'buyTokenPriceOracle', type: 'address' },
      { name: 'strike', type: 'int256' },
      { name: 'maxTimeSinceLastOracleUpdate', type: 'uint256' },
    ],
  },
] as const;

export interface StopTerms {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly sellAmount: bigint;
  readonly buyAmount: bigint;
  readonly appData: Hex;
  readonly receiver: Address;
  readonly isSellOrder: boolean;
  readonly isPartiallyFillable: boolean;
  readonly validTo: number;
  readonly sellTokenPriceOracle: Address;
  readonly buyTokenPriceOracle: Address;
  /** Bought tokens for one sold token, with 18 decimals. */
  readonly strike: bigint;
  readonly maxTimeSinceLastOracleUpdate: bigint;
}
export const encodeStop = (terms: StopTerms): Hex => encodeAbiParameters(STOP, [terms]);

/** More is refused when an order is made, and an order made elsewhere with a billion parts must not fill our memory. */
export const MOST_PARTS = 1_000;

const MOST_UNITS = 2n ** 112n - 1n;
const LAST_SECOND = 2 ** 32 - 1;
const BPS = 10_000n;

/** What a customer chooses for a repeated order. Everything else in it follows. */
export type RepeatChoice = Omit<RepeatTerms, 'sellToken' | 'buyToken'> & { readonly sell: Token; readonly buy: Token };
/** The one place where this desk makes the terms of a repeated order. Reading one back goes through here as well. Throws what is wrong. */
export function makeRepeat(c: RepeatChoice, limits: RepeatOrder): RepeatTerms {
  const { sell, buy, ...rest } = c;
  const wrong = (what: string) => new Error(`not an order of this desk: ${what}`);
  if (sell === buy) throw wrong('two equal tokens');
  if (c.sellPerPart <= 0n || c.sellPerPart > MOST_UNITS || c.leastPerPart > MOST_UNITS) throw wrong('amount');
  if (c.parts < 1 || c.parts > MOST_PARTS) throw wrong('parts');
  if (c.openFor < 1 || c.openFor > c.every || c.openFor > limits.maxOpenFor) throw wrong('open time');
  if (c.firstAt + c.every * c.parts > LAST_SECOND) throw wrong('end');
  if (c.toleranceBps > limits.maxToleranceBps) throw wrong('tolerance');
  return { ...rest, sellToken: sell.address, buyToken: buy.address };
}

export interface StopChoice {
  readonly sell: Token;
  readonly buy: Token;
  readonly receiver: Address;
  readonly sellAmount: bigint;
  /** Bought tokens for one sold token, with 18 decimals. */
  readonly strike: bigint;
  readonly slippageBps: number;
  readonly validTo: number;
  readonly appData: Hex;
}
/** What the stop is worth at its trigger, in the bought token. */
export const worthAt = (c: Pick<StopChoice, 'sell' | 'buy' | 'sellAmount' | 'strike'>): bigint =>
  (c.sellAmount * c.strike * 10n ** BigInt(c.buy.decimals)) / (ONE * 10n ** BigInt(c.sell.decimals));
/** The one place where this desk makes the terms of a stop. Reading one back goes through here as well. Throws what is wrong. */
export function makeStop(c: StopChoice): StopTerms {
  const wrong = (what: string) => new Error(`not an order of this desk: ${what}`);
  if (c.sell === c.buy) throw wrong('two equal tokens');
  if (c.sellAmount <= 0n || c.sellAmount > MOST_UNITS || c.strike <= 0n) throw wrong('amount');
  if (c.slippageBps < 0 || c.slippageBps > Number(BPS)) throw wrong('slippage');
  const buyAmount = (worthAt(c) * (BPS - BigInt(c.slippageBps))) / BPS;
  if (buyAmount <= 0n || buyAmount > MOST_UNITS) throw wrong('it brings nothing');
  return {
    sellToken: c.sell.address,
    buyToken: c.buy.address,
    sellAmount: c.sellAmount,
    buyAmount,
    appData: c.appData,
    receiver: c.receiver,
    isSellOrder: true,
    isPartiallyFillable: false,
    validTo: c.validTo,
    sellTokenPriceOracle: c.sell.feed,
    buyTokenPriceOracle: c.buy.feed,
    strike: c.strike,
    maxTimeSinceLastOracleUpdate: BigInt(Math.max(c.sell.maxPriceAge, c.buy.maxPriceAge)),
  };
}
/** The slippage that gives this amount, if there is one. */
function slippageOf(c: Pick<StopChoice, 'sell' | 'buy' | 'sellAmount' | 'strike'>, buyAmount: bigint): number {
  const worth = worthAt(c);
  if (worth <= 0n || buyAmount > worth) throw new Error('not an order of this desk: more than it is worth');
  return Number(BPS - (buyAmount * BPS + worth - 1n) / worth);
}

/** What was agreed, read back from the chain. */
export type Terms = ({ kind: 'repeat' } & RepeatTerms) | ({ kind: 'stop' } & StopTerms);

/**
 * Null unless it is an order this desk could have made, word for word: what a customer can choose is read from it, the order is made
 * anew from that alone, and the two must be the same bytes. So a stop that may trade in pieces, one that pays by another rule, or one
 * with another price feed is not read, and nothing in this service has to think about it. Who is paid is left to `isOwn`.
 */
export function readTerms(params: PlanParams, repeatOrders: readonly RepeatOrder[]): Terms | null {
  const handler = params.handler.toLowerCase();
  const given = params.staticInput.toLowerCase();
  try {
    const limits = repeatOrders.find((r) => r.address.toLowerCase() === handler);
    if (limits !== undefined) {
      const [{ sellToken, buyToken, ...rest }] = decodeAbiParameters(REPEAT, params.staticInput);
      const [sell, buy] = [tokenAt(sellToken), tokenAt(buyToken)];
      if (sell === undefined || buy === undefined) return null;
      const made = makeRepeat({ ...rest, sell, buy }, limits);
      return encodeRepeat(made) === given ? { kind: 'repeat', ...made } : null;
    }
    if (handler === COW.stopOrder.address.toLowerCase()) {
      const [t] = decodeAbiParameters(STOP, params.staticInput);
      const [sell, buy] = [tokenAt(t.sellToken), tokenAt(t.buyToken)];
      if (sell === undefined || buy === undefined || t.sellAmount > MOST_UNITS) return null;
      const chosen = {
        sell,
        buy,
        receiver: t.receiver,
        sellAmount: t.sellAmount,
        strike: t.strike,
        validTo: t.validTo,
        appData: t.appData,
      };
      const made = makeStop({ ...chosen, slippageBps: slippageOf(chosen, t.buyAmount) });
      return encodeStop(made) === given ? { kind: 'stop', ...made } : null;
    }
  } catch {
    // Not terms, or none of ours.
  }
  return null;
}

/** The order at CoW that a stop gives. It is the same from the first second to the last, so it is known before it is ever offered. */
export const orderOfStop = (terms: StopTerms): CowOrderWire => ({
  sellToken: getAddress(terms.sellToken),
  buyToken: getAddress(terms.buyToken),
  receiver: getAddress(terms.receiver),
  sellAmount: terms.sellAmount.toString(),
  buyAmount: terms.buyAmount.toString(),
  validTo: terms.validTo,
  appData: terms.appData,
  feeAmount: '0',
  kind: 'sell',
  partiallyFillable: false,
  sellTokenBalance: 'erc20',
  buyTokenBalance: 'erc20',
});

/** The last second at which any part of it can trade. */
export const endOf = (terms: Terms): number =>
  terms.kind === 'stop' ? terms.validTo : terms.firstAt + (terms.parts - 1) * terms.every + terms.openFor - 1;

export interface Call {
  readonly target: Address;
  readonly callData: Hex;
  readonly allowFailure?: boolean;
}

/** One transaction of the wallet that makes its own order account do these things. Creates the account if it is new. */
export function throughAccount(calls: readonly Call[]): Hex {
  return encodeFunctionData({
    abi: ACCOUNTS_ABI,
    functionName: 'executeOwnHooks',
    args: [
      calls.map((c) => ({
        target: c.target,
        value: 0n,
        callData: c.callData,
        allowFailure: c.allowFailure ?? false,
        isDelegateCall: false,
      })),
    ],
  });
}

export const approve = (token: Address, spender: Address, units: bigint): Call => ({
  target: token,
  callData: encodeFunctionData({ abi: TOKEN_ABI, functionName: 'approve', args: [spender, units] }),
});

/** `allow`: what the account lets CoW take in all, its other running orders included. Null leaves that as it is. */
export function startCalls(input: {
  params: PlanParams;
  epoch: bigint;
  wallet: Address;
  account: Address;
  sellToken: Address;
  allow: bigint | null;
}): Call[] {
  const { params, epoch, wallet, account } = input;
  return [
    ...(input.allow === null ? [] : [approve(input.sellToken, COW.vaultRelayer.address, input.allow)]),
    {
      target: COW.composable.address,
      callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'create', args: [params, true] }),
    },
    {
      target: COW.poller.address,
      callData: encodeFunctionData({
        abi: POLLER_ABI,
        functionName: 'registerFromShed',
        args: [{ ...params, authEpoch: epoch, funder: wallet, owner: account }],
      }),
    },
  ];
}

export const removeCall = (id: Hex): Call => ({
  target: COW.composable.address,
  callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'remove', args: [id] }),
});

/** Ends all orders that the account agreed to with one number. */
export const removeManyCall: Call = {
  target: COW.composable.address,
  callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'setRoot', args: [zeroHash, { location: 0n, data: '0x' }] }),
};

export const revokeCall = (
  params: Pick<PlanParams, 'handler' | 'salt'>,
  { epoch, wallet, account }: { epoch: bigint; wallet: Address; account: Address },
): Call => ({
  target: COW.poller.address,
  callData: encodeFunctionData({
    abi: POLLER_ABI,
    functionName: 'revokeFromShed',
    args: [params.handler, wallet, account, params.salt, epoch],
  }),
});

/** Makes the whole transaction fail when the account holds another amount by the time it is sent. The check is in our own contract. */
export const balanceCheck = (contract: Address, { token, account, units }: { token: Address; account: Address; units: bigint }): Call => ({
  target: contract,
  callData: encodeFunctionData({ abi: REPEAT_ABI, functionName: 'requireBalance', args: [token, account, units] }),
});

export const transferCall = (
  token: Address,
  { to, units, allowFailure = false }: { to: Address; units: bigint; allowFailure?: boolean | undefined },
): Call => ({
  target: token,
  callData: encodeFunctionData({ abi: TOKEN_ABI, functionName: 'transfer', args: [to, units] }),
  allowFailure,
});

export const fundingCall = (schedule: Hex): Hex => encodeFunctionData({ abi: POLLER_ABI, functionName: 'pollFunds', args: [schedule] });
