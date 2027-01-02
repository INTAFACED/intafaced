/** When the few things are published that move whole markets, as their publishers list them. Our service reads them for everybody. */
import type { BigDateKind, BigDateSource } from '@intafaced/contracts/trade-big-dates-procedures';
import type { Time } from '../plug.ts';

export type { BigDateKind };
export interface BigDate {
  readonly kind: BigDateKind;
  readonly at: Time;
  readonly source: BigDateSource;
  /** It was published for this moment before. Null: it never stood elsewhere. */
  readonly was: Time | null;
  /** Its publisher doesn't list it any more, and no other in its place. */
  readonly gone: boolean;
}
export interface BigDateFrom {
  readonly id: BigDateSource;
  readonly name: string;
  readonly url: string;
  /** `late`: it couldn't be read since `readAt`. `changed`: it has another schedule now, and nobody here has read that one. */
  readonly state: 'read' | 'late' | 'changed';
  readonly readAt: Time;
  /** Published once a year: a later move doesn't show in it. */
  readonly yearly: boolean;
  /** The last date it lists. */
  readonly until: Time;
}
export interface BigDates {
  /** The earliest first. */
  readonly dates: readonly BigDate[];
  readonly sources: readonly BigDateFrom[];
}
