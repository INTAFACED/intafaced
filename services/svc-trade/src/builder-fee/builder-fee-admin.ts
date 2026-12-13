import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  TRADE_BUILDER_ACCOUNT_MODE,
  TRADE_BUILDER_RECOVERY,
  TRADE_BUILDER_RECOVERY_RECORD,
  TRADE_BUILDER_RECOVERY_WITHDRAW,
} from '@intafaced/contracts/trade-builder-mode-procedures';
import { BuilderFeeReconError, type BuilderFeeRecon } from './builder-fee-recon.js';
import { BuilderModeError, type BuilderModeAlert, type BuilderModeCheck } from './builder-mode.js';
import { BuilderRecoveryError, type BuilderRecovery, type BuilderRecoveryView } from './builder-recovery.js';

export interface BuilderAccountModeView extends BuilderModeCheck {
  readonly asOf: Date;
  readonly alerts: readonly BuilderModeAlert[];
}

export interface BuilderFeeReconReader {
  recon(from: Date, to: Date): Promise<BuilderFeeRecon>;
  accountMode?(): Promise<BuilderAccountModeView>;
  readonly recovery?: BuilderRecovery;
}

const iso = z.string().datetime({ offset: true });

const builderModeRefusalOf: RefusalOf = (err) => {
  if (!(err instanceof BuilderModeError)) return undefined;
  const code = err.code === 'trade.user_venue_off' ? 'SERVICE_UNAVAILABLE' : 'PRECONDITION_FAILED';
  return { code: err.code, error: new TRPCError({ code, message: `${err.message} [${err.code}]`, cause: err }) };
};

const builderRecoveryRefusalOf: RefusalOf = (err) => {
  if (!(err instanceof BuilderRecoveryError)) return undefined;
  return { code: err.code, error: new TRPCError({ code: 'PRECONDITION_FAILED', message: `${err.message} [${err.code}]`, cause: err }) };
};

function builderRecoveryWire(view: BuilderRecoveryView) {
  const r = view.record;
  return {
    asOf: view.asOf.toISOString(),
    builder: view.builder,
    record: r ? { ...r, lastTestedAt: r.lastTestedAt.toISOString(), recordedAt: r.recordedAt.toISOString() } : null,
  };
}

function builderAccountModeWire(view: BuilderAccountModeView) {
  return {
    asOf: view.asOf.toISOString(),
    builder: view.builder,
    alerting: view.alerting,
    venues: view.venues.map((v) => ({ ...v, mode: v.mode.status === 'read' ? { ...v.mode, asOf: v.mode.asOf.toISOString() } : v.mode })),
    alerts: view.alerts.map((a) => ({ ...a, openedAt: a.openedAt.toISOString(), clearedAt: a.clearedAt?.toISOString() ?? null })),
  };
}

const actorOf = (ctx: { principal?: { userId: string } | null }): string => ctx.principal?.userId ?? 'unknown';

const inlineSchema1 = z.object({ from: iso, to: iso }).strict();

export function builderFeeAdminRouter(reader?: BuilderFeeReconReader) {
  const operator = scopedProcedure('admin:read');
  const recoveryDesk = (): BuilderRecovery => {
    if (!reader?.recovery) throw new BuilderRecoveryError('trade.builder_address_unset', 'our builder address is not set');
    return reader.recovery;
  };
  return router({
    builderFees: router({
      recon: operator.input(inlineSchema1).query(async ({ input }) => {
        if (!reader) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'builder_fee_recon_unconfigured' });
        try {
          return await reader.recon(new Date(input.from), new Date(input.to));
        } catch (error) {
          if (error instanceof BuilderFeeReconError) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `${error.message} [${error.code}]`, cause: error });
          }
          throw error;
        }
      }),
      accountMode: mountRecord(
        TRADE_BUILDER_ACCOUNT_MODE,
        async () => {
          if (!reader?.accountMode) throw new BuilderModeError('trade.user_venue_off', 'the user-venue door is off on this deployment');
          return builderAccountModeWire(await reader.accountMode());
        },
        builderModeRefusalOf,
      ),
      recovery: mountRecord(TRADE_BUILDER_RECOVERY, async () => builderRecoveryWire(await recoveryDesk().read()), builderRecoveryRefusalOf),
      recordRecovery: mountRecord(
        TRADE_BUILDER_RECOVERY_RECORD,
        async ({ ctx, input }) =>
          builderRecoveryWire(
            await recoveryDesk().record(actorOf(ctx), { method: input.method, lastTestedAt: new Date(input.lastTestedAt) }),
          ),
        builderRecoveryRefusalOf,
      ),
      withdrawRecovery: mountRecord(
        TRADE_BUILDER_RECOVERY_WITHDRAW,
        async ({ ctx, input }) => builderRecoveryWire(await recoveryDesk().withdraw(actorOf(ctx), input.recordId)),
        builderRecoveryRefusalOf,
      ),
    }),
  });
}
