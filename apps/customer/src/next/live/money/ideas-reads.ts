/** How the ideas that trade by themselves are asked for, for a person's total (`ideas.ts`). */
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { api, read } from '../services';
import type { IdeaReads } from './ideas';

/** Its records come once somebody is asked for theirs: no page waits for them before it stands. */
const records = () => import('@intafaced/contracts/trade-strategy-runs-procedures');

/** As the page of an idea asks (`live/alone`), under the same names: then it is one read for both. */
const OFTEN = ['runs', 4_000, 3_000] as const;
/** For somebody who had none when they were last asked for. A start asks at once. */
const SELDOM = ['money', 60_000, 10_000] as const;
const RESULT_MS = 15_000;
/** One that is over changes no more, but for what is still being closed. */
export const OVER_MS = 10 * 60_000;
export const madeKey = (user: string, { runId, state }: Parameters<IdeaReads['result']>[1]): string =>
  `next-idea-made:${user}:${state === 'over' ? 'over' : 'on'}:${runId}`;

export const ideaReads: IdeaReads = {
  again: (user) => reloadVenueReads(`alone:${user}:${SELDOM[0]}`),
  list(user, often) {
    const [what, everyMs, retryMs] = often ? OFTEN : SELDOM;
    return read(
      `alone:${user}:${what}`,
      async (signal) => api.read().call((await records()).STRATEGY_RUNS_LIST, {}, { signal }),
      everyMs,
      undefined,
      retryMs,
    );
  },
  result(user, run) {
    const over = run.state === 'over';
    return read(
      madeKey(user, run),
      async (signal) => api.read().call((await records()).STRATEGY_RUNS_RESULT, { runId: run.runId }, { signal }),
      over ? OVER_MS : RESULT_MS,
      undefined,
      RESULT_MS,
    );
  },
};
