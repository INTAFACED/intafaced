import {
  QUANT_GRANT_INVALID,
  QUANT_PAPER_MANUAL_ORDER_UNSUPPORTED,
  QUANT_PERMISSION_DENIED,
  QUANT_RUN_IMMUTABLE,
  QUANT_RUN_NOT_FOUND,
  QUANT_TEAM_MEMBER_INVALID,
  QUANT_VERSION_NOT_FOUND,
  QuantError,
} from '../errors.js';
import { QUANT_PAPER_LIST_MAX } from '@intafaced/contracts/quant-algo';
import { QUANT_SUPPORT_GRANT_MAX_SECONDS, QUANT_SUPPORT_GRANT_MIN_SECONDS } from '@intafaced/contracts/quant-team';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  QUANT_TEAM_GET,
  QUANT_TEAM_GRANT,
  QUANT_TEAM_LOCK,
  QUANT_TEAM_OPEN,
  QUANT_TEAM_ORDER,
  QUANT_TEAM_PAPER_RUNS,
  QUANT_TEAM_REMOVE,
  QUANT_TEAM_SAVE,
  QUANT_TEAM_SET,
  QUANT_TEAM_SHARED,
  QUANT_TEAM_STOP,
  QUANT_TEAM_UNLOCK,
} from '@intafaced/contracts/quant-team-procedures';
import { idempotencyConflict } from '../studio/keys.js';
import { z } from 'zod';
import { quantRefusal, toTrpc, type QuantCore } from './core.js';

