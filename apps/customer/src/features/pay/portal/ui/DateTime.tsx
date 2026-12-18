import { formatDay, formatDateTime } from './format';
import { uiCopy } from './copy';

export { formatDateTime, UTC } from './format';

export function DateTime({ value, timeZone, dayOnly = false }: { value: string; timeZone?: string; dayOnly?: boolean }) {
  const { requestedLocale } = uiCopy.useCopy();
  const parts = formatDateTime(value, requestedLocale, timeZone);
  if (!parts) return <span lang="zxx">{value}</span>;
  return (
    <time dateTime={value} title={parts.full} lang={requestedLocale}>
      {dayOnly ? (formatDay(value, requestedLocale, timeZone) ?? parts.short) : parts.short}
    </time>
  );
}

export function useDayText(): (day: string) => string {
  const { requestedLocale } = uiCopy.useCopy();
  return (day) => formatDay(/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T00:00:00.000Z` : day, requestedLocale, 'UTC') ?? day;
}
