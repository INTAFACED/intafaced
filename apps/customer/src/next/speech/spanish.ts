/** The same screens in Spanish, as it is spoken in Argentina. */
import { dayAsSaid } from '../../shared/time.ts';
import { inDollars } from './dollars.ts';
import { HEARD, REFUSED, SENTENCES } from './sentences.ts';
import { filled, type Speech } from './speech.ts';

const ALL = Object.assign({}, ...Object.values(SENTENCES)) as Readonly<Record<string, string>>,
  SAID: Readonly<Record<string, string | undefined>> = { ...ALL, ...HEARD },
  WHY: Readonly<Record<string, readonly [string, string] | undefined>> = REFUSED,
  GAPPED = [
    ...Object.keys(HEARD),
    'Only {amount} of this sale can still go back.',
    'You can give back up to {amount} of this sale now. Ask the owner for more.',
    'Waiting for {name}. Confirm there.',
  ]
    .filter((english) => english.includes('{'))
    .map((english) => ({
      english,
      names: [...english.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!),
      test: new RegExp(`^${english.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '(.+)')}$`, 'u'),
    }));

function heard(words: string): string | undefined {
  const same = SAID[words];
  if (same !== undefined) return same;
  for (const { english, names, test } of GAPPED) {
    const [, ...by] = test.exec(words) ?? [];
    if (by.length) return filled(SAID[english]!, Object.fromEntries(names.map((name, i) => [name, inDollars(by[i]!)])));
  }
  return undefined;
}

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
  heard: (words, otherwise) => heard(words) ?? (otherwise && SAID[otherwise]) ?? words,
};
