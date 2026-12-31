import { strategySwitch, type ByItself } from '../../venue/by-itself.js';
import type { LiveRunRecord } from './store.js';

type Run = Pick<LiveRunRecord, 'userId' | 'runId'>;
type Off = Pick<ByItself, 'off'>;

/** Whatever this run decided to open until now is not signed any more. It says nothing about what it decides after this. */
export const turnAway = (byItself: Off, r: Run): Promise<void> => byItself.off(r.userId, strategySwitch(r));

/**
 * The one door through which a run that may trade ends, whoever or whatever ends it. It waits for no lock of the run and for no word of the exchange:
 * the look that holds the lock can be the one that is about to send.
 *
 * Off comes first, so that an order on its way is turned away from the first moment on. Then it is written, and from there on nothing new is decided.
 * And off once more: between the two the run still read as on, so an order that was decided there counted the first off already.
 */
export async function ends<T>(byItself: Off, r: Run, write: () => Promise<T>): Promise<T> {
  await turnAway(byItself, r);
  const written = await write();
  await turnAway(byItself, r);
  return written;
}
