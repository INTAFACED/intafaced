/** The form for an alert that follows more than a price. Its arithmetic is as big as the chart's, so it comes with the first press on it. */
import { createElement, type JSX } from 'react';
import { later } from '../columns/later.tsx';
import type { ConditionProps } from './Condition.tsx';
import type { TellInsideProps } from './TellHere.tsx';

export const Condition = later<ConditionProps>(() => import('./Condition.tsx').then((m) => m.Condition));
const Tell = later<TellInsideProps>(() => import('./TellHere.tsx').then((m) => m.TellInside));
/** "Shall we tell you on this phone?", under an alert that was just set, and at their protected money. The alert's own words stand there already, so nothing waits in its place. */
export function TellInside(props: TellInsideProps): JSX.Element | null {
  const { is } = Tell.useWay(true);
  return is ? createElement(is, props) : null;
}
/** What the two choices say, on the Mac and on the phone. */
export const KINDS = [
  ['A price', 'price'],
  ['Indicator, funding, more', 'more'],
] as const;
