import type { Sql } from 'postgres';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { Amount } from '@intafaced/ledger-client';

export class PayGuardRefusal extends Error {
  constructor(
    readonly code: `pay.guard_${string}`,
    readonly kind: 'refused' | 'unavailable',
    readonly remaining?: Readonly<Record<string, string>>,
  ) {
    super(code);
    this.name = 'PayGuardRefusal';
  }
}

export function guardRefusalToTrpc(err: PayGuardRefusal): TRPCError {
  return new TRPCError({ code: err.kind === 'unavailable' ? 'SERVICE_UNAVAILABLE' : 'FORBIDDEN', message: err.code, cause: err });
}

const RETRYABLE_PG = new Set(['40001', '40P01']);

function toRefusal(error: unknown): unknown {
  if (error instanceof PayGuardRefusal) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && RETRYABLE_PG.has(code)) return error;
  const refusal = new PayGuardRefusal('pay.guard_unavailable', 'unavailable');
  Object.defineProperty(refusal, 'internal', { value: error, enumerable: false });
  return refusal;
}

export type GuardReplay = { readonly kind: 'fresh' | 'replay' };

export interface UserMoneyWithdrawalContext {
  readonly tx: Sql;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly fee?: Amount;
  readonly clientRef: string;
  readonly replay: GuardReplay;
}

/** What a withdrawal has to pass before its row is claimed. No withdraw path is in the code now; the check waits for it. */
export interface PayGuards {
  beforeUserMoneyWithdrawal(ctx: UserMoneyWithdrawalContext): Promise<void>;
}

export type PartialPayGuards = Partial<PayGuards>;

export function composeGuards(...parts: readonly PartialPayGuards[]): PayGuards {
  return {
    async beforeUserMoneyWithdrawal(ctx) {
      for (const part of parts) {
        try {
          await part.beforeUserMoneyWithdrawal?.(ctx);
        } catch (error) {
          throw toRefusal(error);
        }
      }
    },
  };
}
