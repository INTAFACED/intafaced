import { z } from 'zod';

const AMOUNT = /^(-)?(\d+)(?:\.(\d+))?$/;
const PLACES = 18;
const WHOLE_LIMIT = 10n ** 20n;

const [MINUS, POINT, NOUGHT, NINE] = [45, 46, 48, 57] as const;
/**
 * The same answer for the way nearly every amount is written, sign by sign: an answer with months of trades holds ten thousands of them, and every
 * service and every page reads each. So few figures are always below the limit. Null: written in another way, or not an amount at all.
 */
function readShort(value: string): { negative: boolean } | null {
  const negative = value.charCodeAt(0) === MINUS;
  const start = negative ? 1 : 0;
  let point = value.length;
  let some = false;
  if (point > 20 || point === start) return null;
  for (let i = start; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === POINT && point === value.length && i > start) point = i;
    else if (c < NOUGHT || c > NINE) return null;
    else if (c !== NOUGHT) some = true;
  }
  if (point === value.length - 1 || value.length - point - 1 > PLACES) return null;
  return { negative: negative && some };
}

function readAmount(value: string): { negative: boolean } | null {
  const short = readShort(value);
  if (short) return short;
  const m = AMOUNT.exec(value.trim());
  if (!m) return null;
  const [, sign, whole = '0', frac = ''] = m;
  if (frac.length > PLACES || BigInt(whole) >= WHOLE_LIMIT) return null;
  return { negative: sign === '-' && /[1-9]/.test(whole + frac) };
}

export const unsignedAmountSchema = z.string().refine(
  (value) => {
    const read = readAmount(value);
    return read !== null && !read.negative;
  },
  { error: 'Expected an unsigned exact decimal string', abort: true },
);

export const signedAmountSchema = z.string().refine((value) => readAmount(value) !== null, {
  error: 'Expected an exact decimal string',
  abort: true,
});
