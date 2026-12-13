import { z } from 'zod';

const AMOUNT = /^(-)?(\d+)(?:\.(\d+))?$/;
const PLACES = 18;
const WHOLE_LIMIT = 10n ** 20n;

function readAmount(value: string): { negative: boolean } | null {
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
