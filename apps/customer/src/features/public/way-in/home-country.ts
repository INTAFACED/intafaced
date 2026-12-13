import { dateTimeFormatter } from '@intafaced/i18n/display';

type WithZones = Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };

export function homeCountry(codes: readonly string[], zone = dateTimeFormatter().resolvedOptions().timeZone): string {
  if (!zone) return '';
  const found = codes.filter((code) => {
    try {
      const locale = new Intl.Locale(`und-${code}`) as WithZones;
      return (locale.getTimeZones?.() ?? locale.timeZones ?? []).includes(zone);
    } catch {
      return false;
    }
  });
  return found.length === 1 ? found[0]! : '';
}
