/**
 * What savings made, in the month in which they made it. The list of moves holds only what went in and came back, so what it grew by in between would
 * count as money that always lay there: a month then began with interest that came weeks later, and called it a correction (#22226).
 * Our savings service says for any midnight what lay there, by the network itself.
 */
import type { KeptMonth } from '@intafaced/contracts/trade-kept-months-procedures';
import { daySchema, type DayPoint } from '@intafaced/savings-contract';
import { dec, str, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { utcDay } from '../../../shared/time';
import type { Time } from '../../plug';
import { api } from '../services';
import { has, kept, LOADING, perKey, type Answer, type Get } from '../store';
import { edgesSince, withSavings, type Grown } from './months';
import type { Moved } from './moved';
import { mine } from './reads';
import type { Past } from './past';
import { grownBy } from './savings';

const UNREAD = 'What your savings made in one month can’t be read right now, so it may stand in another one.';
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
const noted = kept(({ past }: { past: Past }): Past => ({ ...past, note: past.note ? `${past.note} ${UNREAD}` : UNREAD }));

interface Since {
  /** With which moment the first month began. */
  readonly opening: Time;
  /** The months that are kept, oldest first. */
  readonly months: readonly Pick<KeptMonth, 'to' | 'savings'>[];
  readonly moved: readonly Moved[];
}
/**
 * A network can forget what lay somewhere at an hour that is over, as the practice one does with every start. Then the list of moves still says that
 * nothing had gone in before then, and the months that are kept say what savings made in them. Null: neither knows.
 */
function madeWithout(at: Time, { months, moved }: Since): Scaled | null {
  const last = months.at(-1);
  if (last && Date.parse(last.to) === at) return sumOf(months.map((one) => dec(one.savings ?? '0')!));
  const first = Math.min(...moved.flatMap((one) => (one.legs.some(({ where }) => where === 'savings') ? [one.at] : [])));
  return at <= first && first !== Infinity ? ZERO : null;
}
/** `lacks`: of one month nobody knows what savings made in it. It is told all the same, and not kept. */
export function savingsIn(get: Get, past: Past, since: Since): Answer<{ readonly past: Past; readonly lacks: boolean }> {
  const { grown } = past;
  const now = past.moments.at(-1);
  const is = (one: Past, lacks = false) => ({ value: { past: one, lacks }, at: now?.t ?? 0 });
  if (grown === undefined || !now) return is(past);
  const from = Date.parse(since.months.at(-1)?.to ?? '') || since.opening;
  const said: string[] = [];
  let lacks = false;
  for (const at of edgesSince(since.opening, now.t)) {
    const day = began(utcDay(at))(get);
    if (!has(day) && day.missing === 'loading') return LOADING;
    const point = has(day) ? day.value.opens : null;
    const made = point ? madeBy(point) : madeWithout(at, since);
    if (made === null) lacks = true;
    else said.push(`${at}=${str(made)}`);
    // before the first dollar went in they had made nothing, and what is kept already isn't counted again
    if (at <= from || (point && dec(point.putIn) === ZERO)) break;
  }
  const value = placed({ past, now: grown, said: said.join(' ') });
  return is(lacks ? noted({ past: value }) : value, lacks);
}
