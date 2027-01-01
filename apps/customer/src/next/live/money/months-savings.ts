/**
 * What savings made, in the month in which they made it. The list of moves holds only what went in and came back, so what it grew by in between would
 * count as money that always lay there: a month then began with interest that came weeks later, and called it a correction (#22226).
 * Our savings service says for any midnight what lay there, by the network itself.
 */
import { daySchema, type DayPoint } from '@intafaced/savings-contract';
import { dec, str, ZERO, type Scaled } from '../../../data/decimal';
import { utcDay } from '../../../shared/time';
import type { Time } from '../../plug';
import { api } from '../services';
import { has, kept, LOADING, perKey, type Answer, type Get } from '../store';
import { edgesSince, withSavings, type Grown } from './months';
import { mine } from './reads';
import type { Past } from './past';
import { grownBy } from './savings';

const UNREAD = 'What your savings made before this month can’t be read right now, so it may stand in another month.';
/** What lay there at an hour that is over never changes. */
const EVERY_MS = 60 * 60_000;
const began = perKey((day) =>
  mine('money-savings-began:' + day, (signal) => api.read().scopedRest('savings', '/v1/days/' + day, daySchema, { signal }), EVERY_MS),
);
const madeBy = ({ worth, putIn, takenOut }: DayPoint): Scaled | null => dec(grownBy({ worth, putIn, takenOut }));
const placed = kept(({ past, now, said }: { past: Past; now: string; said: string }): Past => {
  const edges = said === '' ? [] : said.split(' ').map((one): Grown => ({ at: Number(one.split('=')[0]), made: dec(one.split('=')[1])! }));
  return withSavings(past, dec(now)!, edges);
});
const left = kept(({ past }: { past: Past }): Past => ({ ...past, partial: true, note: past.note ? `${past.note} ${UNREAD}` : UNREAD }));

/** `opening`: with which moment the first month began. `from`: with which the first one begins that isn't kept yet. */
export function savingsIn(get: Get, past: Past, { opening, from }: { readonly opening: Time; readonly from: Time }): Answer<Past> {
  const { grown } = past;
  const now = past.moments.at(-1);
  const is = (value: Past): Answer<Past> => ({ value, at: now?.t ?? 0 });
  if (grown === undefined || !now) return is(past);
  const said: string[] = [];
  let lacks = false;
  for (const at of edgesSince(opening, now.t)) {
    const day = began(utcDay(at))(get);
    if (!has(day) && day.missing === 'loading') return LOADING;
    const point = has(day) ? day.value.opens : null;
    const made = point && madeBy(point);
    if (made === null) lacks = true;
    else said.push(`${at}=${str(made)}`);
    // before the first dollar went in they had made nothing, and what is kept already isn't counted again
    if (at <= from || (point && dec(point.putIn) === ZERO)) break;
  }
  const value = placed({ past, now: grown, said: said.join(' ') });
  return is(lacks ? left({ past: value }) : value);
}
