/** A condition in words, the same in the list, in the message on the phone and in Search. */
import type { MarketFact, Watch, WatchSide } from '@intafaced/contracts/alert-watch';
import { studyOf } from './studies.js';

const FACTS: Readonly<Record<MarketFact, string>> = { funding: 'funding', interest: 'open interest', move: 'the move in 24 hours' };

/** At most this many digits after the point, more for what is small, and no zeros behind it. */
function plain(value: number): string {
  const far = Math.abs(value),
    digits = far >= 1000 ? 1 : far >= 1 ? 2 : far === 0 ? 0 : Math.min(12, 3 - Math.floor(Math.log10(far)));
  const text = value.toFixed(digits),
    cut = text.includes('.') ? text.replace(/\.?0+$/, '') : text,
    [whole = '', rest] = cut.replace('-', '').split('.');
  return `${value < 0 && Number(cut) !== 0 ? '−' : ''}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${rest ? `.${rest}` : ''}`;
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

/** "RSI 14", "BB 20 2 Upper", "the price", "your line". */
export function sideName(side: WatchSide): string {
  switch (side.is) {
    case 'price':
      return 'the price';
    case 'line':
      return 'your line';
    case 'level':
      return plain(Number(side.value));
    case 'fact':
      return FACTS[side.fact];
    case 'study': {
      const study = studyOf(side.id);
      if (!study) return side.id;
      const name = [study.short, ...side.set].join(' ');
      const line = study.traces[side.line]?.name;
      return study.traces.length > 1 && line !== undefined && line !== study.short ? `${name} ${line}` : name;
    }
  }
}
/** A value of this side as somebody reads it: a share for funding, dollars for open interest. */
export function valueWords(side: WatchSide, value: number): string {
  if (side.is !== 'fact') return plain(value);
  return side.fact === 'interest' ? dollars(value) : percent(value);
}
/** "RSI 14 below 30", "the price through your line", "funding above 0.01% an hour". */
export function conditionWords({ what, way, than }: Watch): string {
  const level = than.is === 'level' ? valueWords(what, Number(than.value)) : sideName(than);
  const an = what.is === 'fact' && what.fact === 'funding' ? ' an hour' : '';
  return `${sideName(what)} ${way} ${level}${an}`;
}
/** "on the 1h close", "as soon as 1h shows it", or nothing where no candle is asked. */
export const frameWords = ({ frame, on }: Watch): string =>
  frame === null ? '' : on === 'close' ? `on the ${frame} close` : `on ${frame}, as soon as it happens`;
