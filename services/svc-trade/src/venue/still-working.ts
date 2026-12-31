import type { LiveRunStore } from '../quant/live-run/store.js';
import type { RecurringStore } from '../recurring/store.js';
import type { PlanStore } from './own-agent-plan-store.js';
import type { RunOwner } from './practice-runs.js';
import { sameOwner, type AgentUse } from './venue-bot-runtime.js';

const RULES: ReadonlySet<string> = new Set(['active', 'suspended_insufficient_funds']);
const RUNS: ReadonlySet<string> = new Set(['signing', 'running', 'unknown']);

/** How much of a person's still trades by itself on this wallet. Something that is only stopped for now goes on when they say so, and isn't counted. */
export function stillWorking(deps: {
  readonly uses: readonly (Pick<AgentUse, 'uses'> | null)[];
  readonly waitingFor: (userId: string, owner: string) => Promise<number>;
  readonly recurring: Pick<RecurringStore, 'listForUser'>;
  readonly liveRuns: Pick<LiveRunStore, 'listForUser'>;
  readonly plans: Pick<PlanStore, 'runningFor'>;
}) {
  return async ({ userId, venueId, owner }: RunOwner): Promise<number> => {
    const here = (one: { readonly venueId: string; readonly owner: string }) => one.venueId === venueId && sameOwner(one.owner, owner);
    const counts = await Promise.all([
      ...deps.uses.map((one) => one?.uses(userId, owner) ?? 0),
      deps.waitingFor(userId, owner),
      deps.recurring.listForUser(userId).then((all) => all.filter((rule) => here(rule) && RULES.has(rule.status)).length),
      deps.liveRuns.listForUser(userId).then((all) => all.filter((run) => here(run) && RUNS.has(run.state)).length),
      // A plan names a wallet only when it guards what stands there. The others trade on an account of their own, which play money doesn't have.
      deps.plans
        .runningFor(userId)
        .then(
          (all) => all.filter(({ rules }) => 'owner' in rules && typeof rules.owner === 'string' && sameOwner(rules.owner, owner)).length,
        ),
    ]);
    return counts.reduce((sum, one) => sum + one, 0);
  };
}
