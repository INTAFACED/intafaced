export const AMOUNT_ERROR = 'Use digits, for example 150,000 or 150000.50';

const AMOUNT_DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/;
const AMOUNT_GROUPED = /^[1-9][0-9]{0,2}([, ])[0-9]{3}(?:\1[0-9]{3})*(?:\.[0-9]{1,18})?$/;

const AMOUNT_AMBIGUOUS = /^([1-9][0-9]{0,2})((?:\.[0-9]{3})+)(?:,([0-9]{1,2}))?$/;

const AMOUNT_MIXED = /^([1-9][0-9]{0,2})([, ])([0-9]{3}(?:\2[0-9]{3})*)\.([0-9]{3})$/;

export type ParsedAmount = { kind: 'empty' | 'valid' | 'invalid' | 'ambiguous'; plain: string };

const clean = (raw: string) => raw.replace(/[\u00a0\u202f]/g, ' ').trim();

export function parseAmount(raw: string): ParsedAmount {
  if (raw === '') return { kind: 'empty', plain: '' };
  const text = clean(raw);
  if (AMOUNT_AMBIGUOUS.test(text) || AMOUNT_MIXED.test(text)) return { kind: 'ambiguous', plain: '' };
  if (AMOUNT_DECIMAL.test(text)) return { kind: 'valid', plain: text };
  if (AMOUNT_GROUPED.test(text)) return { kind: 'valid', plain: text.replace(/[, ]/g, '') };
  return { kind: 'invalid', plain: '' };
}

export const storedAmount = (raw: string) => {
  const parsed = parseAmount(raw);
  return parsed.kind === 'valid' ? parsed.plain : raw;
};

export function groupAmount(plain: string) {
  if (!AMOUNT_DECIMAL.test(plain)) return plain;
  const [whole, fraction] = plain.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction === undefined ? '' : '.' + fraction);
}

const ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const below1000 = (n: number): string => {
  const parts: string[] = [];
  if (n >= 100) parts.push(ONES[Math.floor(n / 100)] + ' hundred');
  const rest = n % 100;
  if (rest > 0 && n >= 100) parts.push('and');
  if (rest >= 20) parts.push(TENS[Math.floor(rest / 10)] + (rest % 10 ? '-' + ONES[rest % 10] : ''));
  else if (rest > 0) parts.push(ONES[rest]);
  return parts.join(' ');
};

export function spellAmount(n: number): string | null {
  if (!Number.isInteger(n) || n < 1 || n > 999_999_999) return null;
  const parts: string[] = [];
  for (const [size, name] of [
    [1_000_000, 'million'],
    [1_000, 'thousand'],
    [1, ''],
  ] as const) {
    const chunk = Math.floor(n / size) % 1000;
    if (!chunk) continue;
    if (!name && chunk < 100 && parts.length) parts.push('and');
    parts.push(below1000(chunk) + (name ? ' ' + name : ''));
  }
  return parts.join(' ');
}

export interface AmountAmbiguity {
  yes: string;
  yesText: string;
  words: string | null;
  no: string | null;
  noText: string | null;
}

export function amountAmbiguity(raw: string): AmountAmbiguity | null {
  const text = clean(raw);
  const mixed = AMOUNT_MIXED.exec(text);
  if (mixed) {
    const [, head, separator, rest, fraction] = mixed;
    const whole = head + rest.split(separator).join('');
    const yes = whole + fraction;
    const decimal = `${whole}.${fraction}`.replace(/\.?0+$/, '');
    return { yes, yesText: groupAmount(yes), words: spellAmount(Number(yes)), no: decimal, noText: groupAmount(decimal) };
  }
  const match = AMOUNT_AMBIGUOUS.exec(text);
  if (!match) return null;
  const [, head, dotted, cents] = match;
  const whole = head + dotted.replace(/\./g, '');
  const yes = cents === undefined ? whole : `${whole}.${cents}`;
  const commaGroups = 1 + dotted.length / 4;
  const decimal = dotted.length === 4 && cents === undefined ? `${head}.${dotted.slice(1)}`.replace(/\.?0+$/, '') : null;
  return {
    yes,
    yesText: groupAmount(yes),
    words: cents === undefined && commaGroups <= 3 ? spellAmount(Number(whole)) : null,
    no: decimal,
    noText: decimal,
  };
}
