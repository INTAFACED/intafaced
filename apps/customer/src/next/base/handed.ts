/** What another tab handed over of a recorded change, for whatever page comes first. The recording itself is in `recorded.ts`. */
import type { Outcome } from './recorded';

let handed: Outcome | null = null;
/** Something was decided on the desk, and Home hasn't shown it yet. */
export const outcomeWaits = (): boolean => handed !== null;
export const handOver = (outcome: Outcome): void => void (handed = outcome);
export function handedOver(): Outcome | null {
  const it = handed;
  handed = null;
  return it;
}
