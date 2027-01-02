/** Two moments and what lies between them: of one wallet, and of several added up. A change, a sum since they last looked and a line are made of these. */
import type { Scaled } from '../../../data/decimal';
import type { Change, Missed } from '../../plug';
import { perObject } from '../store';
import { changeOf, type Moment } from './past';

export interface Span {
  readonly first: Moment;
  readonly last: Moment;
  readonly note: string | null;
  readonly misses?: true | Missed;
  /** What lies there now, while the moments are still those of before something moved that no list explains yet. */
  readonly lies?: Scaled;
}
export const changeIn = perObject(({ first, last, note, misses }: Span): Change => ({
  ...changeOf(first, last, note),
  ...(misses === undefined ? {} : { misses }),
}));
