/** Prepare monthly statements when somebody opens them. The price history stays available to the desk independently. */
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { centsNear } from '../../base/cents.ts';
import type { Dec, Time } from '../../plug';
import type { Statement } from '../../plug/money';
import * as account from '../account';
import { countsPersonal, has, kept, live, LOADING, perLens, type Answer } from '../store';
import { have } from './index';
import { listed } from './lists';
import { keep, keptMonths } from './months-kept';
import { keptAlone, monthsOf } from './months';
import { savingsIn } from './months-savings';
import { spendingThen, withSpendingOf } from './months-spending';
import { type Past } from './past';
import { spending } from './reads';
import { settled, whichOne } from './settled';
import { answer, overBy, pastFor, usesSpending } from './then';

/** A correction that is gone again a moment later was a list that came late. So a new one waits this long, and until then what was told last stays. */
const STANDS_MS = 20_000;
/**
 * A coin that no list explains and whose past prices nobody has counts at its price of now, so a correction with one in it moves by cents at every price.
 * That is no news of a list: a month that waited for it stood still nearly always, and what the prices did meanwhile was called "Not listed yet" (1 Jan 2027, the beta).
 */
const BY_PRICE = dec('0.05')!;
const isNear = (a: Dec, b: Dec): boolean => {
  const apart = sub(dec(a)!, dec(b)!);
  return apart <= BY_PRICE && -apart <= BY_PRICE;
};
interface Standing {
  /** Whose it is, and after which month. */
  readonly whose: string;
  readonly corrected: Dec;
  readonly value: readonly Statement[];
  readonly other: Dec;
  readonly since: Time;
}
const standings = perLens((): { one: Standing | null } => ({ one: null }));
function standingNow(whose: string, corrected: Dec, value: readonly Statement[]): readonly Statement[] {
  const standing = standings();
  const last = standing.one?.whose === whose ? standing.one : null;
  const since = last && isNear(last.other, corrected) ? last.since : Date.now();
  const waits = last && corrected !== '0' && !isNear(corrected, last.corrected) && Date.now() - since < STANDS_MS;
  standing.one = waits ? { ...last, other: corrected, since } : { whose, corrected, value, other: corrected, since };
  return standing.one.value;
}
/**
 * The month that runs ends on what lies there now, also while the lists don't tell yet what moved: a payment leaves the balance some seconds before it
 * stands in a list, and until then this page would end on another sum than "Everything you have".
 */
function endsOn(months: readonly Statement[], lies: Scaled | undefined): readonly Statement[] {
  const [newest, ...over] = months;
  if (!newest?.running || lies === undefined) return months;
  const end = centsNear(lies);
  const unlisted = sub(end, dec(newest.end)!);
  return unlisted === ZERO ? months : [{ ...newest, unlisted: str(unlisted), end: str(end) }, ...over];
}
const UNREAD: KeptMonths = { opening: null, months: [] };
const COUNTED_ANEW = 'Your saved months can’t be read right now, so these figures were recalculated.';
const monthsNow = kept(({ past, months }: { past: Past; months: KeptMonths | null }) =>
  months ? monthsOf(past, months) : monthsOf({ ...past, note: past.note === null ? COUNTED_ANEW : `${COUNTED_ANEW} ${past.note}` }, UNREAD),
);
/** Every place but Spending, as the months are kept. */
const paper = live(account.whose, (get): Answer<readonly Statement[]> => {
  const [past, own] = [answer(get(pastFor('ALL recorded'))), get(keptMonths)];
  // Nothing is said while the past, or a price of it, is still being read: a month would begin with now.
  if (!get(settled) || own === 'loading' || (has(past) && past.value.waiting)) return LOADING;
  if (!has(past))
    return past.missing === 'loading' || !own?.months?.months.length
      ? past
      : { value: keptAlone(own.months, past.why).statements, at: Date.now() };
  const moves = get(listed);
  const counted = savingsIn(get, past.value, {
    opening: Date.parse(own?.months?.opening?.at ?? '') || (past.value.moments[0]?.t ?? Date.now()),
    months: own?.months?.months ?? [],
    moved: has(moves) ? moves.value.moved : [],
  });
  if (!has(counted)) return LOADING;
  const { statements: told, next, corrected } = monthsNow({ past: counted.value.past, months: own?.months ?? null });
  const value = standingNow(`${whichOne(get)} ${own?.months?.months.at(-1)?.id ?? ''}`, corrected, told);
  const lies = past.value.lies ?? past.value.moments.at(-1)?.worth;
  if (value !== told) return { ...past, value: endsOn(value, lies), late: true };
  // whoever has a first month that is kept has months: an empty list would tell them that no money ever came
  if (told.length === 0 && own?.months?.opening)
    return {
      missing: 'unread',
      why: past.value.stopped ?? past.value.note ?? 'Some prices of that time are missing.',
      ...overBy(past.value.stopped ?? ''),
    };
  // nor whoever has money and no month yet: the exchange's record of a new account begins half a minute later
  if (told.length === 0 && (past.value.moments.at(-1)?.worth ?? ZERO) > ZERO)
    return { missing: 'unread', why: past.value.stopped ?? 'Your first month has only just begun.', ...overBy(past.value.stopped ?? '') };
  if (own?.months && next && !past.late && !past.value.partial && !counted.value.lacks) keep(own.whose, next);
  return { ...past, value: endsOn(value, lies) };
});
const whole = kept(withSpendingOf);
/** The same with Spending in them. While the bank can't tell its past, the months stay as they are kept, and their note says what is missing. */
export const statements = live(account.whose, (get): Answer<readonly Statement[]> => {
  const told = answer(get(paper));
  if (!has(told) || told.value.length === 0) return told;
  const [bank, lists, seen] = [countsPersonal() ? spending(get) : null, get(listed), answer(get(have))];
  if (!has(lists) || !has(seen) || seen.value.copied || (bank === null && !usesSpending(lists.value.moved))) return told;
  // what lies there now is in no total while it can't be read, and zero isn't what lies there
  if (bank !== null && !has(bank)) return bank.missing === 'loading' ? LOADING : told;
  // without one of the lists, a move out of the person's own trading would read as money from somebody else. The picture can be of the moment before
  if (lists.value.gaps.length > 0 || seen.value.gaps.some(({ id }) => id === 'between' || id === 'spending')) return told;
  const { now, at } = spendingThen(get, told.value);
  if (!has(now)) return now.missing === 'loading' ? LOADING : told;
  return { ...told, value: whole({ months: told.value, said: now.value, at, moved: lists.value.moved, holdings: seen.value.holdings }) };
});
