/** A condition in words, the same in the list, in the message on the phone and in Search. */
import type { MarketFact, Watch, WatchSide } from '@intafaced/contracts/alert-watch';
import { formatScaledDecimal } from '@intafaced/contracts/compact-decimals';
import { ANCHORED_VWAP } from './anchored.js';
import { ownFormula } from './own-line.js';
import { studyOf } from './studies.js';

const FACTS: Readonly<Record<MarketFact, string>> = { funding: 'funding', interest: 'open interest', move: 'move in 24 hours' };

/** A number in its shortest form, with commas between the thousands. */
function written(text: string): string {
  const [whole = '', rest] = text.replace('-', '').split('.');
  return `${text.startsWith('-') ? '−' : ''}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${rest ? `.${rest}` : ''}`;
}
/** At most this many digits after the point, more for what is small, and no zeros behind it. */
function plain(value: number): string {
  const far = Math.abs(value),
    digits = far >= 1000 ? 1 : far >= 1 ? 2 : far === 0 ? 0 : Math.min(12, 3 - Math.floor(Math.log10(far)));
  const text = value.toFixed(digits),
    cut = text.includes('.') ? text.replace(/\.?0+$/, '') : text;
  return written(Number(cut) === 0 ? '0' : cut);
}
const percent = (share: number): string => `${plain(Number((share * 100).toPrecision(6)))}%`;
function dollars(value: number): string {
  for (const [of, short] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ] as const)
    if (Math.abs(value) >= of) return `$${plain(value / of)}${short}`;
  return `$${plain(value)}`;
}

/** A level that somebody typed, digit for digit from the text it is kept as: a share as percent, dollars in short only where that is the same number. */
export function levelWords(side: WatchSide, value: string): string {
  const [whole = '', rest = ''] = value.split('.'),
    digits = BigInt(whole + rest);
  if (side.is !== 'fact') return written(formatScaledDecimal(digits, rest.length));
  if (side.fact !== 'interest') return `${written(formatScaledDecimal(digits * 100n, rest.length))}%`;
  for (const [zeros, unit] of [
    [9, 'B'],
    [6, 'M'],
    [3, 'K'],
  ] as const) {
    const short = formatScaledDecimal(digits, rest.length + zeros);
    if (/^-?0/.test(short)) continue;
    if (/^-?\d+(\.\d\d?)?$/.test(short)) return `$${written(short)}${unit}`;
    break;
  }
  return `$${written(formatScaledDecimal(digits, rest.length))}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "VWAP from 2 Jan 14:00 UTC", "VWAP +2σ from 2 Jan 14:00 UTC". The message on the phone is written where nobody knows the person's own clock. */
function anchoredName([from = 0, far = 1]: readonly number[], line: number): string {
  const at = new Date(from);
  return `VWAP${line ? ` ${line === 1 ? '+' : '−'}${far}σ` : ''} from ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.toISOString().slice(11, 16)} UTC`;
}
/** A condition somebody wrote, which holds or doesn't. */
export function isCondition(side: WatchSide): boolean {
  const one = side.is === 'own' ? ownFormula(side.text) : null;
  return !!one && 'yes' in one && one.yes;
}
/** What an alert on such a condition waits for. It has no number to name. */
export const comesTrue = ({ what, way, than }: Watch): boolean =>
  way === 'above' && than.is === 'level' && than.value === '1' && isCondition(what);
const short = (text: string): string => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);
/** "RSI 14", "BB 20 2 Upper", "price", "your line", and a formula by its name or its text. */
export function sideName(side: WatchSide): string {
  switch (side.is) {
    case 'price':
      return 'price';
    case 'line':
      return 'your line';
    case 'level':
      return levelWords(side, side.value);
    case 'own':
      return side.name ?? short(side.text);
    case 'fact':
      return FACTS[side.fact];
    case 'study': {
      const study = studyOf(side.id);
      if (!study) return side.id;
      if (side.id === ANCHORED_VWAP.id) return anchoredName(side.set, side.line);
      const name = [study.short, ...side.set].join(' ');
      const line = study.traces[side.line]?.name;
      return study.traces.length > 1 && line !== undefined && line !== study.short ? `${name} ${line}` : name;
    }
  }
}
/** What this side is worth, rounded as somebody reads it: a share for funding, dollars for open interest. A level somebody typed: `levelWords`. */
export function valueWords(side: WatchSide, value: number): string {
  if (isCondition(side)) return value === 1 ? 'true' : 'not true';
  if (side.is !== 'fact') return plain(value);
  return side.fact === 'interest' ? dollars(value) : percent(value);
}
/** "RSI 14 below 30", "price through your line", "funding above 0.01% an hour". */
export function conditionWords(watch: Watch): string {
  const { what, way, than } = watch;
  if (comesTrue(watch)) return `${sideName(what)} is true`;
  const level = than.is === 'level' ? levelWords(what, than.value) : sideName(than);
  const an = what.is === 'fact' && what.fact === 'funding' ? ' an hour' : '';
  return `${sideName(what)} ${way} ${level}${an}`;
}
/** "on the 1h close", "as soon as 1h shows it", or nothing where no candle is asked. */
export const frameWords = ({ frame, on }: Watch): string =>
  frame === null ? '' : on === 'close' ? `on the ${frame} close` : `on ${frame}, as soon as it happens`;
