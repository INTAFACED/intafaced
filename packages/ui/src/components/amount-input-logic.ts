import { displayLocale } from '@intafaced/i18n/display';
import { SUPPORTED_LOCALES, intlTagFor } from '@intafaced/i18n/locales';

export type DecimalSeparator = '.' | ',';

const DIGITS = /^\d+$/;

export function decimalsOf(value: string): number {
  const dot = value.indexOf('.');
  return dot === -1 ? 0 : value.length - dot - 1;
}

function normaliseInt(int: string): string {
  const trimmed = int.replace(/^0+(?=\d)/, '');
  return trimmed === '' ? '0' : trimmed;
}

export function toScaled(value: string, scale: number): bigint {
  const negative = value.startsWith('-');
  const body = negative ? value.slice(1) : value;
  const [int = '0', frac = ''] = body.split('.');
  const digits = `${int === '' ? '0' : int}${frac.slice(0, scale).padEnd(scale, '0')}`;
  const n = BigInt(digits);
  return negative ? -n : n;
}

export function fromScaled(n: bigint, scale: number): string {
  const negative = n < 0n;
  const abs = (negative ? -n : n).toString().padStart(scale + 1, '0');
  const int = abs.slice(0, abs.length - scale);
  const frac = abs.slice(abs.length - scale);
  return `${negative ? '-' : ''}${int}${scale > 0 ? `.${frac}` : ''}`;
}

export function roundDecimal(value: string, precision: number, mode: 'down' | 'half-up' = 'down'): string {
  const have = decimalsOf(value);
  if (have <= precision) return value;
  const n = toScaled(value, have);
  const divisor = 10n ** BigInt(have - precision);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const q = mode === 'down' ? abs / divisor : (abs + divisor / 2n) / divisor;
  return fromScaled(negative ? -q : q, precision);
}

export interface TypedOptions {
  precision: number;
  decimalSeparator?: DecimalSeparator;
}

export function parseTyped(raw: string, { precision, decimalSeparator = '.' }: TypedOptions): string | null {
  const sep = decimalSeparator;
  const other = sep === '.' ? ',' : '.';
  if (raw.includes(sep) && raw.includes(other)) return null;
  let out = '';
  for (const ch of raw) {
    if (ch >= '0' && ch <= '9') out += ch;
    else if (ch === sep || ch === other) out += '.';
  }
  const dots = out.split('.').length - 1;
  if (dots > 1) return null;
  if (dots === 1 && precision === 0) return null;
  if (out.startsWith('.')) out = `0${out}`;
  const [int = '', frac] = out.split('.');
  if (frac !== undefined && frac.length > precision) return null;
  if (int === '' && frac === undefined) return '';
  const normalised = normaliseInt(int);
  return frac === undefined ? normalised : `${normalised}.${frac}`;
}

