/** The form for an alert that follows more than a price. Its arithmetic is as big as the chart's, so it comes with the first press on it. */
import { later } from '../columns/later.tsx';
import type { ConditionProps } from './Condition.tsx';

export const Condition = later<ConditionProps>(() => import('./Condition.tsx').then((m) => m.Condition));
/** What the two choices say, on the Mac and on the phone. */
export const KINDS = [
  ['A price', 'price'],
  ['Indicator, funding, more', 'more'],
] as const;
