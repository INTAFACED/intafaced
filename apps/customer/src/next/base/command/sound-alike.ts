/**
 * Teen/ten sound-alike offer for spoken trades (13/30, 14/40, 15/50 … 19/90, EN & DE).
 *
 * Chrome's on-device SODA recognizer often emits only a single reading (`maxAlternatives = 1`),
 * so when a spoken amount, price, or percentage is a teen/ten sound-alike we show the understood
 * trade as normal (never blocking) and offer one quiet inline press ("or $15?") beside the amount.
 * Never runs on typed text and never invents an invalid trade: the alternate line is always
 * compiled and validated through the exact same `say` engine.
 */
import type { Draft, Market, MarketId, Said } from '../../plug.ts';
import type { Row } from './rows.ts';
import { dollars } from '../dollars.ts';

export interface SoundAlike {
  /** Quiet inline button text beside the amount, e.g. "or $15?", "or 50%?", "or 15 SOL?", "or 40,000?". */
  readonly label: string;
  /** Rewritten line that compiles cleanly into the alternate draft. */
  readonly line: string;
}

const DIGIT_SWAP: Readonly<Record<string, string>> = {
  '13': '30',
  '30': '13',
  '14': '40',
  '40': '14',
  '15': '50',
  '50': '15',
  '16': '60',
  '60': '16',
  '17': '70',
  '70': '17',
  '18': '80',
  '80': '18',
  '19': '90',
  '90': '19',
};

const WORD_SWAP: Readonly<Record<string, readonly [alt: string, num: string]>> = {
  thirteen: ['thirty', '30'],
  thirty: ['thirteen', '13'],
  fourteen: ['forty', '40'],
  forty: ['fourteen', '14'],
  fifteen: ['fifty', '50'],
  fifty: ['fifteen', '15'],
  sixteen: ['sixty', '60'],
  sixty: ['sixteen', '16'],
  seventeen: ['seventy', '70'],
  seventy: ['seventeen', '17'],
  eighteen: ['eighty', '80'],
  eighty: ['eighteen', '18'],
  nineteen: ['ninety', '90'],
  ninety: ['nineteen', '19'],
  dreizehn: ['dreißig', '30'],
  dreißig: ['dreizehn', '13'],
  dreissig: ['dreizehn', '13'],
  vierzehn: ['vierzig', '40'],
  vierzig: ['vierzehn', '14'],
  fünfzehn: ['fünfzig', '50'],
  fuenfzehn: ['fuenfzig', '50'],
  fünfzig: ['fünfzehn', '15'],
  fuenfzig: ['fuenfzehn', '15'],
  sechzehn: ['sechzig', '60'],
  sechzig: ['sechzehn', '16'],
  siebzehn: ['siebzig', '70'],
  siebzig: ['siebzehn', '17'],
  achtzehn: ['achtzig', '80'],
  achtzig: ['achtzehn', '18'],
  neunzehn: ['neunzig', '90'],
  neunzig: ['neunzehn', '19'],
};

interface Candidate {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly altDigits: string;
  readonly isPercent: boolean;
  readonly isDollar: boolean;
  readonly priority: number;
}

const DIGIT_RE = /(?<![\d.,])(\$?)((?:1[3-9]|[3-9]0)(?:,?000)?)(k\b|%|(?:\s*(?:percent|prozent)\b))?(?![\d.,])/gi;
const PRICE_TAIL_RE =
  /\b(?:limit|at|stopp?|sl|target|tp)\s+(\$?)(\d+(?:,\d{3})*?|\d+)(1[3-9]|[3-9]0)\b(?!\s*(?:%|percent\b|prozent\b|x\b|r\b))/gi;
const WORD_RE =
  /(?<![a-zäöüß])(thirteen|thirty|fourteen|forty|fifteen|fifty|sixteen|sixty|seventeen|seventy|eighteen|eighty|nineteen|ninety|dreizehn|dreißig|dreissig|vierzehn|vierzig|fünfzehn|fuenfzehn|fünfzig|fuenfzig|sechzehn|sechzig|siebzehn|siebzig|achtzehn|achtzig|neunzehn|neunzig)(\s+(?:thousand|tausend)\b)?(\s*(?:%|percent\b|prozent\b))?(?![a-zäöüß])/gi;

function fmtPlain(raw: string): string {
  const [intPart = '', frac] = raw.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac !== undefined ? `${grouped}.${frac}` : grouped;
}

function isLeverageOrTime(raw: string, start: number, end: number): boolean {
  const after = raw.slice(end);
  if (/^\s*(?:x\b|er\b|leverage\b|lev\b|hebel\b|m\b|min(?:s|utes?)?\b|h\b|hr\b|hours?\b|s\b|sec(?:s|onds?)?\b|r\b)/i.test(after)) {
    return true;
  }
  const before = raw.slice(Math.max(0, start - 20), start);
  if (/\b(?:leverage|lev|hebel)\s*(?:to|at|auf)?\s*$/i.test(before)) return true;
  return false;
}

