import { formatDay, formatDateTime } from './format';
import { uiCopy } from './copy';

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
