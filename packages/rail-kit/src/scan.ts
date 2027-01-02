/** Read a merchant's code locally. Never visit a URL, trust a display name
 * as a verified payee, or infer acceptance from a network's identifier. */
const QRIS = 'ID.CO.QRIS.WWW';
type Scheme = 'QRIS' | 'PayNow' | 'PromptPay' | 'DuitNow' | 'Pix' | 'UPI';
/** What the shop adds to its bill: so much in its own money, or so many percent of it. */
export type Charge = { readonly fixed: string } | { readonly percent: string };
export interface ScannedShop {
  scheme: Scheme;
  name: string | null;
  recipient: string;
  currency: string;
  /** The bill, as the code says it, without the shop's charge. Null: whoever pays types it. */
  amount: string | null;
  charge: Charge | null;
  asksTip: boolean;
  /** Made for one bill, so it is paid once. */
  once: boolean;
  /** The number of the bill, where the code has one. */
  bill: string | null;
  /** The last day it may be paid on, as 2027-01-31. */
  until: string | null;
  accepted: null;
}
/** Why a code can't be read for certain. The app says it in words. */
export type Unread =
  | 'damaged'
  | 'unknown system'
  | 'two accounts'
  | 'other country'
  | 'no account'
  | 'asks online'
  | 'amount'
  | 'no amount'
  | 'charge'
  | 'over'
  | 'not understood';
export type CodeRead = { readonly ok: true; readonly shop: ScannedShop } | { readonly ok: false; readonly why: Unread };
class No extends Error {
  constructor(readonly why: Unread) {
    super(why);
  }
}
const no = (why: Unread): never => {
  throw new No(why);
};

export function checksum(raw: string): string {
  let value = 65535;
  for (const byte of new TextEncoder().encode(raw)) {
    value ^= byte << 8;
    for (let n = 0; n < 8; n++) value = ((value << 1) ^ (value & 32768 ? 0x1021 : 0)) & 65535;
  }
  return value.toString(16).toUpperCase().padStart(4, '0');
}
type Fields = ReadonlyMap<string, string>;
function fields(text: string): Fields | null {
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
const ZERO = /^0+(?:\.0+)?$/;
/** An amount that is there and can't be paid is never "no amount": whoever pays would type another one. */
const amountOf = (text: string | undefined): string | null =>
  text === undefined ? null : /^\d{1,13}(?:\.\d{1,2})?$/.test(text) && !ZERO.test(text) ? text : no('amount');
/** What a code calls its shop. Some systems leave it out, and some write that there is none. */
function nameOf(text: string | undefined): string | null {
  const name = text?.trim();
  if (text === undefined || /^N\/?A$/i.test(name ?? '')) return null;
  return name && name.length <= 120 && !/\p{C}/u.test(name) ? name : no('not understood');
}

interface Account {
  readonly tag: string;
  readonly gui: string;
  readonly of: Fields;
}
interface Payee {
  readonly recipient: string;
  readonly until?: string;
}
interface Country {
  readonly scheme: Exclude<Scheme, 'UPI'>;
  readonly country: string;
  readonly iso: string;
  readonly currency: string;
  /** The names that this system gives its own accounts. */
  readonly gui: RegExp;
  /** Root fields of its own, that say nothing about who is paid or how much. */
  readonly own?: readonly string[];
  /** Every firm in the code belongs to this system. Elsewhere one label may also hold other systems, which are left alone. */
  readonly whole?: true;
  readonly noCharge?: true;
  payee(accounts: readonly Account[], now: number, amount: string | null): Payee;
}
const ID = /^[A-Za-z0-9@._+-]+$/;
const only = (of: Fields, tags: readonly string[]): boolean => [...of.keys()].every((tag) => tag === '00' || tags.includes(tag));
const one = (accounts: readonly Account[]): Account => (accounts.length === 1 && accounts[0] ? accounts[0] : no('two accounts'));
const isDay = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(day);
};

/** The day where the code is paid: a code of Singapore ends there and not where the phone is. */
const dayIn = (now: number, hours: number): string => new Date(now + hours * 3_600_000).toISOString().slice(0, 10);

