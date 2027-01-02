/**
 * What a chart needs of its volume profiles, its sessions and the VWAPs on it before it can work one out. Who set up none never loads their arithmetic
 * (`counts.ts`).
 */
import type { Anchors, lineAt, valuesAt } from './anchors.ts';
import type { FITS, LONGEST, sessionsIn } from './city-sessions.ts';
import type { drawProfile, FineCandles, firstFrom, pricesOf, profileOf } from './profile.ts';

export interface Counts {
  readonly Anchors: typeof Anchors;
  readonly lineAt: typeof lineAt;
  readonly valuesAt: typeof valuesAt;
  readonly FITS: typeof FITS;
  readonly LONGEST: typeof LONGEST;
  readonly sessionsIn: typeof sessionsIn;
  readonly FineCandles: typeof FineCandles;
  readonly firstFrom: typeof firstFrom;
  readonly profileOf: typeof profileOf;
  readonly drawProfile: typeof drawProfile;
  readonly pricesOf: typeof pricesOf;
}
let all: Counts | null = null;
/** Null: it isn't here yet. What does it comes with the first chart that has one. */
export const counts = (): Counts | null => all;
export const countsBy = (them: Counts): void => void (all = them);
