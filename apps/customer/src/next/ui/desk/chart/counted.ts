/**
 * What a chart needs of its volume profiles, its sessions, its regressions and the VWAPs on it before it can work one out. Who set up none never loads their arithmetic
 * (`counts.ts`).
 */
import type { Anchors, drawAnchored, lineAt, valuesAt } from './anchors.ts';
import type { fitOf } from './fit.ts';
import type { FineCandles, drawProfile, pricesOf } from './profile.ts';
import type { drawTraded, keptOf, namesOf } from './volumes.ts';

export interface Counts {
  readonly Anchors: typeof Anchors;
  readonly drawAnchored: typeof drawAnchored;
  readonly lineAt: typeof lineAt;
  readonly valuesAt: typeof valuesAt;
  readonly fitOf: typeof fitOf;
  readonly FineCandles: typeof FineCandles;
  readonly drawProfile: typeof drawProfile;
  readonly pricesOf: typeof pricesOf;
  readonly drawTraded: typeof drawTraded;
  readonly namesOf: typeof namesOf;
  readonly keptOf: typeof keptOf;
}
let all: Counts | null = null;
/** Null: it isn't here yet. What does it comes with the first chart that has one. */
export const counts = (): Counts | null => all;
export const countsBy = (them: Counts): void => void (all = them);
