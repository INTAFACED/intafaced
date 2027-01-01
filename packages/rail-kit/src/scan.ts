/** Read a merchant's sticker locally. Never visit a URL, trust a display name
 * as a verified payee, or infer acceptance from a network's identifier. */
const QRIS = 'ID.CO.QRIS.WWW';
const TIP = ['55', '56', '57'];
const schemes = [
  ['QRIS', 'ID', '360', 'IDR', /^ID\.CO\.QRIS\.WWW$|^ID\.CO\.QRIS$|^ID\.CO\.QRIS\.NSICCS$/],
  ['Pix', 'BR', '986', 'BRL', /^BR\.GOV\.BCB\.PIX$/],
  ['PromptPay', 'TH', '764', 'THB', /^A00000067701011[12]$/],
  ['PayNow', 'SG', '702', 'SGD', /^SG\.PAYNOW$/],
  ['DuitNow', 'MY', '458', 'MYR', /^A0000006150001$/],
] as const;
type Scheme = (typeof schemes)[number][0] | 'UPI';
export interface ScannedShop {
  scheme: Scheme;
  name: string | null;
  recipient: string;
  currency: string;
  amount: string | null;
  accepted: null;
}
export function checksum(raw: string): string {
  let value = 65535;
  for (const byte of new TextEncoder().encode(raw)) {
    value ^= byte << 8;
    for (let n = 0; n < 8; n++) value = ((value << 1) ^ (value & 32768 ? 0x1021 : 0)) & 65535;
  }
  return value.toString(16).toUpperCase().padStart(4, '0');
}
function fields(text: string) {
  const out = new Map<string, string>();
  for (let i = 0; i < text.length;) {
    const tag = text.slice(i, i + 2);
    const size = text.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(size) || size === '00' || out.has(tag)) return null;
    i += 4;
    const end = i + Number(size);
    if (end > text.length) return null;
    out.set(tag, text.slice(i, end));
    i = end;
  }
  return out;
}
function shop(
  { scheme, currency, recipient }: Pick<ScannedShop, 'scheme' | 'currency' | 'recipient'>,
  [name, price]: [string | undefined, string | undefined],
): ScannedShop | null {
  if (price !== undefined && (!/^\d{1,15}(?:\.\d{1,2})?$/.test(price) || /^0+(?:\.0+)?$/.test(price))) return null;
  if (name !== undefined && (!name.trim() || name.length > 120 || /\p{C}/u.test(name))) return null;
  return { scheme, currency, recipient, name: name?.trim() ?? null, amount: price ?? null, accepted: null };
}
function upi(text: string) {
  const once = new Map<string, string>();
  for (const pair of text.slice(text.indexOf('?') + 1).split('&')) {
    const match = /^(pa|pn|cu|am)=([^=+#&]+)$/.exec(pair);
    if (!match || !match[1] || !match[2] || once.has(match[1])) return null;
    try {
      const item = decodeURIComponent(match[2]);
      if (/[&=#?%+]/.test(item)) return null;
      once.set(match[1], item);
    } catch {
      return null;
    }
  }
  const id = once.get('pa') ?? '';
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+$/i.test(id) || (once.get('cu') ?? 'INR') !== 'INR') return null;
  return shop({ scheme: 'UPI', currency: 'INR', recipient: id }, [once.get('pn'), once.get('am')]);
}

// Keep only static templates with a visible recipient. Never resolve URLs.
// In the supported subset each character is also exactly one encoded byte.
function account(data: string) {
  const template = fields(data);
  const gui = template?.get('00')?.toUpperCase();
  // The national QRIS account has its number in 02, and no 01.
  if (!template || !gui || !data.startsWith('00') || !(template.has('01') || (gui === QRIS && template.has('02')))) return null;
  const identifiers: string[] = [];
  for (const [tag, value] of template) {
    if (tag === '00') continue;
    if (!['01', '02', '03', '04'].includes(tag) || !/^[A-Za-z0-9@._+-]+$/.test(value)) return null;
    identifiers.push(value);
  }
  return { gui, identifiers };
}

/** A till may ask for a tip (01), or add a service charge of so much (02, in 56) or so many percent (03, in 57). */
function tipReads(top: Map<string, string>): boolean {
  const [way, fixed, percent] = [top.get('55'), top.get('56'), top.get('57')];
  if (way === '02') return percent === undefined && /^(?!0+(?:\.0+)?$)\d{1,13}(?:\.\d{1,2})?$/.test(fixed ?? '');
  if (way === '03') return fixed === undefined && /^(?!0+(?:\.0+)?$)\d{1,2}(?:\.\d{1,2})?$/.test(percent ?? '');
  return (way === undefined || way === '01') && fixed === undefined && percent === undefined;
}

export function readShop(text: string): ScannedShop | null {
  if (text.length > 2048 || /\p{C}/u.test(text)) return null;
  if (/^upi:\/\/pay\?[^#]+$/i.test(text)) return upi(text);
  if (
    !/^[\x20-\x7e]+$/.test(text) ||
    !text.startsWith('000201') ||
    !/^6304[0-9A-F]{4}$/.test(text.slice(-8)) ||
    checksum(text.slice(0, -4)) !== text.slice(-4)
  )
    return null;
  const top = fields(text);
  if (!top || top.get('63') !== text.slice(-4) || !['11', '12', undefined].includes(top.get('01'))) return null;
  const accounts: { tag: string; gui: string; identifiers: string[] }[] = [];
  for (const [tag, data] of top) {
    if (['00', '01', '52', '53', '54', '58', '59', '60', '61', '62', '63'].includes(tag) || TIP.includes(tag)) continue;
    if (tag < '26' || tag > '51') return null;
    const parsed = account(data);
    if (!parsed) return null;
    accounts.push({ tag, ...parsed });
  }
  const primary = accounts.find((a) => a.tag === '51') ?? accounts[0];
  if (!primary) return null;
  const scheme = schemes.find(([, country, iso, , match]) => country === top.get('58') && iso === top.get('53') && match.test(primary.gui));
  if (!scheme || (scheme[0] === 'Pix' && primary.identifiers.length !== 1)) return null;
  // A till writes a new code for every bill, with its number and its price. Of the others only what stands on a sticker is read.
  if (
    (TIP.some((tag) => top.has(tag)) && !(scheme[0] === 'QRIS' && tipReads(top))) ||
    (top.has('62') && (scheme[0] !== 'QRIS' || !fields(top.get('62') ?? ''))) ||
    (top.get('01') === '12' && !(scheme[0] === 'QRIS' && top.has('54')))
  )
    return null;
  // A QRIS sticker names the shop once for the whole country, in 51, and next to it every firm that may collect for it. All of them are kept.
  const others = accounts.filter((a) => a !== primary);
  if (
    others.length &&
    (primary.tag !== '51' ||
      scheme[0] !== 'QRIS' ||
      others.some((a) => a.tag > '45' || !/^ID\.[A-Z0-9.]+$/.test(a.gui) || schemes[0][4].test(a.gui)))
  )
    return null;
  const recipient = others.length
    ? [primary, ...others].map((a) => a.gui + ' ' + a.identifiers.join(' / ')).join(' · ')
    : primary.identifiers.join(' / ');
  return shop({ scheme: scheme[0], currency: scheme[3], recipient }, [top.get('59'), top.get('54')]);
}
