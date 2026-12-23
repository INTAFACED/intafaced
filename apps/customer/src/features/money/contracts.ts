import { z } from 'zod';
import { decimalSchema as money, parseAmount } from '../../shared/money';
import type { ruleSchema } from './contracts-earn';
import type { sharedPotCardSchema, sorterSchema } from './contracts-spaces';
import { BANK_SPACES_CLEAR_BILLS_POT, BANK_SPACES_SET_BILLS_POT } from '@intafaced/contracts/bank-spaces-procedures';
import { BANK_SHARED_POTS_INVITE } from '@intafaced/contracts/bank-shared-pots-procedures';

export * from './contracts-accounts';
export * from './contracts-payments';
export * from './contracts-spaces';
export * from './contracts-earn';
export * from './contracts-statements';
export * from './contracts-cards';
export * from './contracts-ramps';
export * from './contracts-analytics';

export const bankReads = {} as const;
export const bankWrites = {} as const;

export function bankWriteForReview(
  procedure: string,
  input: Record<string, unknown>,
  answer: z.ZodType<unknown> = z.unknown(),
): z.ZodType<unknown> {
  const exact = (returned: string | null, sent: unknown) =>
    returned !== null && typeof sent === 'string' && money.safeParse(sent).success && parseAmount(returned) === parseAmount(sent);
  return answer.refine((data) => {
    switch (procedure) {
      case 'earn.deposit':
      case 'earn.withdraw':
        return (data as { positionId: string }).positionId === input.positionId;
      case 'autoInvest.createRoundUp': {
        const row = data as z.infer<typeof ruleSchema>;
        return (
          z.string().guid().safeParse(row.id).success &&
          z.string().datetime({ offset: true }).safeParse(row.createdAt).success &&
          row.kind === 'card_roundup' &&
          row.status === 'active' &&
          row.assetId === input.assetId &&
          row.targetPoolId === (input.targetPoolId ?? null) &&
          (row.targetSpaceId ?? null) === (input.targetSpaceId ?? null) &&
          exact(row.amount, input.granularity) &&
          row.threshold === null &&
          row.buyAssetId === null &&
          row.cadence === null &&
          row.nextRunAt === null
        );
      }
      case 'sorter.create': {
        const row = data as z.infer<typeof sorterSchema>,
          legs = Array.isArray(input.legs) ? (input.legs as Array<{ spaceId: unknown; shareBp: unknown }>) : [];
        return (
          row.id === input.sorterId &&
          row.status === 'active' &&
          row.assetId === input.assetId &&
          row.legs.length === legs.length &&
          row.legs.every((leg, i) => leg.spaceId === legs[i]!.spaceId && leg.shareBp === legs[i]!.shareBp)
        );
      }
      case 'spaces.setBillsPot': {
        const row = data as z.infer<(typeof BANK_SPACES_SET_BILLS_POT)['output']>;
        return row.spaceId === input.spaceId && row.fallback === input.fallback;
      }
      case 'spaces.clearBillsPot':
        return (data as z.infer<(typeof BANK_SPACES_CLEAR_BILLS_POT)['output']>).spaceId === input.spaceId;
      case 'sharedPots.linkCard':
        return (data as z.infer<typeof sharedPotCardSchema>).cardId === input.cardId;
      case 'sharedPots.freezeCard':
        return (data as z.infer<typeof sharedPotCardSchema>).status === 'frozen';
      case 'sharedPots.invite': {
        const row = data as z.infer<(typeof BANK_SHARED_POTS_INVITE)['output']>;
        return row.inviteId === input.inviteId && row.spaceId === input.spaceId && row.role === input.role;
      }
      case 'sorter.cancel': {
        const row = data as z.infer<typeof sorterSchema>;
        return row.id === input.sorterId && row.status === 'cancelled';
      }
      default:
        return true;
    }
  });
}
