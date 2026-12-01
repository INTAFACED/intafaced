/** A positive decimal as the person types it: digits, at most one point, above zero. Never read through a JS number. */
export const isPrice = (raw: string): boolean => /^\d+(?:\.\d+)?$/.test(raw.trim()) && /[1-9]/.test(raw.trim());

/**
 * The price one tick up (`dir` 1) or down (-1), in scaled bigints so no digit is lost. A blank or malformed price, or a
 * step that would reach zero or below, gives back the price as it was.
 */
export function stepPrice(raw: string, tick: string, dir: 1 | -1): string {
  const value = raw.trim();
  if (!isPrice(value) || !isPrice(tick)) return raw;
  const places = Math.max(fractionOf(value).length, fractionOf(tick).length);
  const next = scaled(value, places) + BigInt(dir) * scaled(tick, places);
  if (next <= 0n) return raw;
  const digits = next.toString().padStart(places + 1, '0');
  return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

const fractionOf = (value: string) => value.split('.')[1] ?? '';
const scaled = (value: string, places: number) => {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(places, '0'));
};
