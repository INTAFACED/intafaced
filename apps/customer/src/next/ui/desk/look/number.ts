import type { Dec } from '../../../plug';
import { add, cmp, div, isDec, max, mul, plain, sub, toStep } from '../../../base/dec.ts';

/** A small decimal grammar, never JavaScript. Keep the raw expression intact
 * while editing and give the preview and review the same rounded result. */
export function readSize(raw: string, step: Dec): Dec | null {
  if (raw.length > 80) return null;
  if (isDec(raw)) return raw;
  const math = raw.startsWith('=');
  const expression = math ? raw.slice(1) : raw;
  const tokens = expression.match(/(?:\d+(?:\.\d+)?|\.\d+)[km]?|[+*/()-]/gi);
  if (!tokens || tokens.join('') !== expression || (!math && tokens.length !== 1)) return null;
  let i = 0;
  function atom(): Dec {
    const token = tokens![i++];
    if (token === '(') {
      const value = sum();
      if (tokens![i++] !== ')') throw Error();
      return value;
    }
    if (!token) throw Error();
    const raw = token.replace(/[km]$/i, '').replace(/^\./, '0.');
    if (!isDec(raw)) throw Error();
    return mul(raw, /m$/i.test(token) ? '1000000' : /k$/i.test(token) ? '1000' : '1', 'floor');
  }
  function product() {
    let value = atom();
    while (tokens![i] === '*' || tokens![i] === '/') {
      const op = tokens![i++],
        right = atom();
      if (op === '/' && cmp(right, '0') === 0) throw Error();
      value = op === '*' ? mul(value, right, 'floor') : div(value, right, 'floor');
    }
    return value;
  }
  function sum() {
    let value = product();
    while (tokens![i] === '+' || tokens![i] === '-') {
      const op = tokens![i++],
        right = product();
      value = op === '+' ? add(value, right) : sub(value, right);
    }
    return value;
  }
  try {
    const value = sum();
    return i === tokens.length ? toStep(value, step, 'floor') : null;
  } catch {
    return null;
  }
}

export function nudge(value: string, step: Dec, count: number) {
  if (!isDec(step) || cmp(step, '0') <= 0 || !Number.isSafeInteger(count)) return value;
  const start = readSize(value, step);
  if (start == null && value !== '') return value;
  const changed = add(start ?? '0', mul(step, String(count), 'half-up'));
  return plain(max('0', changed));
}
