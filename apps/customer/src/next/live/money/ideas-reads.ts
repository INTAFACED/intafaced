/** How the ideas that trade by themselves are asked for, for a person's total (`ideas.ts`). */
import { STRATEGY_RUNS_LIST, STRATEGY_RUNS_RESULT } from '@intafaced/contracts/trade-strategy-runs-procedures';
import { api, read } from '../services';
import type { IdeaReads } from './ideas';

/** As the page of an idea asks (`live/alone`), under the same names: then it is one read for both. */
const OFTEN = ['runs', 4_000, 3_000] as const;
/** For somebody who had none when they were last asked for. A start asks at once. */
const SELDOM = ['money', 60_000, 10_000] as const;
const RESULT_MS = 15_000;
/** One that is over changes no more, but for what is still being closed. */
const OVER_MS = 10 * 60_000;

export const ideaReads: IdeaReads = {
  list(user, often) {
    const [what, everyMs, retryMs] = often ? OFTEN : SELDOM;
    return read(`alone:${user}:${what}`, (signal) => api.read().call(STRATEGY_RUNS_LIST, {}, { signal }), everyMs, undefined, retryMs);
  },
  result(user, { runId, state }) {
    const over = state === 'over';
    return read(
      `next-idea-made:${user}:${over ? 'over' : 'on'}:${runId}`,
      (signal) => api.read().call(STRATEGY_RUNS_RESULT, { runId }, { signal }),
      over ? OVER_MS : RESULT_MS,
      undefined,
      RESULT_MS,
    );
  },
};
