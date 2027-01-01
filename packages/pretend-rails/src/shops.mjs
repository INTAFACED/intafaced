/** Made-up shops in Indonesia and the codes at their tills. Only a shop in this list can be paid: a real shop's code is read, isn't found
 * here, and is refused before anybody is asked for money. Whole rupiah, and the same rate as the rest of this pretend bank. */
import { randomInt } from 'node:crypto';

export const RUPIAH_PER_DOLLAR = 18522n;
const field = (tag, text) => tag + String(text.length).padStart(2, '0') + text;
const shops = [
  {
    id: 'ID0000000000001',
    token: 'shop_one',
    name: 'Kopi Satu',
    city: 'Jakarta',
    about: 'A café bill. It can be paid once.',
    bill: '45000',
  },
  { id: 'ID0000000000002', token: 'shop_two', name: 'Warung Dua', city: 'Ubud', about: 'A sticker. You type the amount.' },
  {
    id: 'ID0000000000003',
    token: 'shop_silent',
    name: 'Toko Tiga',
    city: 'Denpasar',
    about: 'The answer gets lost on the way.',
    bill: '30000',
  },
  {
    id: 'ID0000000000004',
    token: 'shop_closed',
    name: 'Toko Empat',
    city: 'Bandung',
    about: 'This shop can’t be paid. Your dollars come back.',
    bill: '25000',
  },
  {
    id: 'ID0000000000005',
    token: 'shop_sticker',
    name: 'Kopi Satu',
    city: 'Jakarta',
    about: 'A sticker somebody put over the café’s own. Pay the café first, then scan this.',
  },
  {
    id: 'ID0000000000006',
    token: 'shop_service',
    name: 'Restoran Enam',
    city: 'Jakarta',
    about: 'The shop adds 10% for service.',
    bill: '200000',
    adds: field('55', '03') + field('57', '10'),
  },
  {
    id: 'ID0000000000007',
    token: 'shop_tip',
    name: 'Kedai Tujuh',
    city: 'Ubud',
    about: 'You can add a tip.',
    bill: '50000',
    adds: field('55', '01'),
  },
];
/** What a code calls its shop, so that no cashier and no other app takes it for a real one. Whoever asks us hears the shop's own name. */
export const inCode = (name) => 'Simulated ' + name;
export const shopOf = (token) => {
  const shop = shops.find((one) => one.token === token);
  return shop && { token, currency: 'IDR', perDollar: RUPIAH_PER_DOLLAR };
};
/** Its payment is made, and the answer never gets back. */
export const isSilent = (token) => token === 'shop_silent';
/** It takes no payment at all. */
export const isClosed = (token) => token === 'shop_closed';

export function checksum(text) {
  let value = 65535;
  for (const byte of Buffer.from(text, 'latin1')) {
    value ^= byte << 8;
    for (let n = 0; n < 8; n++) value = ((value << 1) ^ (value & 32768 ? 0x1021 : 0)) & 65535;
  }
  return value.toString(16).toUpperCase().padStart(4, '0');
}
function fields(text) {
  const out = new Map();
  for (let at = 0; at < text.length;) {
    const head = /^(\d{2})(\d{2})$/.exec(text.slice(at, at + 4));
    const end = at + 4 + Number(head?.[2]);
    // A field that stands there twice could be read in two ways.
    if (!head || head[2] === '00' || end > text.length || out.has(head[1])) return null;
    out.set(head[1], text.slice(at + 4, end));
    at = end;
  }
  return out;
}
/** What the till adds to a bill: so many rupiah (02, in 56) or so many percent (03, in 57), up to a whole rupiah. Null: the code can't be
 * read in one way only. A charge needs its bill in the code, or nobody could say before the yes what it comes to. */
function addedBy(all, bill) {
  const [way, fixed, percent] = [all.get('55'), all.get('56'), all.get('57')];
  if (way === undefined || way === '01') return fixed === undefined && percent === undefined ? 0n : null;
  if (!bill) return null;
  if (way === '02' && percent === undefined && /^[1-9]\d{0,10}(?:\.00?)?$/.test(fixed ?? '')) return BigInt(fixed.split('.')[0]);
  const part = way === '03' && fixed === undefined && /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(percent ?? '');
  const hundredths = part ? BigInt(part[1]) * 100n + BigInt(part[2] ?? '0') * (part[2]?.length === 1 ? 10n : 1n) : 0n;
  return hundredths ? (BigInt(bill) * hundredths + 9999n) / 10000n : null;
}
/** Whether a payment of so much fits this code: the whole bill with what the till adds, and more only where it asks for a tip. */
export const fits = (shop, minor) =>
  shop.minor === null || shop.minor === minor || (shop.asksTip === true && BigInt(minor) > BigInt(shop.minor));
/** What the code of one of these shops says. Null: it isn't theirs, or something in it was changed. */
export function readShopCode(code) {
  if (
    typeof code !== 'string' ||
    !/^000201[\x20-\x7e]{10,500}6304[0-9A-F]{4}$/.test(code) ||
    checksum(code.slice(0, -4)) !== code.slice(-4)
  )
    return null;
  const all = fields(code);
  const account = all && fields(all.get('51') ?? '');
  const shop = shops.find((one) => one.id === account?.get('02'));
  const known = ['00', '01', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '62', '63'];
  if (
    !shop ||
    [...all.keys()].some((tag) => !known.includes(tag)) ||
    account.get('00') !== 'ID.CO.QRIS.WWW' ||
    all.get('53') !== '360' ||
    all.get('58') !== 'ID' ||
    all.get('59') !== inCode(shop.name) ||
    all.get('60') !== shop.city
  )
    return null;
  const once = all.get('01') === '12';
  const price = all.get('54');
  const asked = price === undefined ? null : (/^([1-9]\d{0,11})(?:\.00?)?$/.exec(price)?.[1] ?? undefined);
  const added = addedBy(all, asked);
  const minor = asked && added ? String(BigInt(asked) + added) : asked;
  const bill = fields(all.get('62') ?? '')?.get('01');
  // A code for one payment names its amount and its bill. Without them nobody could tell two payments apart.
  if (
    minor === undefined ||
    minor?.length > 12 ||
    added === null ||
    (!once && all.get('01') !== '11') ||
    (once && (minor === null || !bill))
  )
    return null;
  return {
    token: shop.token,
    number: shop.id,
    name: shop.name,
    city: shop.city,
    tail: shop.id.slice(-4),
    country: 'ID',
    currency: 'IDR',
    // With what the till adds, which `charge` names.
    minor,
    charge: added ? String(added) : null,
    asksTip: all.get('55') === '01',
    once,
  };
}
export function writeShopCode({ id, name, city, adds = '' }, bill, minor) {
  const text =
    field('00', '01') +
    field('01', bill ? '12' : '11') +
    field('51', field('00', 'ID.CO.QRIS.WWW') + field('02', id) + field('03', 'UMI')) +
    field('52', '5814') +
    field('53', '360') +
    (minor ? field('54', minor) : '') +
    adds +
    field('58', 'ID') +
    field('59', name) +
    field('60', city) +
    (bill ? field('62', field('01', bill)) : '') +
    '6304';
  return text + checksum(text);
}
/** Something to scan for whoever tries this. Every bill has a new number, so each of them can be paid. */
export const sampleCodes = () =>
  shops.map((shop) => ({
    name: shop.name,
    about: shop.about,
    minor: shop.bill ?? null,
    code: writeShopCode({ ...shop, name: inCode(shop.name) }, shop.bill ? 'T' + String(randomInt(1e9)).padStart(9, '0') : '', shop.bill),
  }));
