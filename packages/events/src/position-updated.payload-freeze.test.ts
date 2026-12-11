import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { amountSchema, signedAmountSchema, EVENT_CATALOG } from './catalog.js';

export const POSITION_UPDATED_REQUIRED_KEYS = [
  'positionId',
  'userId',
  'marketId',
  'symbol',
  'status',
  'side',
  'contracts',
  'entryPrice',
  'markPrice',
  'notional',
  'leverage',
  'collateral',
  'unrealizedPnl',
  'realizedPnl',
  'liquidationPrice',
  'marginMode',
  'fundingPaid',
  'ts',
] as const;

export const POSITION_UPDATED_OPTIONAL_KEYS = ['closingReason'] as const;

export const POSITION_UPDATED_MONEY_FIELDS = [
  'contracts',
  'entryPrice',
  'markPrice',
  'notional',
  'leverage',
  'collateral',
  'unrealizedPnl',
  'realizedPnl',
  'liquidationPrice',
  'fundingPaid',
] as const;


function payloadShape(): z.ZodObject<Record<string, z.ZodType>> {
  const schema = EVENT_CATALOG.positionUpdated.schema;
  if (!(schema instanceof z.ZodObject)) {
    throw new Error('positionUpdated payload must remain a ZodObject');
  }
  return schema;
}


describe('D26-P4-05 positionUpdated payload freeze', () => {
  it('keeps unsigned money on amountSchema and signed pnl and funding on signedAmountSchema', () => {
    const signed = new Set<string>(['unrealizedPnl', 'realizedPnl', 'fundingPaid']);
    for (const field of POSITION_UPDATED_MONEY_FIELDS) {
      let inner: z.ZodTypeAny = payloadShape().shape[field]!;
      while (inner instanceof z.ZodOptional || inner instanceof z.ZodNullable) {
        inner = inner.unwrap() as z.ZodTypeAny;
      }
      expect(inner).toBe(signed.has(field) ? signedAmountSchema : amountSchema);
    }
  });




});
