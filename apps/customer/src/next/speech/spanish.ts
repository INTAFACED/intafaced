/** The same screens in Spanish, as it is spoken in Argentina. */
import { dayAsSaid } from '../../shared/time.ts';
import { REFUSED, SENTENCES } from './sentences.ts';
import { filled, type Speech } from './speech.ts';

const ALL = Object.assign({}, ...Object.values(SENTENCES)) as Readonly<Record<string, string>>,
  WHY: Readonly<Record<string, readonly [string, string] | undefined>> = REFUSED;
/** "$1,500.50" is "US$ 1.500,50". The space between the two doesn't break. */
export const inDollars = (shown: string): string =>
  shown.replace(/\$([\d.,]*)/g, (_, digits: string) => `US$\u00a0${digits.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.'))}`);

export const SPANISH: Speech = {
  lang: 'es',
  // What only the shop in rupiah says stays English here: the whole app's Spanish says it (`app/spanish/`).
  say: (words, ...[by]) => filled(ALL[words] ?? words, by),
  money: inDollars,
  rupiah: (shown) => shown,
  date(shown, at, weekday = false) {
    // A time of today is written the same way, and so is a day that nobody knows.
    if (!/[a-z]/i.test(shown)) return shown;
    // The English beside it is read where the device is (`base/locale.ts`), so this is the same day.
    return dayAsSaid(
      at,
      'es-AR',
      {
        ...(weekday ? { weekday: 'short' } : {}),
        ...(/\d{4}$/.test(shown) ? { year: 'numeric' } : {}),
      },
      'device',
    );
  },
  // What nobody has translated yet says nothing that could be untrue, and names its code for whoever is asked for help.
  no: (code) =>
    (code && WHY[code]?.[1]) || filled(ALL['We can’t confirm that. Check here before you try again. ({code})']!, { code: code ?? '–' }),
  heard: (words, otherwise) => ALL[words] ?? (otherwise && ALL[otherwise]) ?? words,
};
