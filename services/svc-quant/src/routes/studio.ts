import { QUANT_SIGNAL_RULES_SANDBOX, QUANT_VERSION_NOT_FOUND, QuantError } from '../errors.js';
import { assertStudioListLimit } from '../studio/list-limit.js';
import { buildSavedStrategy } from '../studio/save.js';
import { compileSignalRules } from '../studio/modules.js';
import { draftOf } from '../studio/repository.js';
import { idempotencyConflict, requireClientStrategyId, requireIdempotencyKey } from '../studio/keys.js';
import { publicJurisdictionProcedure, router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  QUANT_STUDIO_COMPILE,
  QUANT_STUDIO_DELETE,
  QUANT_STUDIO_DIFF,
  QUANT_STUDIO_GET,
  QUANT_STUDIO_LIST,
  QUANT_STUDIO_LIST_DELETED,
  QUANT_STUDIO_ORGANISE,
  QUANT_STUDIO_RESTORE,
  QUANT_STUDIO_SAVE,
  QUANT_STUDIO_UPDATE,
} from '@intafaced/contracts/quant-studio-procedures';
import { requireStudioOperator } from '../studio/scope.js';
import { runSandbox } from '../sandbox/run.js';
import { trackRun } from '../runs/track.js';
import { versionDiff } from '../studio/diff.js';
import { withQuantSpan } from '../tracing.js';
import { z } from 'zod';
import {
  environmentInput,
  runOutput,
  organisationOf,
  quantRefusal,
  toTrpc,
  strategyDetail,
  sandboxBody,
  accountField,
  writeKeyField,
  clientIdField,
  missingStrategy,
  type QuantCore,
} from './core.js';
import { QUANT_STUDIO_OPERATOR_LIST } from '@intafaced/contracts/quant-studio-records';