export function teamRoutes(core: QuantCore) {
  const {
    strategies,
    runs,
    now,
    presentPaper,
    releaseNoteOf,
    accountOf,
    team,
    ownStrategy,
    lockView,
    teamOf,
    sharedStrategy,
    sharedView,
    editableBy,
    takeEditLock,
  } = core;
  return router({
    get: mountRecord(
      QUANT_TEAM_GET,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await ownStrategy(accountId, input.strategyId);
          return await teamOf(accountId, found.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    set: mountRecord(
      QUANT_TEAM_SET,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await ownStrategy(accountId, input.strategyId);
          const memberId = input.memberId.trim().toLowerCase();
          if (!z.string().guid().safeParse(memberId).success) {
            throw new QuantError(QUANT_TEAM_MEMBER_INVALID, 'memberId — not an account id');
          }
          if (memberId === accountId.toLowerCase()) {
            throw new QuantError(QUANT_TEAM_MEMBER_INVALID, 'memberId — the owner already has every permission');
          }
          await team.upsert({
            strategyId: found.id,
            ownerId: accountId,
            memberId,
            role: input.role,
            liveControl: input.liveControl,
            at: new Date(now()),
          });
          return await teamOf(accountId, found.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    remove: mountRecord(
      QUANT_TEAM_REMOVE,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await ownStrategy(accountId, input.strategyId);
          await team.remove({ strategyId: found.id, memberId: input.memberId.toLowerCase() });
          return await teamOf(accountId, found.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    grant: mountRecord(
      QUANT_TEAM_GRANT,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await ownStrategy(accountId, input.strategyId);
          if (input.seconds < QUANT_SUPPORT_GRANT_MIN_SECONDS || input.seconds > QUANT_SUPPORT_GRANT_MAX_SECONDS) {
            throw new QuantError(
              QUANT_GRANT_INVALID,
              `seconds — a support grant lasts from ${QUANT_SUPPORT_GRANT_MIN_SECONDS} to ${QUANT_SUPPORT_GRANT_MAX_SECONDS} seconds`,
            );
          }
          await team.createGrant({
            strategyId: found.id,
            ownerId: accountId,
            key: `quant.grant:${found.id}:${input.seq}`,
            at: new Date(now()),
            seconds: input.seconds,
          });
          return await teamOf(accountId, found.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    shared: mountRecord(
      QUANT_TEAM_SHARED,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input?.accountId);
          const rows = await team.sharedWith(accountId);
          const out = [];
          for (const row of rows) {
            const found = await strategies.get({ accountId: row.ownerId, id: row.strategyId });
            if (!found || found.deletedAt) continue;
            out.push({
              strategyId: found.id,
              ownerId: row.ownerId,
              name: found.name,
              version: found.version,
              role: row.role,
              liveControl: row.liveControl,
            });
          }
          return { accountId, strategies: out };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    open: mountRecord(
      QUANT_TEAM_OPEN,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const { member, found } = await sharedStrategy(accountId, input.strategyId);
          return await sharedView(accountId, member, found);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    save: mountRecord(
      QUANT_TEAM_SAVE,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const { member, found } = await sharedStrategy(accountId, input.strategyId);
          if (member.role !== 'edit') {
            throw new QuantError(QUANT_PERMISSION_DENIED, 'this strategy is shared with you to view only, so you cannot save it');
          }
          const key = `quant.team.save:${found.id}:${accountId}:v${input.baseVersion}`;
          const prior = await strategies.replay(found.accountId, key);
          if (prior?.operation === 'revise') return await sharedView(accountId, member, prior.response);
          if (prior) idempotencyConflict(prior.operation);
          await takeEditLock(found.id, accountId);
          const base = found.versions.find((row) => row.version === input.baseVersion);
          if (!base) throw new QuantError(QUANT_VERSION_NOT_FOUND, `version ${input.baseVersion} not found`);
          const { version: _v, createdAt: _c, ...draft } = base;
          const saved = await strategies.revise({
            accountId: found.accountId,
            id: found.id,
            idempotencyKey: key,
            draft: { ...draft, name: input.name.trim(), releaseNote: releaseNoteOf(input.releaseNote) },
          });
          return await sharedView(accountId, member, saved);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    lock: mountRecord(
      QUANT_TEAM_LOCK,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const strategyId = await editableBy(accountId, input.strategyId);
          return lockView(await takeEditLock(strategyId, accountId), accountId);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    unlock: mountRecord(
      QUANT_TEAM_UNLOCK,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const strategyId = await editableBy(accountId, input.strategyId);
          await team.releaseLock({ strategyId, holderId: accountId });
          return lockView(await team.lock(strategyId), accountId);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    paperRuns: mountRecord(
      QUANT_TEAM_PAPER_RUNS,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const { found } = await sharedStrategy(accountId, input.strategyId);
          const rows = await runs.paperRuns({ userId: found.accountId, strategyId: found.id, limit: QUANT_PAPER_LIST_MAX });
          return {
            runs: rows.map((row) => ({
              runId: row.run.id,
              strategyId: row.run.strategyId ?? '',
              strategyVersion: row.run.strategyVersion ?? 1,
              state: row.run.finished ? ('stopped' as const) : ('running' as const),
              startedAt: row.run.started,
              stoppedAt: row.run.finished,
              cash: row.settings.cash,
              feed: row.settings.feed,
            })),
            counts: [],
          };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    order: mountRecord(
      QUANT_TEAM_ORDER,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const { member, found } = await sharedStrategy(accountId, input.strategyId);
          if (!member.liveControl) {
            throw new QuantError(
              QUANT_PERMISSION_DENIED,
              'you were given no live control of this strategy, so you cannot send its runs a manual order; nothing was sent',
            );
          }
          const paper = await runs.paperRun({ userId: found.accountId, id: input.runId });
          if (!paper || paper.run.strategyId !== found.id) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          throw new QuantError(
            QUANT_PAPER_MANUAL_ORDER_UNSUPPORTED,
            'a paper run trades only by its own rules and takes no manual order; nothing was sent',
          );
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    stop: mountRecord(
      QUANT_TEAM_STOP,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const { member, found } = await sharedStrategy(accountId, input.strategyId);
          if (!member.liveControl) {
            throw new QuantError(
              QUANT_PERMISSION_DENIED,
              'you were given no live control of this strategy, so you cannot stop its runs; nothing was stopped',
            );
          }
          const paper = await runs.paperRun({ userId: found.accountId, id: input.runId });
          if (!paper || paper.run.strategyId !== found.id) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          if (!paper.run.finished) {
            try {
              await runs.finish({
                id: paper.run.id,
                userId: found.accountId,
                outcome: 'stopped',
                stored: { detail: null, response: { stopped: true } },
              });
            } catch (err) {
              if (!(err instanceof QuantError) || err.code !== QUANT_RUN_IMMUTABLE) throw err;
            }
          }
          const stopped = await runs.paperRun({ userId: found.accountId, id: input.runId });
          if (!stopped) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          return await presentPaper(found.accountId, stopped);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
  });
}
