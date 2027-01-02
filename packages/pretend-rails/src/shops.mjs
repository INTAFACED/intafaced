/** Made-up shops in Indonesia and the codes at their tills. Only a shop in this list can be paid: a real shop's code is read, isn't found
 * here, and is refused before anybody is asked for money. Whole rupiah, and the same rate as the rest of this pretend bank. */
import { randomInt } from 'node:crypto';
import { checksum, readCode } from './connect/code.mjs';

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
/** Two more, with a second pretend partner that takes the guest's dollars directly (`straight.mjs`). They are offered only where it stands, and the partner
 * of the shops above can't read their codes. `end`: what becomes of each payment there. Blank: the shop is paid. */
const straightShops = [
  {
    id: 'ID0000000000008',
    token: 'shop_straight',
    name: 'Warung Delapan',
    city: 'Ubud',
    about: 'Your dollars go from your wallet straight to the partner that pays the shop.',
    bill: '61000',
  },
  {
    id: 'ID0000000000009',
    token: 'shop_straight_back',
    name: 'Toko Sembilan',
    city: 'Denpasar',
    about: 'Your dollars go straight to the partner. It can’t pay the shop, and sends them back in about a minute.',
    bill: '35000',
    end: 'returning',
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

/** What the code of one of these shops says. Null: it isn't theirs, or something in it was changed. */
export const readShopCode = (code) => readsIn(shops, code);
/** The same for the shops of the partner that takes the guest's dollars directly. */
export const readStraightCode = (code) => readsIn(straightShops, code);
function readsIn(list, code) {
  const said = readCode(code);
  const shop = list.find((one) => one.id === said?.number);
  if (!shop || said.name !== inCode(shop.name) || said.city !== shop.city) return null;
  return { token: shop.token, ...said, name: shop.name, ...(shop.end && { end: shop.end }) };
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
export const sampleCodes = () => codesOf(shops);
export const straightCodes = () => codesOf(straightShops);
const codesOf = (list) =>
  list.map((shop) => ({
    name: shop.name,
    about: shop.about,
    minor: shop.bill ?? null,
    code: writeShopCode({ ...shop, name: inCode(shop.name) }, shop.bill ? 'T' + String(randomInt(1e9)).padStart(9, '0') : '', shop.bill),
  }));
