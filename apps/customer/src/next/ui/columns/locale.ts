/** Dates, times and numbers in the app's own forms. The app is written in English, so these are too. */
import { localeNumber as number } from '@intafaced/i18n/display';
export { dateWords, everywhere, timeWords } from '../../base/locale.ts';

export const numberWords = (n: number, how?: Intl.NumberFormatOptions): string => number(n, how, 'en-US');
