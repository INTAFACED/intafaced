/** The way to the big dates of a chart. Their files come once there is a date to show, and until then nothing stands in their place. */
import { createElement, type JSX } from 'react';
import { still } from '../../base/known.ts';
import { known, useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import type { BigDates } from '../../plug/big-dates.ts';
import { later } from './later.tsx';
import type { DatesProps, NextDateProps } from './dates.tsx';

const NONE: Live<BigDates | null> = still({ is: 'known', value: null, at: 0 });
const Marks = later<DatesProps>(() => import('./dates.tsx').then((it) => it.Dates)),
  Ahead = later<NextDateProps>(() => import('./dates.tsx').then((it) => it.NextDate));
const useSome = (plug: Plug): boolean => !!known(useLive(plug.dates ?? NONE))?.dates.length;

/** The marks on the time axis of a chart. */
export function DateMarks(props: DatesProps): JSX.Element | null {
  const { is } = Marks.useWay(useSome(props.plug));
  return is ? createElement(is, props) : null;
}
/** What comes within a day, as a row. */
export function DateAhead(props: NextDateProps): JSX.Element | null {
  const { is } = Ahead.useWay(useSome(props.plug));
  return is ? createElement(is, props) : null;
}
