/** Reads the national payment code of a shop in Indonesia, as its till or its sticker shows it. It asks nobody: whoever pays still has to know the shop. */
/** The code's own check digits. */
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
const KNOWN = ['00', '01', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63'];
/** Null: something in it was changed, or it can be read in more than one way. Accounts at other networks (26 to 50) may stand beside the national one. */
export function readCode(code) {
  if (
    typeof code !== 'string' ||
    !/^000201[\x20-\x7e]{10,500}6304[0-9A-F]{4}$/.test(code) ||
    checksum(code.slice(0, -4)) !== code.slice(-4)
  )
    return null;
  const all = fields(code);
  const account = all && fields(all.get('51') ?? '');
  const [number, name, city] = [account?.get('02'), all?.get('59'), all?.get('60')];
  if (
    !number ||
    !name ||
    !city ||
    [...all.keys()].some((tag) => !KNOWN.includes(tag) && !(tag >= '26' && tag <= '50')) ||
    account.get('00') !== 'ID.CO.QRIS.WWW' ||
    all.get('53') !== '360' ||
    all.get('58') !== 'ID'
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
    number,
    name,
    city,
    tail: number.slice(-4),
    country: 'ID',
    currency: 'IDR',
    // With what the till adds, which `charge` names.
    minor,
    charge: added ? String(added) : null,
    asksTip: all.get('55') === '01',
    once,
  };
}
