// What the exchange, the chain, the market and the leaders' desks say by themselves, past everything of ours that a customer uses (day-outside.mjs).
const THERE = 'http://127.0.0.1:7571';

export async function there(path, body, { key, allow = false } = {}) {
  const res = await fetch(`${THERE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'x-partner-desk-key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  const said = text ? JSON.parse(text) : {};
  if (allow) return { status: res.status, said };
  if (res.status !== 200) throw new Error(`${path} outside answered ${res.status}: ${text.slice(0, 300)}`);
  return said;
}
let venue;
/** What the exchange has on record for a wallet. */
export async function record(owner, path, more = {}) {
  venue ??= (await there('/exchange/venue')).venue;
  return (await there(`/exchange${path}`, { account: { venueId: venue.id, owner, subAccount: null }, ...more })).value;
}
export const exchangeId = async () => (venue ??= (await there('/exchange/venue')).venue).id;

/** Exact sums in 10^-18, as no amount here is ever a number. */
export const units = (text) => {
  const [whole, frac = ''] = String(text).replace('-', '').split('.');
  return (String(text).startsWith('-') ? -1n : 1n) * BigInt(whole + frac.padEnd(18, '0'));
};
export const sum = (all) => all.reduce((total, one) => total + units(one), 0n);
/** The other way round: the plain decimal text of an exact sum above zero. */
export const decimal = (amount) => `${amount / 10n ** 18n}.${String(amount % 10n ** 18n).padStart(18, '0')}`.replace(/\.?0+$/, '');
export const dollars = (amount) => {
  const size = amount < 0n ? -amount : amount;
  const text = `${size / 10n ** 18n}.${String(size % 10n ** 18n).padStart(18, '0')}`.replace(/0{1,16}$/, '');
  return `${amount < 0n ? '-' : ''}$${text}`;
};
