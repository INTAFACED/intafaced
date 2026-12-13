import { dateTimeFormatter } from '@intafaced/i18n/display';
type BirthDateOption = { value: string; label: string };

const OLDEST_YEARS = 120;

export function birthDateOptions(locale: string, notGiven: string, thisYear: number) {
  const none: BirthDateOption = { value: '', label: notGiven };
  const monthName = dateTimeFormatter({ month: 'long', timeZone: 'UTC' }, locale);
  const days = Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => ({ value: d, label: d }));
  const months = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName.format(Date.UTC(2000, i, 1)) }));
  const years = Array.from({ length: OLDEST_YEARS + 1 }, (_, i) => String(thisYear - i)).map((y) => ({ value: y, label: y }));
  return { days: [none, ...days], months: [none, ...months], years: [none, ...years] };
}
