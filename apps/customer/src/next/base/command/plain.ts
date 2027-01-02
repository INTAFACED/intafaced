/** A name as it is compared: small letters, without signs. */

/** "S&P 500" and "s p 500" are the same; accents, case and signs don't count. */
export const plain = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
