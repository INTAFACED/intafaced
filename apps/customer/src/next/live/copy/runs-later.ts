/** More dollars, or a fresh start, while its file is still on the way (`runs.ts`). Whoever looks at what stands there, or presses, brings it. */
import type { RunsAnswer, RunsPart } from '../../plug/runs';
import { asks, UNSENT, type Later } from '../later';

const LOST: RunsAnswer = { result: 'refused', words: UNSENT.words };

export function runsLater(runs: Later<RunsPart>): RunsPart {
  const ask = asks<RunsPart, RunsAnswer>(runs, LOST);
  return {
    now: runs.live((part) => part.now),
    add: (dollars) => ask((part) => part.add(dollars)),
    begin: (dollars) => ask((part) => part.begin(dollars)),
    back: (id) => ask((part) => part.back(id)),
  };
}
