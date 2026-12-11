import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { MarkRequest, MarkSource, QuotedMarkSource } from './liquidation-tick.js';
import { DEFAULT_FUTURES_MARK_POLICY, acceptableForLiquidation, type FuturesQuotedMark, type MarkPolicy } from './mark-policy.js';

const MARK_CONSTRUCTIONS = ['index_plus_basis', 'median_of_three'] as const;
export type MarkConstruction = (typeof MARK_CONSTRUCTIONS)[number];

function indexPlusBasis(index: Amount, basis: Amount): Amount | null {
  const mark = index + basis;
  return mark > 0n ? mark : null;
}

function medianOfThree(a: Amount, b: Amount, c: Amount): Amount {
  const sorted = [a, b, c].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  return sorted[1]!;
}

export interface MarkConstructionInputs {
  readonly index: Amount | null;
  readonly basis: Amount | null;
  readonly mid: Amount | null;
  readonly last: Amount | null;
  readonly observedAt: Date;
}

function constructMark(selection: MarkConstruction, inputs: MarkConstructionInputs): Amount | null {
  if (inputs.index == null || inputs.basis == null || inputs.index <= 0n) return null;
  const anchored = indexPlusBasis(inputs.index, inputs.basis);
  if (anchored == null) return null;
  if (selection === 'index_plus_basis') return anchored;
  if (inputs.mid == null || inputs.last == null || inputs.mid <= 0n || inputs.last <= 0n) return null;
  return medianOfThree(anchored, inputs.mid, inputs.last);
}

export function markSourceWithConstruction(
  base: MarkSource,
  selection: MarkConstruction | null,
  inputs: (request: MarkRequest) => Promise<MarkConstructionInputs | null>,
  policy: MarkPolicy = DEFAULT_FUTURES_MARK_POLICY,
): MarkSource {
  if (selection === null) return base;
  const quote = async (request: MarkRequest): Promise<FuturesQuotedMark | null> => {
    const parts = await inputs(request);
    if (!parts) return null;
    const price = constructMark(selection, parts);
    if (price == null) return null;
    return {
      marketId: request.marketId,
      ...(request.symbol ? { symbol: request.symbol } : {}),
      price,
      asOf: parts.observedAt,
      quality: 'index',
    };
  };
  const constructed: QuotedMarkSource = {
    quote,
    async markPrice(request) {
      const q = await quote(request);
      if (!q || !acceptableForLiquidation(q, null, request.at, policy).ok) return null;
      return formatAmount(q.price);
    },
  };
  return constructed;
}
