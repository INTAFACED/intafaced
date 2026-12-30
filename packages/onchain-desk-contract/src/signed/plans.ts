import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  pad,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from 'viem';
import { NETWORK } from '../network.js';
import type { Step } from '../schemas.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI, POLLER_ABI, REPEAT_ABI, SETTLEMENT_ABI, TOKEN_ABI } from './abi.js';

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

export const decodeRepeat = (staticInput: Hex): RepeatTerms => decodeAbiParameters(REPEAT, staticInput)[0];

const STOP = [
  {
    type: 'tuple',
    components: [
      { name: 'sellToken', type: 'address' },
      { name: 'buyToken', type: 'address' },
      { name: 'receiver', type: 'address' },
      { name: 'sellAmount', type: 'uint256' },
      { name: 'leastAmount', type: 'uint256' },
      { name: 'trigger', type: 'uint256' },
      { name: 'validTo', type: 'uint32' },
      { name: 'appData', type: 'bytes32' },
    ],
  },
] as const;

export interface StopTerms {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly receiver: Address;
  readonly sellAmount: bigint;
  readonly leastAmount: bigint;
  /** Bought tokens for one sold token, with 18 decimals. */
  readonly trigger: bigint;
  readonly validTo: number;
  readonly appData: Hex;
}
export const encodeStop = (terms: StopTerms): Hex => encodeAbiParameters(STOP, [terms]);
export const decodeStop = (staticInput: Hex): StopTerms => decodeAbiParameters(STOP, staticInput)[0];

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
    ...(input.allow === null ? [] : [approve(input.sellToken, NETWORK.cow.vaultRelayer, input.allow)]),
    {
      target: NETWORK.cow.composable,
      callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'create', args: [params, true] }),
    },
    {
      target: NETWORK.cow.poller,
      callData: encodeFunctionData({
        abi: POLLER_ABI,
        functionName: 'registerFromShed',
        args: [{ ...params, authEpoch: epoch, funder: wallet, owner: account }],
      }),
    },
  ];
}

export const removeCall = (id: Hex): Call => ({
  target: NETWORK.cow.composable,
  callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'remove', args: [id] }),
});

/** Ends all orders that the account agreed to with one number. */
export const removeManyCall: Call = {
  target: NETWORK.cow.composable,
  callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'setRoot', args: [zeroHash, { location: 0n, data: '0x' }] }),
};

export const revokeCall = (
  params: Pick<PlanParams, 'handler' | 'salt'>,
  { epoch, wallet, account }: { epoch: bigint; wallet: Address; account: Address },
): Call => ({
  target: NETWORK.cow.poller,
  callData: encodeFunctionData({
    abi: POLLER_ABI,
    functionName: 'revokeFromShed',
    args: [params.handler, wallet, account, params.salt, epoch],
  }),
});

/** Not an order: only the number that CoW's contract keeps under it counts, one for each wallet, and up with each time money came home. */
const HOME = { handler: zeroAddress, salt: pad('0x01') } as const;
export const homeId = (wallet: Address, account: Address): Hex => scheduleId({ funder: wallet, account, ...HOME });
/**
 * Makes one draft of bringing money home good for one time, and an earlier draft worthless once a later one went out: with another number than the
 * contract keeps by then, the whole transaction fails. The amount alone can't tell, because it may be the same again.
 */
export const homeCall = (at: { epoch: bigint; wallet: Address; account: Address }): Call => revokeCall(HOME, at);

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

/** Makes a signed order impossible, from the wallet that signed it. */
export const invalidateCall = (uid: Hex): Call => ({
  target: NETWORK.cow.settlement,
  callData: encodeFunctionData({ abi: SETTLEMENT_ABI, functionName: 'invalidateOrder', args: [uid] }),
});
/** The order account of this wallet, as CoW's own contract names it. */
export const accountCall = (wallet: Address): Call => ({
  target: NETWORK.cow.accounts,
  callData: encodeFunctionData({ abi: ACCOUNTS_ABI, functionName: 'proxyOf', args: [wallet] }),
});
/** Whether the order account has agreed to this order: 32 bytes that end in 1. */
export const isPlacedCall = (account: Address, id: Hex): Call => ({
  target: NETWORK.cow.composable,
  callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'singleOrders', args: [account, id] }),
});
/** One permission of the wallet itself. It goes out only while the earlier one is there. */
export function permissionStep(
  token: Address,
  { wallet, spender, now, units, label }: { wallet: Address; spender: Address; now: bigint; units: bigint; label: string },
): Step {
  const [set, ask] = [approve(token, spender, units), allowanceCall(token, { owner: wallet, spender })];
  return {
    label,
    to: set.target,
    data: set.callData,
    value: '0',
    onlyIf: { to: ask.target, data: ask.callData, result: toHex(now, { size: 32 }) },
  };
}
export const allowanceCall = (token: Address, { owner, spender }: { owner: Address; spender: Address }): Call => ({
  target: token,
  callData: encodeFunctionData({ abi: TOKEN_ABI, functionName: 'allowance', args: [owner, spender] }),
});
