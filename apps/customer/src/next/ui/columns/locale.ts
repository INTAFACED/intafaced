/** Dates, times and numbers in the app's own forms. The new front is written in English, so these are too. */
import { localeDate as date, localeNumber as number, localeTime as time } from '@intafaced/i18n/display';

// oxlint-disable-next-line garden/no-own-date-form -- the one form of these screens; every date on them goes through here
export const dateWords = (at: number | Date, how: Intl.DateTimeFormatOptions): string => date(at, how, 'en-GB');
// oxlint-disable-next-line garden/no-own-date-form -- the same for the time of day
export const timeWords = (at: number | Date, how?: Intl.DateTimeFormatOptions): string => time(at, how, 'en-GB');
export const numberWords = (n: number, how?: Intl.NumberFormatOptions): string => number(n, how, 'en-US');
