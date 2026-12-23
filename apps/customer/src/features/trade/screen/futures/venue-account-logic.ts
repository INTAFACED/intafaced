import { coinName } from '@intafaced/contracts/coin-name';
import type { VenueBuilderFeeRow, VenueFill, VenueFundingPayment, VenueLiquidation } from '../../venue-api';

export type VenueBill =
  | {
      readonly kind: 'funding';
      readonly venueRef: string;
      readonly symbol: string;
      readonly amount: string;
      readonly asset: string;
      readonly at: string;
    }
  | {
      readonly kind: 'close';
      readonly venueRef: string;
      readonly symbol: string;
      readonly amount: string;
      readonly asset: string;
      readonly at: string;
    }
  | {
      readonly kind: 'liquidation';
      readonly venueRef: string;
      readonly liquidationId: string;
      readonly symbol: string;
      readonly amount: string;
      readonly asset: string;
      readonly at: string;
    }
  | {
      readonly kind: 'builder_fee';
      readonly venueRef: string;
      readonly symbol: string;
      readonly amount: string;
      readonly asset: string;
      readonly at: string;
      readonly ledgerTxId: string | null;
      readonly ledgerStatus: VenueBuilderFeeRow['status'] | null;
    };

const isZero = (amount: string) => /^-?0*(\.0*)?$/.test(amount.trim());

export function billsOf(input: {
  readonly funding: readonly VenueFundingPayment[];
  readonly fills: readonly VenueFill[];
  readonly liquidations: readonly VenueLiquidation[];
  readonly builderFees: readonly VenueBuilderFeeRow[];
}): VenueBill[] {
  const ours = new Map(input.builderFees.map((r) => [r.fillId, r]));
  const bills: VenueBill[] = [];
  for (const p of input.funding)
    bills.push({ kind: 'funding', venueRef: p.paymentId, symbol: p.symbol, amount: p.amount, asset: coinName(p.asset), at: p.periodAt });
  for (const f of input.fills) {
    if (f.realisedPnl !== null)
      bills.push({ kind: 'close', venueRef: f.fillId, symbol: f.symbol, amount: f.realisedPnl, asset: f.feeAsset, at: f.filledAt });
    if (isZero(f.builderFee)) continue;
    const row = ours.get(f.fillId) ?? null;
    bills.push({
      kind: 'builder_fee',
      venueRef: f.fillId,
      symbol: f.symbol,
      amount: f.builderFee,
      asset: f.feeAsset,
      at: f.filledAt,
      ledgerTxId: row?.ledgerTxId ?? null,
      ledgerStatus: row?.status ?? null,
    });
  }
  for (const l of input.liquidations)
    for (const part of l.parts)
      bills.push({
        kind: 'liquidation',
        venueRef: part.partId,
        liquidationId: l.liquidationId,
        symbol: l.symbol,
        amount: part.fee,
        asset: part.feeAsset,
        at: part.liquidatedAt,
      });
  const order: Record<VenueBill['kind'], number> = { funding: 0, close: 1, liquidation: 2, builder_fee: 3 };
  return bills.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || order[a.kind] - order[b.kind]);
}