const COUNTRIES: readonly Country[] = [
  {
    scheme: 'QRIS',
    country: 'ID',
    iso: '360',
    currency: 'IDR',
    whole: true,
    gui: /^ID\.CO\.QRIS\.WWW$|^ID\.CO\.QRIS$|^ID\.CO\.QRIS\.NSICCS$/,
    // A sticker names the shop once for the whole country, in 51, and next to it every firm that may collect for it. All of them are kept.
    payee(accounts) {
      const said = accounts.map((a) => {
        // The national account has its number in 02, and no 01.
        if (!only(a.of, ['01', '02', '03', '04']) || !(a.of.has('01') || (a.gui === QRIS && a.of.has('02')))) return no('not understood');
        const numbers = [...a.of].filter(([tag]) => tag !== '00').map(([, value]) => value);
        return numbers.every((n) => ID.test(n)) ? { ...a, numbers: numbers.join(' / ') } : no('not understood');
      });
      const primary = said.find((a) => a.tag === '51') ?? said[0] ?? no('unknown system');
      if (!this.gui.test(primary.gui)) return no('unknown system');
      const others = said.filter((a) => a !== primary);
      if (!others.length) return { recipient: primary.numbers };
      if (primary.tag !== '51' || others.some((a) => a.tag > '45' || !/^ID\.[A-Z0-9.]+$/.test(a.gui) || this.gui.test(a.gui)))
        return no('two accounts');
      return { recipient: [primary, ...others].map((a) => `${a.gui} ${a.numbers}`).join(' · ') };
    },
  },
  {
    scheme: 'PayNow',
    country: 'SG',
    iso: '702',
    currency: 'SGD',
    gui: /^SG\.PAYNOW$/,
    payee(accounts, now, amount) {
      const { of } = one(accounts);
      const [kind, to, open, day] = ['01', '02', '03', '04'].map((tag) => of.get(tag));
      if (!only(of, ['01', '02', '03', '04', '05']) || !to) return no(to ? 'not understood' : 'no account');
      // 0 is a phone, 2 a firm's number.
      if (!(kind === '0' ? /^\+[1-9]\d{7,14}$/ : kind === '2' ? /^(?:[A-Z0-9]{9,10}|[A-Z0-9]{12,13})$/ : /$^/).test(to))
        return no('no account');
      if (open !== undefined && open !== '0' && open !== '1') return no('not understood');
      if (open === '0' && !amount) return no('no amount');
      if (day === undefined) return { recipient: to };
      const until = /^\d{8}$/.test(day) ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}` : '';
      if (!isDay(until)) return no('not understood');
      return dayIn(now, 8) > until ? no('over') : { recipient: to, until };
    },
  },
  {
    scheme: 'PromptPay',
    country: 'TH',
    iso: '764',
    currency: 'THB',
    gui: /^A00000067701/,
    own: ['80', '81'],
    payee(accounts) {
      // 113 is another way to collect for the same shop, and stands next to 112.
      const { gui, of } = one(accounts.filter((a) => a.gui !== 'A000000677010113'));
      if (gui === 'A000000677010112') {
        const [biller, ...refs] = ['01', '02', '03'].map((tag) => of.get(tag));
        if (!only(of, ['01', '02', '03']) || refs.some((ref) => ref !== undefined && !/^[A-Za-z0-9]{1,25}$/.test(ref)))
          return no('not understood');
        if (!/^\d{15}$/.test(biller ?? '')) return no('no account');
        return { recipient: [biller, ...refs].filter(Boolean).join(' / ') };
      }
      // 114 and the codes for abroad need an answer from the bank first.
      if (gui !== 'A000000677010111' || !only(of, ['01', '02', '03', '04'])) return no('not understood');
      if (of.size > 2) return no('two accounts');
      const shapes = { '01': /^0066\d{9}$/, '02': /^\d{13}$/, '03': /^\d{15}$/, '04': /^\d{10,43}$/ };
      const found = Object.entries(shapes).find(([tag, shape]) => shape.test(of.get(tag) ?? ''));
      return { recipient: (found && of.get(found[0])) ?? no('no account') };
    },
  },
  {
    scheme: 'DuitNow',
    country: 'MY',
    iso: '458',
    currency: 'MYR',
    gui: /^A0000006150001$/,
    own: ['82'],
    payee(accounts) {
      const { of } = one(accounts);
      // 01 is the bank that collects. Who is paid stands in 02.
      const [bank, to] = [of.get('01'), of.get('02')];
      if (!only(of, ['01', '02', '03'])) return no('not understood');
      if (!/^\d{1,11}$/.test(bank ?? '') || !to || !ID.test(to)) return no('no account');
      return { recipient: `${bank} / ${to}` };
    },
  },
  {
    scheme: 'Pix',
    country: 'BR',
    iso: '986',
    currency: 'BRL',
    gui: /^BR\.GOV\.BCB\.PIX$/,
    noCharge: true,
    payee(accounts) {
      const { of } = one(accounts);
      const key = of.get('01');
      // The bill and its price are kept behind an address, and what the code itself says of them doesn't count.
      if (of.has('25')) return no(key ? 'two accounts' : 'asks online');
      if (!only(of, ['01', '02'])) return no('not understood');
      return key && PIX.test(key) ? { recipient: key } : no('no account');
    },
  },
];
/** A person's or a firm's number, a phone, an e-mail address or a random key. */
const PIX =
  /^(?:\d{11}|[0-9A-Z]{12}\d{2}|\+[1-9]\d{7,14}|[a-z0-9.!#$&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

/** 01 asks for a tip, 02 adds so much (in 56) and 03 so many percent (in 57). */
function addsTo(top: Fields): Pick<ScannedShop, 'charge' | 'asksTip'> {
  const [way, fixed, percent] = [top.get('55'), top.get('56'), top.get('57')];
  const none = fixed === undefined && percent === undefined;
  if (way === undefined && none) return { charge: null, asksTip: false };
  if (way === '01' && none) return { charge: null, asksTip: true };
  if (way === '02' && fixed && percent === undefined && /^\d{1,13}(?:\.\d{1,2})?$/.test(fixed) && !ZERO.test(fixed))
    return { charge: { fixed }, asksTip: false };
  if (way === '03' && percent && fixed === undefined && /^\d{1,2}(?:\.\d{1,2})?$/.test(percent) && !ZERO.test(percent))
    return { charge: { percent }, asksTip: false };
  return no('charge');
}
/** Three stars stand for a number that the code doesn't have. */
function billOf(top: Fields): string | null {
  const more = top.get('62');
  if (more === undefined) return null;
  const of = fields(more) ?? no('not understood');
  return [of.get('01'), of.get('05')].find((number) => number !== undefined && number !== '***') ?? null;
}
const COMMON = ['00', '01', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63', '64'];

function sticker(text: string, now: number): ScannedShop {
  if (!/^6304[0-9A-F]{4}$/.test(text.slice(-8)) || checksum(text.slice(0, -4)) !== text.slice(-4)) return no('damaged');
  const top = fields(text);
  // Only the shop's name in its own language, in 64, may have letters of another alphabet.
  if (!top || top.get('63') !== text.slice(-4) || [...top].some(([tag, value]) => tag !== '64' && !/^[\x20-\x7e]+$/.test(value)))
    return no('not understood');

  const accounts: Account[] = [];
  for (const [tag, data] of top) {
    if (tag < '26' || tag > '51') continue;
    const of = data.startsWith('00') ? fields(data) : null;
    accounts.push({ tag, gui: (of?.get('00') ?? no('not understood')).toUpperCase(), of: of ?? no('not understood') });
  }
  const systems = COUNTRIES.filter((c) => accounts.some((a) => c.gui.test(a.gui)));
  const country = systems[0] ?? no('unknown system');
  if (systems.length > 1) return no('two accounts');
  if (top.get('58') !== country.country || top.get('53') !== country.iso) return no('other country');

  for (const tag of top.keys()) {
    const card = tag > '01' && tag < '26';
    if (!(COMMON.includes(tag) || (tag > '25' && tag < '52') || (card && !country.whole) || country.own?.includes(tag)))
      return no('not understood');
  }
  // Malaysia's codes say that they are of the second edition.
  const edition = top.get('00');
  const once = top.get('01') === '12';
  if (!(edition === '01' || (edition === '02' && country.scheme === 'DuitNow')) || !['11', '12', undefined].includes(top.get('01')))
    return no('not understood');

  const amount = amountOf(top.get('54'));
  const { recipient, until } = country.payee(country.whole ? accounts : accounts.filter((a) => country.gui.test(a.gui)), now, amount);
  // A till writes a new code for every bill, with its price.
  if (once && !amount) return no('no amount');
  const adds = addsTo(top);
  if (country.noCharge && (adds.charge || adds.asksTip)) return no('charge');
  return {
    scheme: country.scheme,
    name: nameOf(top.get('59')),
    recipient,
    currency: country.currency,
    amount,
    ...adds,
    once,
    bill: billOf(top),
    until: until ?? null,
    accepted: null,
  };
}

/** The names of the linking specification 1.6. Another one may change what is paid, so it is refused. */
const UPI = ['pa', 'pn', 'mc', 'tid', 'tr', 'tn', 'am', 'mam', 'cu', 'url', 'mode', 'sign', 'orgid', 'mid', 'msid', 'mtid'];
/** It has no checksum, and its signature can't be checked here. */
function upi(text: string): ScannedShop {
  if (!/^upi:\/\/pay\?[^#]+$/i.test(text) || !/^[\x21-\x7e]+$/.test(text)) return no('not understood');
  const of = new Map<string, string>();
  for (const pair of text.slice(text.indexOf('?') + 1).split('&')) {
    const at = pair.indexOf('=');
    const key = pair.slice(0, at);
    if (at < 1 || !UPI.includes(key) || of.has(key)) return no('not understood');
    let value = pair.slice(at + 1);
    if (key !== 'sign') {
      try {
        value = decodeURIComponent(value);
      } catch {
        return no('not understood');
      }
      if (/\p{C}/u.test(value) || (key !== 'url' && /[&=#?%+]/.test(value))) return no('not understood');
    }
    of.set(key, value);
  }
  // What isn't there may be left out or said to be nothing.
  const get = (key: string): string | undefined => (/^(?:null)?$/i.test(of.get(key) ?? '') ? undefined : of.get(key));
  const recipient = get('pa') ?? no('no account');
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+$/i.test(recipient)) return no('no account');
  if ((get('cu') ?? 'INR') !== 'INR') return no('other country');
  const [amount, least] = [amountOf(get('am')), amountOf(get('mam'))];
  // The least that may be paid: a second price, unless it's the same.
  if (least && Number(least) !== Number(amount)) return no('amount');
  const bill = get('tr') ?? null;
  return {
    scheme: 'UPI',
    name: nameOf(get('pn')),
    recipient,
    currency: 'INR',
    amount,
    charge: null,
    asksTip: false,
    once: Boolean(amount && bill),
    bill,
    until: null,
    accepted: null,
  };
}

/** Whether a text is meant as a shop's code at all. */
export const looksLikeCode = (text: string): boolean => /^(?:0002\d\d|upi:)/i.test(text);

export function readCode(text: string, now = Date.now()): CodeRead {
  try {
    if (!looksLikeCode(text) || text.length > 2048 || /\p{C}/u.test(text)) return { ok: false, why: 'not understood' };
    return { ok: true, shop: /^upi:/i.test(text) ? upi(text) : sticker(text, now) };
  } catch (error) {
    if (error instanceof No) return { ok: false, why: error.why };
    throw error;
  }
}
/** Null: it can't be read for certain, and `readCode` says why. */
export function readShop(text: string, now = Date.now()): ScannedShop | null {
  const read = readCode(text, now);
  return read.ok ? read.shop : null;
}
