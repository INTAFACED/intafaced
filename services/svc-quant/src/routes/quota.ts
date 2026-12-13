import { QUANT_QUOTA_RESOURCES } from '@intafaced/contracts/quant-algo';
import { router } from '@intafaced/contracts/trpc';
import { toTrpc, type QuantCore, quantRefusal } from './core.js';
import { QUANT_QUOTA_GET } from '@intafaced/contracts/quant-quota-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';

export function quotaRoutes(core: QuantCore) {
  const { quota, accountOf, team } = core;
  return router({
    get: mountRecord(
      QUANT_QUOTA_GET,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input?.accountId);
          const [applied, counts, collaborators] = await Promise.all([
            quota.applied(accountId),
            quota.counts(accountId),
            team.mostCollaborators(accountId),
          ]);
          const limits = applied ? await quota.limits(applied.name) : [];
          const used: Record<(typeof QUANT_QUOTA_RESOURCES)[number], bigint> = {
            strategies: counts.strategies,
            versions: counts.mostVersions,
            concurrent_runs: counts.running,
            paper_runs: counts.paperRuns,
            runs: counts.runs,
            log_lines: 0n,
            storage: counts.storage,
            collaborators,
            notifications: 0n,
          };
          return {
            profile: applied?.name ?? null,
            source: applied?.source ?? null,
            resources: QUANT_QUOTA_RESOURCES.map((resource) => {
              const limit = limits.find((row) => row.resource === resource)?.limit ?? null;
              return { resource, used: used[resource].toString(), limit: limit === null ? null : limit.toString() };
            }),
            asOf: new Date().toISOString(),
          };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
  });
}
