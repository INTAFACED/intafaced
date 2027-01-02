/** What Activity keeps for the next visit (`remembered`): its last weeks, all of them whole, so that the page stands at once and says from when it is. */
import type { Drawn } from '../../plug/money';
import { begins } from '../../base/begins.ts';

/** As many as the page opens on. */
const WEEKS = 5;
/** Somebody who trades more than this in five weeks would write megabytes at every turn. Nothing is kept then: a part of it would be a sum of halves. */
const MOST = 1_000;
export function lastWeeksOf(all: Drawn): Drawn | null {
  const monday = new Date(begins(Date.now(), 'week'));
  const from = monday.setDate(monday.getDate() - 7 * (WEEKS - 1));
  const trades = all.trades.filter((one) => one.closedAt >= from);
  if (all.lines.length === 0 || all.uncounted || trades.length > MOST) return null;
  return {
    ...all,
    days: all.days.filter((one) => one.at >= from),
    weeks: all.weeks.filter((one) => one.at >= from),
    trades,
    untold: all.untold.filter((one) => one.at >= from),
  };
}
