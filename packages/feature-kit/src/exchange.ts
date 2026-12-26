/** Where a service reads: the real address, or a stand-in on this computer. Anything else stops the start. */
export function exchangeAddress(value: string | undefined, real: string, refusal: string): string {
  if (value === undefined || value.trim() === '') return real;
  const url = new URL(value);
  const isHere = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const plain = url.origin + url.pathname.replace(/\/+$/, '');
  if (!isHere && plain !== real) throw new Error(`${refusal}: only ${real} or an address on this computer`);
  return plain;
}

/** The exchange allows one machine this much a minute, for everything that runs on it. */
export const EXCHANGE_LIMIT = 1_200;
/**
 * How much of it one service may use in a minute. Whoever runs all of them sets it, because the shares have to add up. **Blank means that no
 * request leaves, to none of these places:** `null`, and the service refuses with a name of its own. `real`: the exchange's
 * own address. Any other `address` is a stand-in on this computer, and that has no such limit.
 */
export function exchangeShare(
  value: string | undefined,
  { address, real, refusal }: { address: string; real: string; refusal: string },
): number | null {
  if (value === undefined || value.trim() === '') return null;
  const share = Number(value);
  const most = address === real ? EXCHANGE_LIMIT : Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(share) || share < 1 || share > most) throw new Error(`${refusal}: a whole number from 1 to ${most}, or blank`);
  return share;
}
