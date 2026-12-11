import { encodeFunctionData, type Address, type Hex } from 'viem';
import { poolAbi } from './abi.js';
import { erc20ApprovalAbi } from '../chain/abi.js';
import { getAmountOut, priceImpactBps } from './math.js';

export interface UnsignedAmmCall {
  to: Address;
  data: Hex;
  value: '0';
  summary: string;
}

export function buildSwapExactIn(pool: Address, tokenIn: Address, amountIn: bigint, minAmountOut: bigint, to: Address): UnsignedAmmCall {
  return {
    to: pool,
    data: encodeFunctionData({
      abi: poolAbi,
      functionName: 'swapExactIn',
      args: [tokenIn, amountIn, minAmountOut, to],
    }),
    value: '0',
    summary: `swapExactIn pool=${pool} tokenIn=${tokenIn} amountIn=${amountIn.toString()} minOut=${minAmountOut.toString()}`,
  };
}

export function quoteExactIn(input: { amountIn: bigint; reserveIn: bigint; reserveOut: bigint; feeBps: number }): {
  amountOut: bigint;
  priceImpactBps: number;
} {
  const amountOut = getAmountOut(input.amountIn, input.reserveIn, input.reserveOut, input.feeBps);
  return {
    amountOut,
    priceImpactBps: priceImpactBps(input.amountIn, input.reserveIn, input.reserveOut, input.feeBps),
  };
}

export const MAX_UINT256 = (1n << 256n) - 1n;

function buildApprove(token: Address, spender: Address, amount: bigint, unlimited = false): UnsignedAmmCall {
  const value = unlimited ? MAX_UINT256 : amount;
  return {
    to: token,
    data: encodeFunctionData({ abi: erc20ApprovalAbi, functionName: 'approve', args: [spender, value] }),
    value: '0',
    summary: unlimited
      ? `approve UNLIMITED token=${token} spender=${spender}`
      : `approve token=${token} spender=${spender} amount=${value.toString()}`,
  };
}

export function buildRevoke(token: Address, spender: Address): UnsignedAmmCall {
  return {
    to: token,
    data: encodeFunctionData({ abi: erc20ApprovalAbi, functionName: 'approve', args: [spender, 0n] }),
    value: '0',
    summary: `revoke approval token=${token} spender=${spender}`,
  };
}

export interface ApprovalPlan {
  needsApproval: boolean;
  resetFirst: boolean;
  calls: UnsignedAmmCall[];
}

export function planApproval(input: {
  token: Address;
  spender: Address;
  amount: bigint;
  current: bigint;
  unlimited: boolean;
  directChangeReverts: boolean;
}): ApprovalPlan {
  if (input.current >= input.amount) return { needsApproval: false, resetFirst: false, calls: [] };
  const resetFirst = input.current > 0n && input.directChangeReverts;
  const calls = [
    ...(resetFirst ? [buildRevoke(input.token, input.spender)] : []),
    buildApprove(input.token, input.spender, input.amount, input.unlimited),
  ];
  return { needsApproval: true, resetFirst, calls };
}
