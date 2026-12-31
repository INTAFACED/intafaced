/** Read a merchant's sticker locally. Never visit a URL, trust a display name
 * as a verified payee, or infer acceptance from a network's identifier. */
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
function shop(scheme: Scheme, currency: string, [name, price]: [string | undefined, string | undefined]): ScannedShop | null {
  if (price !== undefined && (!/^\d{1,15}(?:\.\d{1,2})?$/.test(price) || /^0+(?:\.0+)?$/.test(price))) return null;
  if (name !== undefined && (!name.trim() || name.length > 120 || /\p{C}/u.test(name))) return null;
  return { scheme, currency, name: name?.trim() ?? null, amount: price ?? null, accepted: null };
}
function upi(text: string) {
  const pairs = new URLSearchParams(text.slice(text.indexOf('?') + 1));
  const once = new Map<string, string>();
  for (const [key, item] of pairs) {
    if (!/^[a-z]+$/.test(key) || once.has(key)) return null;
    once.set(key, item);
  }
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+$/i.test(once.get('pa') ?? '') || (once.get('cu') ?? 'INR') !== 'INR') return null;
  return shop('UPI', 'INR', [once.get('pn'), once.get('am')]);
}

export function readShop(text: string): ScannedShop | null {
  if (text.length > 2048 || /\p{C}/u.test(text)) return null;
  if (/^upi:\/\/pay\?[^#]+$/i.test(text)) return upi(text);
  if (!text.startsWith('000201') || !/^6304[0-9A-F]{4}$/.test(text.slice(-8)) || checksum(text.slice(0, -4)) !== text.slice(-4))
    return null;
  const top = fields(text);
  if (!top || top.get('63') !== text.slice(-4) || top.has('55') || top.has('56') || top.has('57')) return null;
  const accounts = Array.from(top).filter(([id]) => id >= '26' && id <= '51');
  // QRIS can put a domestic acquirer beside the national merchant ID.
  if (accounts.length > 1) {
    if (top.get('58') !== 'ID' || !top.has('51')) return null;
    for (const [id, data] of accounts) {
      const gui = fields(data)?.get('00')?.toUpperCase();
      if (!gui || (id === '51' ? !schemes[0][4].test(gui) : !/^ID\.[A-Z0-9.]+$/.test(gui))) return null;
    }
  }
  const template = fields(top.get('51') ?? accounts[0]?.[1] ?? '');
  if (!template || template.size < 2) return null;
  const gui = template.get('00')?.toUpperCase() ?? '';
  const scheme = schemes.find(([, country, iso, , match]) => country === top.get('58') && iso === top.get('53') && match.test(gui));
  if (!scheme || (scheme[0] === 'Pix' && template.has('01') === template.has('25'))) return null;
  return shop(scheme[0], scheme[3], [top.get('59'), top.get('54')]);
}