export function studioRoutes(core: QuantCore) {
  const { strategies, runs, approvals, approvedVersionsOf, runLimitsFor, runDeps, releaseNoteOf, replayOf, accountOf, refuseWhileLocked } =
    core;
  return router({
    save: mountRecord(
      QUANT_STUDIO_SAVE,
      async ({ input, ctx }) =>
        withQuantSpan('quant.studio.save', { language: 'javascript' }, async () => {
          try {
            const accountId = accountOf(ctx, input.accountId);
            const prior = await replayOf(accountId, input.idempotencyKey);
            if (prior?.operation === 'create') return prior.response;
            if (prior) idempotencyConflict(prior.operation);
            const built = buildSavedStrategy(input, 'studio_pending');
            const releaseNote = releaseNoteOf(input.releaseNote);
            return await strategies.create({
              accountId,
              clientStrategyId: requireClientStrategyId(input.clientStrategyId),
              idempotencyKey: requireIdempotencyKey(input.idempotencyKey),
              draft: { ...draftOf(built), releaseNote },
            });
          } catch (err) {
            toTrpc(err);
          }
        }),
      quantRefusal,
    ),

    compile: mountRecord(
      QUANT_STUDIO_COMPILE,
      ({ input, ctx }) => {
        try {
          accountOf(ctx, input.accountId);
          const compiled = compileSignalRules(input.modules);
          return { source: compiled.source, inputs: compiled.inputs.map((row) => ({ ...row })) };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    list: mountRecord(
      QUANT_STUDIO_LIST,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input?.accountId);
          const limit = assertStudioListLimit(input?.limit);
          const page = await strategies.list({ accountId, limit, cursor: input?.cursor });
          return { strategies: page.strategies.slice(0, limit), nextCursor: page.nextCursor };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    get: mountRecord(
      QUANT_STUDIO_GET,
      async ({ input, ctx }) => {
        try {
          const found = await strategies.get({ accountId: accountOf(ctx, input.accountId), id: input.id });
          if (!found) missingStrategy();
          const [policy, rows] = await Promise.all([approvals.policy(found.accountId), approvals.approvals(found.id)]);
          return {
            ...found,
            liveApproval: { required: policy?.required === true, approvedVersions: await approvedVersionsOf(found, rows) },
          };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    update: mountRecord(
      QUANT_STUDIO_UPDATE,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const prior = await replayOf(accountId, input.idempotencyKey);
          if (prior?.operation === 'revise') return prior.response;
          if (prior) idempotencyConflict(prior.operation);
          const existing = await strategies.get({ accountId, id: input.id });
          if (!existing) missingStrategy();
          await refuseWhileLocked(accountId, existing.id);
          const built = buildSavedStrategy(input, input.id);
          const releaseNote = releaseNoteOf(input.releaseNote);
          return await strategies.revise({
            accountId,
            id: input.id,
            idempotencyKey: requireIdempotencyKey(input.idempotencyKey),
            draft: { ...draftOf(built), releaseNote },
          });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    delete: mountRecord(
      QUANT_STUDIO_DELETE,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const prior = await replayOf(accountId, input.idempotencyKey);
          if (prior?.operation === 'delete') return prior.response;
          if (prior) idempotencyConflict(prior.operation);
          const existing = await strategies.get({ accountId, id: input.id });
          if (!existing) missingStrategy();
          return await strategies.softDelete({
            accountId,
            id: input.id,
            idempotencyKey: requireIdempotencyKey(input.idempotencyKey),
          });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    diff: mountRecord(
      QUANT_STUDIO_DIFF,
      async ({ input, ctx }) => {
        try {
          const found = await strategies.get({ accountId: accountOf(ctx, input.accountId), id: input.id });
          if (!found) missingStrategy();
          const from = found.versions.find((row) => row.version === input.from);
          const to = found.versions.find((row) => row.version === input.to);
          if (!from || !to) {
            throw new QuantError(QUANT_VERSION_NOT_FOUND, `version — ${!from ? input.from : input.to} is not a version of this strategy`);
          }
          return versionDiff(from, to);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    organise: mountRecord(
      QUANT_STUDIO_ORGANISE,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const prior = await replayOf(accountId, input.idempotencyKey);
          if (prior?.operation === 'organise') return prior.response;
          if (prior) idempotencyConflict(prior.operation);
          const head = organisationOf(input);
          return await strategies.organise({ accountId, id: input.id, idempotencyKey: requireIdempotencyKey(input.idempotencyKey), head });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    restore: mountRecord(
      QUANT_STUDIO_RESTORE,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const prior = await replayOf(accountId, input.idempotencyKey);
          if (prior?.operation === 'restore') return prior.response;
          if (prior) idempotencyConflict(prior.operation);
          return await strategies.restore({ accountId, id: input.id, idempotencyKey: requireIdempotencyKey(input.idempotencyKey) });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    listDeleted: mountRecord(
      QUANT_STUDIO_LIST_DELETED,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input?.accountId);
          const limit = assertStudioListLimit(input?.limit);
          const page = await strategies.listDeleted({ accountId, limit, cursor: input?.cursor });
          return { strategies: page.strategies.slice(0, limit), nextCursor: page.nextCursor };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    clone: publicJurisdictionProcedure('quant', 'fiat')
      .input(
        z
          .object({
            id: z.string().min(1).optional(),
            strategyId: z.string().min(1).optional(),
            name: z.string().min(1).max(128).optional(),
            ...accountField,
            ...writeKeyField,
            ...clientIdField,
          })
          .merge(environmentInput),
      )
      .output(strategyDetail)
      .mutation(async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const prior = await replayOf(accountId, input.idempotencyKey);
          if (prior?.operation === 'create') return prior.response;
          if (prior) idempotencyConflict(prior.operation);
          const strategyId = input.strategyId?.trim() || input.id?.trim() || '';
          if (!strategyId) throw new QuantError('quant.params_invalid', 'strategyId is unset');
          const found = await strategies.get({ accountId, id: strategyId });
          if (!found) missingStrategy();
          const name = `${found.name} copy`;
          if (name.length > 128) throw new QuantError('quant.params_invalid', 'strategy name is longer than 128 characters');
          const built = buildSavedStrategy(
            {
              name,
              blocks: found.blocks,
              modules: found.modules,
              risk: found.risk,
              cash: found.cash,
              environment: input.environment ?? found.environment,
              presentedAs: input.presentedAs ?? found.environment,
            },
            'studio_pending',
          );
          return await strategies.create({
            accountId,
            clientStrategyId: requireClientStrategyId(input.clientStrategyId),
            idempotencyKey: requireIdempotencyKey(input.idempotencyKey),
            draft: draftOf(built),
          });
        } catch (err) {
          toTrpc(err);
        }
      }),

    run: publicJurisdictionProcedure('quant', 'fiat')
      .input(z.object({ id: z.string().min(1), ...accountField, ...writeKeyField }).merge(environmentInput))
      .output(runOutput)
      .mutation(async ({ input, ctx }) =>
        withQuantSpan('quant.studio.run', { language: 'javascript' }, async () => {
          try {
            const accountId = accountOf(ctx, input.accountId);
            const found = await strategies.get({ accountId, id: input.id });
            if (!found) missingStrategy();
            if (found.modules) {
              throw new QuantError(QUANT_SIGNAL_RULES_SANDBOX, 'signal rules run on bars in a backtest, not in the sandbox');
            }
            const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
            const run = await runLimitsFor(accountId);
            return await trackRun(
              runs,
              {
                userId: accountId,
                idempotencyKey,
                kind: 'sandbox',
                strategyId: found.id,
                strategyVersion: found.version,
              },
              async () =>
                runSandbox(
                  {
                    language: found.language,
                    source: found.source,
                    cash: found.cash,
                    environment: input.environment ?? found.environment,
                    presentedAs: input.presentedAs ?? found.environment,
                  },
                  runDeps(run),
                ),
              (value, err) => ({
                detail: err || !value ? null : sandboxBody(value),
                response: err ? null : value,
              }),
            );
          } catch (err) {
            toTrpc(err);
          }
        }),
      ),

    operatorList: mountRecord(
      QUANT_STUDIO_OPERATOR_LIST,
      async ({ input, ctx }) => {
        try {
          requireStudioOperator(ctx);
          const limit = assertStudioListLimit(input?.limit);
          const page = await strategies.operatorList({ limit });
          return {
            strategies: page.strategies.slice(0, limit),
            quarantineCount: page.quarantineCount,
          };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
  });
}
