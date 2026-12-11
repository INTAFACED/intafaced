import { en, isPluralMessage, type Catalog, type Message, type PluralMessage } from './catalog.js';

const ACCENTED: Readonly<Record<string, string>> = {
  a: 'á',
  b: 'ƀ',
  c: 'ç',
  d: 'ð',
  e: 'é',
  g: 'ĝ',
  h: 'ĥ',
  i: 'í',
  j: 'ĵ',
  k: 'ķ',
  l: 'ļ',
  m: 'ɱ',
  n: 'ñ',
  o: 'ó',
  r: 'ŕ',
  s: 'š',
  t: 'ţ',
  u: 'ú',
  w: 'ŵ',
  y: 'ý',
  z: 'ž',
  A: 'Å',
  C: 'Ç',
  E: 'É',
  I: 'Î',
  N: 'Ñ',
  O: 'Ö',
  S: 'Š',
  U: 'Ü',
  Y: 'Ý',
};

const PADDING = '~·ẅ';

export interface PseudoOptions {
  readonly expansion?: number;
  readonly brackets?: boolean;
}

export function pseudoLocalize(text: string, options: PseudoOptions = {}): string {
  const expansion = options.expansion ?? 1.3;
  const brackets = options.brackets ?? true;

  let out = '';
  let visible = 0;
  const pieces = text.split(/(\{\w+\})/);
  for (let index = 0; index < pieces.length; index++) {
    const piece = pieces[index] ?? '';
    if (index % 2 === 1) {
      out += piece;
      continue;
    }
    for (const ch of piece) {
      out += ACCENTED[ch] ?? ch;
      visible += 1;
    }
  }

  const target = Math.ceil(visible * expansion);
  let pad = '';
  for (let i = 0; visible + pad.length < target; i++) pad += PADDING.charAt(i % PADDING.length);
  if (pad) out += ` ${pad}`;
  return brackets ? `⟦${out}⟧` : out;
}

function pseudoMessage(message: Message, options: PseudoOptions): Message {
  if (!isPluralMessage(message)) return pseudoLocalize(message, options);
  const out: Record<string, string> = {};
  for (const [category, text] of Object.entries(message)) {
    if (typeof text === 'string') out[category] = pseudoLocalize(text, options);
  }
  return out as PluralMessage;
}

export function pseudoCatalog(options: PseudoOptions = {}): Catalog {
  const out: Record<string, Message> = {};
  for (const [key, message] of Object.entries(en)) out[key] = pseudoMessage(message as Message, options);
  return out as Catalog;
}

export interface RtlSample {
  readonly lang: 'ar' | 'he';
  readonly balanceLabel: string;
  readonly send: string;
  readonly receive: string;
  readonly confirm: string;
  readonly cancel: string;
  readonly settings: string;
  readonly paragraph: string;
  readonly name: string;
}

export const RTL_SAMPLES: Readonly<Record<'ar' | 'he', RtlSample>> = {
  ar: {
    lang: 'ar',
    balanceLabel: 'الرصيد المتاح',
    send: 'إرسال',
    receive: 'استلام',
    confirm: 'تأكيد',
    cancel: 'إلغاء',
    settings: 'الإعدادات',
    paragraph: 'تظهر هنا جميع المعاملات التي أجريتها خلال الشهر الماضي، مرتبة من الأحدث إلى الأقدم.',
    name: 'محمد عبد الرحمن',
  },
  he: {
    lang: 'he',
    balanceLabel: 'יתרה זמינה',
    send: 'שליחה',
    receive: 'קבלה',
    confirm: 'אישור',
    cancel: 'ביטול',
    settings: 'הגדרות',
    paragraph: 'כאן מופיעות כל הפעולות שביצעת בחודש האחרון, מהחדשה ביותר לישנה ביותר.',
    name: 'נועה לוי',
  },
};

export const FIXTURE_LABEL = 'TEST';

export const BIDI_TRAPS = {
  address: '0x52908400098527886E0F7030069857D2E4169EE7',
  iban: 'GB33 BUKB 2020 1555 5555 55',
  txHash: '0x9f3c4be1a07d2e6c5b18f0d3a2e4c7b6d5f8e9a0b1c2d3e4f5a6b7c8d9e0f1a2',
  negativeAmount: '-1,234.50',
  amountWithTicker: '0.5 USDC',
  pair: 'BTC/USDT',
  sortCode: '20-20-15',
} as const;
