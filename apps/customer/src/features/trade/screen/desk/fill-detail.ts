import type { Trade } from '@intafaced/exchange-contract/schemas';

export function fillRole(fill: Pick<Trade, 'takerOrMaker'>): 'maker' | 'taker' | null {
  return fill.takerOrMaker === 'maker' || fill.takerOrMaker === 'taker' ? fill.takerOrMaker : null;
}

export function fillRebate(fill: Pick<Trade, 'rebate'>): { cost: string; currency: string; rate: string } | null {
  return fill.rebate ?? null;
}

export function fillZeroFee(
  fill: Pick<Trade, 'fee'> | { readonly fee: { readonly cost: string; readonly currency: string } | null },
): boolean {
  return fill.fee !== null && /^0+(\.0+)?$/.test(fill.fee.cost);
}

export function fillFeeRate(fill: Pick<Trade, 'fee'>): string | null {
  return fill.fee?.rate ?? null;
}
