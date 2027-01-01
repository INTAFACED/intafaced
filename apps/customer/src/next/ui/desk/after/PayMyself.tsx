/**
 * "Pay myself" on a trade that closed with a win: its figures and its review are the ones of the phone and of Home (`rooms/payday/win-row.tsx`).
 * This file only knows who is asked and where the press leads, so that the desk's first download carries no reckoning.
 */
import { createElement } from 'react';
import { add, cmp } from '../../../base/dec';
import type { Trade } from '../../../plug';
import { later } from '../../columns/later.tsx';
import { usePlug } from '../core';
import type { PayLineProps } from './PayLine';

const WEEK = 7 * 86_400_000;
const Line = later<PayLineProps>(() => import('./PayLine').then((m) => m.PayLine));

/** Trades that closed with one press are one sum: a loss among them is taken off first. Nothing is drawn where there is nothing to pay. */
export function PayMyself({ of, as, or = null }: { of: readonly Trade[] } & Pick<PayLineProps, 'as' | 'or'>) {
  const p = usePlug(),
    net = add('0', ...of.map((t) => t.result)),
    closedAt = Math.min(...of.map((t) => t.closedAt)),
    may = p.mode === 'practice' && !p.borrowed && !!p.payPlan && of.length > 0 && cmp(net, '0') > 0 && Date.now() - closedAt <= WEEK,
    way = Line.useWay(may);
  if (!may || way.failed) return or;
  return way.is ? createElement(way.is, { net, closedAt, as, or }) : null;
}
