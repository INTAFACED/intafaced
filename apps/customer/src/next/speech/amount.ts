/**
 * Dollars as somebody types them at a counter, in English and in Spanish. "1.500" is a thousand and a half in one of them and one and a half in the
 * other, so what can be read two ways is asked and never guessed, and what was read is said back in words.
 */
import { cmp, plain } from '../base/dec.ts';
import type { Lang } from './speech.ts';

export type Read =
  | { readonly is: 'empty' | 'wrong' }
  | { readonly is: 'one'; readonly amount: string }
  /** The larger one first. */
  | { readonly is: 'two'; readonly amounts: readonly [string, string] };

const WRONG: Read = { is: 'wrong' };
/** Twelve digits before the cents, as the service takes them. */
const one = (whole: string, cents = ''): Read => {
  if (!/^(0|[1-9]\d{0,11})$/.test(whole) || cents.length > 2) return WRONG;
  const amount = plain(cents ? `${whole}.${cents}` : whole);
  return cmp(amount, '0') > 0 ? { is: 'one', amount } : WRONG;
};
const joined = (groups: string): string => groups.replace(/[.,\s]/g, '');

export function readDollars(typed: string, lang: Lang): Read {
  const t = typed
    .trim()
    .replace(/^(?:US\$|U\$S|USD|\$)\s*/i, '')
    .replace(/\s*(?:USD|US\$)$/i, '');
  if (!t) return { is: typed.trim() ? 'wrong' : 'empty' };
  // "1 500,50": a space only ever stands between thousands.
  if (/\s/.test(t)) {
    const [, groups = '', , cents] = /^([1-9]\d{0,2}(?:\s\d{3})+)([.,](\d{1,2}))?$/.exec(t) ?? [];
    return groups ? one(joined(groups), cents) : WRONG;
  }
  if (/^\d+[.,]?$/.test(t)) return one(t.replace(/[.,]$/, ''));
  const [, whole = '', cents] = /^(\d+)[.,](\d{1,2})$/.exec(t) ?? [];
  if (cents !== undefined) return one(whole, cents);
  const [, thousands, mark, rest = ''] = /^([1-9]\d{0,2})([.,])(\d{3})$/.exec(t) ?? [];
  if (thousands !== undefined) {
    const large = one(thousands + rest);
    if (mark === (lang === 'es' ? '.' : ',')) return large;
    // The other language's thousands, or a third digit that slipped in behind the cents.
    const small = one(thousands, rest.slice(0, 2));
    return large.is === 'one' && small.is === 'one' ? { is: 'two', amounts: [large.amount, small.amount] } : WRONG;
  }
  if (/^[1-9]\d{0,2}(?:,\d{3}){2,}$|^[1-9]\d{0,2}(?:\.\d{3}){2,}$/.test(t)) return one(joined(t));
  // Both marks: whichever comes last stands before the cents.
  const both = /^([1-9]\d{0,2}(?:,\d{3})+)\.(\d{1,2})$/.exec(t) ?? /^([1-9]\d{0,2}(?:\.\d{3})+),(\d{1,2})$/.exec(t);
  return both ? one(joined(both[1]!), both[2]) : WRONG;
}
/** As somebody would type it, with one meaning only: no mark between thousands, and two digits behind the one for cents. */
export function typedAs(amount: string, lang: Lang): string {
  const [whole = '0', cents = ''] = plain(amount).split('.');
  return cents ? `${whole}${lang === 'es' ? ',' : '.'}${cents.padEnd(2, '0')}` : whole;
}

// ---------------------------------------------------------------- said back in words
const EN = {
  ones: 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  ),
  tens: '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' '),
};
const ES = {
  ones: 'cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiún veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve'.split(
    ' ',
  ),
  tens: '   treinta cuarenta cincuenta sesenta setenta ochenta noventa'.split(' '),
  hundreds: ' ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos'.split(' '),
};
/** Three digits at most. */
function small(n: number, lang: Lang): string {
  const hundreds = Math.floor(n / 100),
    rest = n % 100,
    ten = Math.floor(rest / 10),
    last = rest % 10;
  if (lang === 'es') {
    if (n === 100) return 'cien';
    const below = rest < 30 ? ES.ones[rest]! : `${ES.tens[ten]!}${last ? ` y ${ES.ones[last]!}` : ''}`;
    return [hundreds ? ES.hundreds[hundreds]! : '', rest ? below : ''].filter(Boolean).join(' ');
  }
  const below = rest < 20 ? EN.ones[rest]! : `${EN.tens[ten]!}${last ? `-${EN.ones[last]!}` : ''}`;
  return [hundreds ? `${EN.ones[hundreds]!} hundred` : '', rest ? below : ''].filter(Boolean).join(' ');
}
/** The groups of three, the largest first: a figure of money is never counted with, only its digits are read. */
const threes = (whole: string): readonly number[] => (whole.padStart(12, '0').match(/\d{3}/g) ?? []).map(Number);
function spelled(whole: string, lang: Lang): string {
  const [a = 0, b = 0, c = 0, d = 0] = threes(whole),
    below = (thousands: number, rest: number): string =>
      [
        thousands ? (lang === 'es' && thousands === 1 ? 'mil' : `${small(thousands, lang)} ${lang === 'es' ? 'mil' : 'thousand'}`) : '',
        rest ? small(rest, lang) : '',
      ]
        .filter(Boolean)
        .join(' ');
  if (lang === 'es')
    return [a || b ? `${below(a, b)} ${!a && b === 1 ? 'millón' : 'millones'}` : '', below(c, d)].filter(Boolean).join(' ');
  return [a ? `${small(a, lang)} billion` : '', b ? `${small(b, lang)} million` : '', below(c, d)].filter(Boolean).join(' ');
}
/** "mil quinientos dólares con cincuenta centavos", "one thousand five hundred dollars and fifty cents". */
export function spoken(amount: string, lang: Lang): string {
  const [whole = '0', part = ''] = plain(amount).split('.'),
    cents = Number(part.padEnd(2, '0')),
    es = lang === 'es',
    dollars =
      whole === '0'
        ? ''
        : `${spelled(whole, lang)}${es && /^[1-9]\d{0,5}0{6}$/.test(whole) ? ' de' : ''} ${es ? 'dólar' : 'dollar'}${whole === '1' ? '' : es ? 'es' : 's'}`,
    small_ = cents ? `${small(cents, lang)} ${es ? 'centavo' : 'cent'}${cents === 1 ? '' : 's'}` : '';
  return [dollars, small_].filter(Boolean).join(es ? ' con ' : ' and ');
}
