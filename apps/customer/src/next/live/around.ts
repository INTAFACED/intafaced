/** The day around one person, in one file: the market, their price alerts, and what they were told. No page needs it to stand (`around-later.ts`). */
import type { Live } from '../plug';
import type { Letter } from '../plug/letters';
import type { MarketsPart } from '../plug/markets';
import { createAlerts, type AlertsDeps } from './alerts';
import { createDaily } from './daily';
import { createDay } from './markets/day';
import { withAnswers } from './you/answers';
import { createInbox } from './you/inbox';

type DayDeps = Parameters<typeof createDay>[0];
export interface AroundDeps extends Pick<DayDeps, 'lists' | 'holds' | 'waits' | 'words'>, Pick<MarketsPart, 'swap'> {
  readonly alerts: AlertsDeps;
  readonly inbox: Parameters<typeof createInbox>[0];
  readonly letters: Live<readonly Letter[]>;
  readonly answersRead: Parameters<typeof withAnswers>[2];
}
export interface Around {
  readonly daily: MarketsPart;
  start(): () => void;
  /** Another account stands there: what was told of a copy left with it. */
  anew(): void;
}

export function createAround({ lists, holds, waits, words, swap, letters, answersRead, ...deps }: AroundDeps): Around {
  const { userId } = deps.inbox;
  const alerts = createAlerts(deps.alerts);
  const day = createDay({ lists, alerts, holds, waits, words });
  const { anew, ...inbox } = createInbox(deps.inbox);
  return {
    daily: createDaily({ userId, lists, alerts, swap, inbox: withAnswers(inbox, letters, answersRead, userId), ...day.part }),
    start: day.start,
    anew,
  };
}
