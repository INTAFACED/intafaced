import { dateTimeFormatter } from '@intafaced/i18n/display';

/**
 * The country this device's clock is set to, for "About you" to fill in (J-identity-01 #1): the one country among `codes`
 * whose time zones hold it. A browser that can't say, or a zone several countries share, fills in nothing. The person can
 * change it, and the service judges only what they send.
 */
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