const GROUP_MARK_NOT_LINE_BREAK = /[\p{Zs}'’]/u;
const GROUP_MARKS_NOT_LINE_BREAKS = /[\p{Zs}'’]/gu;

const count = (text: string, ch: string) => text.split(ch).length - 1;

export interface PasteOptions extends TypedOptions {
  /** The person's display language: the app's own figures in it paste back. Defaults to `displayLocale()`. */
  locale?: string;
}

const lakhByLocale = new Map<string, boolean>();

/** Whether this language groups the integer in lakhs and crores (12,34,567), as hi-IN, bn-BD and en-IN do. */
function groupsByLakh(locale: string): boolean {
  let lakh = lakhByLocale.get(locale);
  if (lakh === undefined) {
    try {
      const sizes = new Intl.NumberFormat(intlTagFor(locale), { numberingSystem: 'latn' })
        .formatToParts(1234567)
        .filter((part) => part.type === 'integer')
        .map((part) => part.value.length);
      lakh = sizes.join() === '2,2,3';
    } catch {
      lakh = false;
    }
    lakhByLocale.set(locale, lakh);
  }
  return lakh;
}

let digitZeros: readonly number[] | undefined;

/** The zero of each digit set a supported language shows figures in (০ for bn-BD, ٠ for ar-EG, ۰ for fa-IR). */
function nativeDigitZeros(): readonly number[] {
  if (digitZeros === undefined) {
    const zeros = new Set<number>();
    for (const { intlTag } of SUPPORTED_LOCALES) {
      const zero = new Intl.NumberFormat(intlTag, { useGrouping: false }).format(0).codePointAt(0);
      if (zero !== undefined && zero !== 0x30 && /^\p{Nd}$/u.test(String.fromCodePoint(zero))) zeros.add(zero);
    }
    digitZeros = [...zeros];
  }
  return digitZeros;
}

const OTHER_DIGIT = /(?![0-9])\p{Nd}/u;
const OTHER_DIGITS = /(?![0-9])\p{Nd}/gu;

/** Native digits become 0-9. A digit of any other set stays, so the paste is refused rather than read without it. */
function toLatinDigits(text: string): string {
  return text.replace(OTHER_DIGITS, (digit) => {
    const at = digit.codePointAt(0)!;
    const zero = nativeDigitZeros().find((z) => at >= z && at <= z + 9);
    return zero === undefined ? digit : String(at - zero);
  });
}

const ARABIC_DECIMAL = '\u066b';
const ARABIC_GROUP = '\u066c';

/** 1,234,567 everywhere; 12,34,567 too where the person's language groups in lakhs. */
function groupedBy(mark: string, lakh: boolean): RegExp {
  const m = `\\${mark}`;
  const thousands = `\\d{1,3}(?:${m}\\d{3})+`;
  const lakhs = `\\d{1,2}(?:${m}\\d{2})+${m}\\d{3}`;
  return new RegExp(lakh ? `^(?:${thousands}|${lakhs})$` : `^${thousands}$`);
}

/** Arabic-script figures name their marks: ٬ always groups, and the decimal mark is ٫ (ar, fa) or a point (sd). */
function readArabicMarked(core: string, lakh: boolean): { int: string; frac: string } | null {
  const decimal = core.includes(ARABIC_DECIMAL) ? ARABIC_DECIMAL : '.';
  if (core.includes(',') || (decimal === ARABIC_DECIMAL && core.includes('.')) || count(core, decimal) > 1) return null;
  const [ip = '', fp = ''] = core.split(decimal);
  if (!(DIGITS.test(ip) || groupedBy(ARABIC_GROUP, lakh).test(ip) || (ip === '' && fp !== ''))) return null;
  if (fp !== '' && !DIGITS.test(fp)) return null;
  return { int: ip.split(ARABIC_GROUP).join(''), frac: fp };
}

function readSpaceGrouped(core: string): { int: string; frac: string } | null {
  const marks = new Set(core.match(GROUP_MARKS_NOT_LINE_BREAKS));
  if (marks.size !== 1) return null;
  const [mark = ''] = marks;
  const [decimal, ...more] = core.match(/[.,]/g) ?? [];
  if (more.length > 0) return null;
  const [ip = '', fp = ''] = decimal === undefined ? [core] : core.split(decimal);
  const [head = '', ...groups] = ip.split(mark);
  if (!/^\d{1,3}$/.test(head) || groups.length === 0 || !groups.every((g) => /^\d{3}$/.test(g))) return null;
  if (fp !== '' && !DIGITS.test(fp)) return null;
  return { int: head + groups.join(''), frac: fp };
}

export function parsePasted(text: string, { precision, decimalSeparator = '.', locale = displayLocale() }: PasteOptions): string | null {
  const latin = toLatinDigits(text);
  if (OTHER_DIGIT.test(latin)) return null;
  const core = latin.replace(/^[^0-9.,\u066b\u066c]+/, '').replace(/[^0-9.,\u066b\u066c]+$/, '');
  if (!/\d/.test(core)) return null;
  const lakh = groupsByLakh(locale);
  if (core.includes(ARABIC_DECIMAL) || core.includes(ARABIC_GROUP)) {
    const marked = readArabicMarked(core, lakh);
    return marked === null ? null : cutToPrecision(marked.int, marked.frac, precision);
  }
  if (GROUP_MARK_NOT_LINE_BREAK.test(core)) {
    const grouped = readSpaceGrouped(core);
    if (grouped === null) return null;
    return cutToPrecision(grouped.int, grouped.frac, precision);
  }
  if (/[^0-9.,]/.test(core)) return null;
  const t = core;

  const dots = count(t, '.');
  const commas = count(t, ',');
  let int: string;
  let frac = '';

  if (dots > 0 && commas > 0) {
    const decimalMark = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    const groupMark = decimalMark === '.' ? ',' : '.';
    if (count(t, decimalMark) !== 1) return null;
    const [ip = '', fp = ''] = t.split(decimalMark);
    if (!(groupedBy(groupMark, lakh).test(ip) || DIGITS.test(ip) || ip === '')) return null;
    if (fp !== '' && !DIGITS.test(fp)) return null;
    int = ip.split(groupMark).join('');
    frac = fp;
  } else if (dots > 0 || commas > 0) {
    const mark = dots > 0 ? '.' : ',';
    const parts = t.split(mark);
    if (parts.length > 2) {
      if (!groupedBy(mark, lakh).test(t)) return null;
      int = parts.join('');
    } else {
      const [ip = '', fp = ''] = parts;
      const looksLikeGroup = /^[1-9]\d{0,2}$/.test(ip) && /^\d{3}$/.test(fp);
      if (mark === decimalSeparator || !looksLikeGroup) {
        int = ip;
        frac = fp;
      } else {
        int = `${ip}${fp}`;
      }
    }
  } else {
    int = t;
  }

  return cutToPrecision(int, frac, precision);
}

function cutToPrecision(int: string, frac: string, precision: number): string {
  const cut = precision === 0 ? '' : frac.slice(0, precision);
  const whole = normaliseInt(int);
  return cut === '' ? whole : `${whole}.${cut}`;
}

export interface StepOptions {
  precision: number;
  min?: string;
  max?: string;
  multiplier?: number;
}

export function stepDecimal(value: string, tick: string, direction: 1 | -1, opts: StepOptions): string {
  const { precision, min = '0', max, multiplier = 1 } = opts;
  const current = value === '' || value === '.' ? '0' : value.replace(/\.$/, '');
  const scale = Math.max(decimalsOf(current), decimalsOf(tick), decimalsOf(min), max ? decimalsOf(max) : 0);
  const before = toScaled(current, scale);
  let n = before + BigInt(direction) * BigInt(multiplier) * toScaled(tick, scale);
  const lo = toScaled(min, scale);
  if (n < lo) n = lo;
  if (max !== undefined) {
    const hi = toScaled(max, scale);
    if (n > hi) n = hi;
  }
  if (n === before && value !== '') return value;
  const raw = fromScaled(n, scale);
  const cut = roundDecimal(raw, precision, 'down');
  const decimals = Math.min(precision, Math.max(decimalsOf(current), decimalsOf(tick)));
  const have = decimalsOf(cut);
  if (have >= decimals) return cut;
  return fromScaled(toScaled(cut, decimals), decimals);
}

export function toDisplay(value: string, decimalSeparator: DecimalSeparator = '.'): string {
  return decimalSeparator === '.' ? value : value.replace('.', decimalSeparator);
}

export function isCompleteAmount(value: string): boolean {
  return /^\d+(\.\d+)?$/.test(value);
}

export function isPositiveAmount(value: string): boolean {
  return isCompleteAmount(value) && /[1-9]/.test(value);
}