function findCandidates(raw: string): readonly Candidate[] {
  const out: Candidate[] = [];

  for (const m of raw.matchAll(DIGIT_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (isLeverageOrTime(raw, start, end)) continue;
    const dollar = m[1] ?? '';
    const numRaw = m[2]!;
    const suffix = m[3] ?? '';
    const plainDigits = numRaw.replaceAll(',', '');
    const isThousands = plainDigits.endsWith('000');
    const head = isThousands ? plainDigits.slice(0, -3) : plainDigits;
    const swappedHead = DIGIT_SWAP[head];
    if (!swappedHead) continue;
    const isK = /^k$/i.test(suffix);
    const isPercent = /%|percent|prozent/i.test(suffix);
    const hasComma = numRaw.includes(',');
    const swappedNum = isThousands ? (hasComma ? `${swappedHead},000` : `${swappedHead}000`) : swappedHead;
    const altDigits = isThousands || isK ? `${swappedHead}000` : swappedHead;
    const before = raw.slice(Math.max(0, start - 24), start);
    const isStopOrTarget = /\b(?:stopp?|sl|target|tp|take\s+profit|drops?|falls?|rises?)\s*(?:at|to|by|bei|auf)?\s*$/i.test(before);
    out.push({
      start,
      end,
      replacement: `${dollar}${swappedNum}${suffix}`,
      altDigits,
      isPercent,
      isDollar: Boolean(dollar) || /\b(?:bucks|dollars?|usdc|usd)\b/i.test(raw.slice(end, end + 16)),
      priority: isStopOrTarget ? 2 : isPercent ? 1 : 0,
    });
  }

  for (const m of raw.matchAll(WORD_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (isLeverageOrTime(raw, start, end)) continue;
    const word = m[1]!;
    const swap = WORD_SWAP[word.toLowerCase()];
    if (!swap) continue;
    const thousand = m[2] ?? '';
    const pct = m[3] ?? '';
    const isPercent = Boolean(pct);
    const altDigits = thousand ? `${swap[1]}000` : swap[1];
    const before = raw.slice(Math.max(0, start - 24), start);
    const isStopOrTarget = /\b(?:stopp?|sl|target|tp|take\s+profit|drops?|falls?|rises?)\s*(?:at|to|by|bei|auf)?\s*$/i.test(before);
    out.push({
      start,
      end,
      replacement: `${swap[0]}${thousand}${pct}`,
      altDigits,
      isPercent,
      isDollar: /\b(?:bucks|dollars?|usdc|usd)\b/i.test(raw.slice(end, end + 16)),
      priority: isStopOrTarget ? 2 : isPercent ? 1 : 0,
    });
  }

  // Compound spoken prices whose last two digits are a teen/ten pair (e.g. "limit 1450" <-> "1415", "stop 44050" <-> "44015").
  for (const m of raw.matchAll(PRICE_TAIL_RE)) {
    const dollar = m[1] ?? '';
    const prefix = m[2]!;
    const tail = m[3]!;
    const swappedTail = DIGIT_SWAP[tail];
    if (!swappedTail) continue;
    const fullNum = `${dollar}${prefix}${tail}`;
    const numOffset = m[0].lastIndexOf(fullNum);
    const start = m.index! + numOffset;
    const end = start + fullNum.length;
    if (out.some((c) => c.start === start && c.end === end)) continue;
    const swapped = `${prefix}${swappedTail}`;
    out.push({
      start,
      end,
      replacement: `${dollar}${swapped}`,
      altDigits: swapped.replaceAll(',', ''),
      isPercent: false,
      isDollar: Boolean(dollar),
      priority: 1,
    });
  }

  // Primary amount first (priority 0), then percentage/share/price (1), then stop/target (2); right-to-left within equal priority.
  return out.sort((a, b) => a.priority - b.priority || b.start - a.start);
}

function labelFromDiff(draft: Draft, alt: Draft, cand: Candidate, markets: ReadonlyMap<MarketId, Market>): string | null {
  if (draft.do !== alt.do) return null;

  if (draft.do === 'open' && alt.do === 'open') {
    if (draft.size.amount !== alt.size.amount || draft.size.in !== alt.size.in) {
      if (alt.size.in === 'quote') return `or $${fmtPlain(alt.size.amount)}?`;
      if (alt.size.in === 'risk') return cand.isPercent ? `or ${cand.altDigits}%?` : `or $${fmtPlain(alt.size.amount)}?`;
      const base = markets.get(alt.market)?.base ?? alt.market.split('-')[0];
      return `or ${fmtPlain(alt.size.amount)} ${base}?`;
    }
    if (draft.kind === 'limit' && alt.kind === 'limit' && alt.price && draft.price !== alt.price) {
      return `or ${fmtPlain(alt.price)}?`;
    }
    if (draft.stop !== alt.stop && alt.stop !== 'none') {
      return cand.isPercent ? `or ${cand.altDigits}%?` : `or ${fmtPlain(alt.stop)}?`;
    }
    if (draft.target !== alt.target && alt.target !== 'none') {
      return cand.isPercent ? `or ${cand.altDigits}%?` : `or ${fmtPlain(alt.target)}?`;
    }
    return null;
  }

  if (draft.do === 'close' && alt.do === 'close') {
    if (draft.share !== alt.share) {
      if (cand.isPercent) return `or ${cand.altDigits}%?`;
      const base = markets.get(alt.market)?.base ?? alt.market.split('-')[0];
      return `or ${fmtPlain(cand.altDigits)} ${base}?`;
    }
    if (draft.kind === 'limit' && alt.kind === 'limit' && alt.price && draft.price !== alt.price) {
      return `or ${fmtPlain(alt.price)}?`;
    }
    return null;
  }

  if (draft.do === 'close all' && alt.do === 'close all') {
    if (draft.share !== alt.share && cand.isPercent) return `or ${cand.altDigits}%?`;
    return null;
  }

  if (draft.do === 'protect all' && alt.do === 'protect all') return cand.isPercent ? `or ${cand.altDigits}%?` : null;

  if (draft.do === 'protect' && alt.do === 'protect') {
    if (draft.stop !== alt.stop && alt.stop !== 'keep' && alt.stop !== 'none' && alt.stop !== 'entry') {
      return cand.isPercent ? `or ${cand.altDigits}%?` : `or ${fmtPlain(alt.stop)}?`;
    }
    if (draft.target !== alt.target && alt.target !== 'keep' && alt.target !== 'none') {
      return cand.isPercent ? `or ${cand.altDigits}%?` : `or ${fmtPlain(alt.target)}?`;
    }
    return null;
  }

  if (draft.do === 'margin' && alt.do === 'margin' && draft.amount !== alt.amount) {
    return `or $${fmtPlain(alt.amount)}?`;
  }

  if (draft.do === 'withdraw' && alt.do === 'withdraw' && draft.amount !== alt.amount) {
    return alt.asset === 'USDC' ? `or $${fmtPlain(alt.amount)}?` : `or ${fmtPlain(alt.amount)} ${alt.asset}?`;
  }

  return null;
}

/**
 * Find one quiet teen/ten sound-alike offer for a spoken trade draft.
 * Returns null if no teen/ten number affects the compiled draft or if the alternate line is invalid.
 */
export function soundAlikeFor(
  raw: string,
  draft: Draft,
  compile: (line: string) => Said,
  markets: ReadonlyMap<MarketId, Market>,
): SoundAlike | null {
  const quoteAmount = (draft.do === 'open' && draft.size.in === 'quote') || draft.do === 'margin';
  for (const cand of findCandidates(raw)) {
    const tries = [`${raw.slice(0, cand.start)}${cand.replacement}${raw.slice(cand.end)}`];
    // Bare spoken dollar amounts like "long btc 50" infer dollars from equity, while swapping to "15"
    // can trigger "Dollars or coins?" unless we preserve the quote-dollar unit explicitly ("$15").
    if (quoteAmount && !cand.isPercent && cand.priority === 0 && !cand.replacement.startsWith('$')) {
      tries.push(`${raw.slice(0, cand.start)}$${cand.altDigits}${raw.slice(cand.end)}`);
    }
    for (const altLine of tries) {
      if (altLine === raw) continue;
      const altSaid = compile(altLine);
      if (!altSaid.draft || altSaid.problems.some((p) => p.weight === 'stops')) continue;
      const label = labelFromDiff(draft, altSaid.draft, cand, markets);
      if (label) return { label, line: altLine };
    }
  }
  return null;
}

/**
 * Find one quiet teen/ten sound-alike offer for a spoken non-trade action (e.g. "send $50 to Alex").
 */
export function soundAlikeForTyped(raw: string, primary: Row, compile: (line: string) => Row | null): SoundAlike | null {
  if (primary.off || !/^(?:money|sale|move|alert)/.test(primary.id)) return null;
  for (const cand of findCandidates(raw)) {
    const altLine = `${raw.slice(0, cand.start)}${cand.replacement}${raw.slice(cand.end)}`;
    if (altLine === raw) continue;
    const altRow = compile(altLine);
    if (!altRow || altRow.off || altRow.means === primary.means) continue;
    const moneyAmt = dollars(altRow.title).match(/\$[\d,]+(?:\.\d+)?/)?.[0];
    const label = cand.isPercent
      ? `or ${cand.altDigits}%?`
      : moneyAmt
        ? `or ${moneyAmt}?`
        : cand.isDollar
          ? `or $${fmtPlain(cand.altDigits)}?`
          : `or ${fmtPlain(cand.altDigits)}?`;
    return { label, line: altLine };
  }
  return null;
}
