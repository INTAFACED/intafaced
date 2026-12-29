/**
 * Exact bilingual (English + German) spoken-number & fraction compiler.
 * Turns spoken numbers, decimals, fractions, currencies, percents, leverage words, and R-ratios
 * into exact decimal tokens using integer/string math only (zero floating-point drift).
 */

const EN_UNIT: Readonly<Record<string, number>> = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};
const EN_TEEN: Readonly<Record<string, number>> = {
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const EN_TEN: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const DE_UNIT: Readonly<Record<string, number>> = {
  null: 0,
  eins: 1,
  ein: 1,
  eine: 1,
  einen: 1,
  einem: 1,
  einer: 1,
  zwei: 2,
  zwo: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  fuenf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
};
const DE_TEEN: Readonly<Record<string, number>> = {
  zehn: 10,
  elf: 11,
  zwölf: 12,
  zwoelf: 12,
  dreizehn: 13,
  vierzehn: 14,
  fünfzehn: 15,
  fuenfzehn: 15,
  sechzehn: 16,
  siebzehn: 17,
  achtzehn: 18,
  neunzehn: 19,
};
const DE_TEN: Readonly<Record<string, number>> = {
  zwanzig: 20,
  dreißig: 30,
  dreissig: 30,
  vierzig: 40,
  fünfzig: 50,
  fuenfzig: 50,
  sechzig: 60,
  siebzig: 70,
  achtzig: 80,
  neunzig: 90,
};

const DE_LEV_STEM: Readonly<Record<string, number>> = {
  zweier: 2,
  dreier: 3,
  vierer: 4,
  fünfer: 5,
  fuenfer: 5,
  sechser: 6,
  siebener: 7,
  achter: 8,
  neuner: 9,
  zehner: 10,
  fünfzehner: 15,
  fuenfzehner: 15,
  zwanziger: 20,
  fünfundzwanziger: 25,
  fuenfundzwanziger: 25,
  dreißiger: 30,
  dreissiger: 30,
  vierziger: 40,
  fünfziger: 50,
  fuenfziger: 50,
};

/** Parse a single glued German integer/decimal compound word ("fünfundachtzig" -> "85", "fünfzehnhundertzehn" -> "1510", "zweieinhalb" -> "2.5"). */
export function parseGermanCompound(raw: string): string | null {
  const w = raw.toLowerCase().replace(/ü/g, 'ue').replace(/ö/g, 'oe').replace(/ä/g, 'ae').replace(/ß/g, 'ss');
  if (!w || /^\d/.test(w)) return null;
  if (w === 'anderthalb' || w === 'eineinhalb') return '1.5';
  if (w === 'zweieinhalb') return '2.5';
  if (w === 'dreieinhalb') return '3.5';
  if (w === 'viereinhalb') return '4.5';
  if (w === 'fuenfeinhalb') return '5.5';
  if (w === 'anderthalbtausend' || w === 'eineinhalbtausend') return '1500';
  if (w === 'zweieinhalbtausend') return '2500';
  if (w === 'dreieinhalbtausend') return '3500';
  if (w === 'tausend') return '1000';
  if (w === 'hundert') return '100';
  if (w === 'million' || w === 'millionen') return '1000000';
  if (w in DE_UNIT || w in DE_TEEN || w in DE_TEN) return null;

  let rest = w;
  let total = 0n;
  let matched = false;

  const unitVal = (s: string): number | null => {
    const map: Record<string, number> = {
      null: 0,
      ein: 1,
      eins: 1,
      eine: 1,
      zwei: 2,
      zwo: 2,
      drei: 3,
      vier: 4,
      fuenf: 5,
      sechs: 6,
      sech: 6,
      sieben: 7,
      sieb: 7,
      acht: 8,
      neun: 9,
    };
    return s in map ? map[s]! : null;
  };

  const parseSub100 = (s: string): number | null => {
    if (!s) return 0;
    const u = unitVal(s);
    if (u !== null) return u;
    const teens: Record<string, number> = {
      zehn: 10,
      elf: 11,
      zwoelf: 12,
      dreizehn: 13,
      vierzehn: 14,
      fuenfzehn: 15,
      sechzehn: 16,
      siebzehn: 17,
      achtzehn: 18,
      neunzehn: 19,
    };
    if (s in teens) return teens[s]!;
    const tens: Record<string, number> = {
      zwanzig: 20,
      dreissig: 30,
      vierzig: 40,
      fuenfzig: 50,
      sechzig: 60,
      siebzig: 70,
      achtzig: 80,
      neunzig: 90,
    };
    if (s in tens) return tens[s]!;
    const und = s.indexOf('und');
    if (und > 0) {
      const lo = unitVal(s.slice(0, und));
      const hi = tens[s.slice(und + 3)];
      if (lo !== null && lo >= 1 && lo <= 9 && hi !== undefined) return hi + lo;
    }
    return null;
  };

  const parseSub2000 = (s: string): bigint | null => {
    if (!s) return 0n;
    let cur = s;
    let val = 0n;
    const hIdx = cur.indexOf('hundert');
    if (hIdx >= 0) {
      const pre = cur.slice(0, hIdx);
      // Supports 1..19 before "hundert" ("einhundert" = 100, "fünfzehnhundertzehn" = 1510, "neunzehnhundert" = 1900)!
      const hMult = pre === '' || pre === 'ein' || pre === 'eins' ? 1 : parseSub100(pre);
      if (hMult === null || hMult < 1 || hMult > 19) return null;
      val += BigInt(hMult) * 100n;
      cur = cur.slice(hIdx + 7);
      if (cur.startsWith('und')) cur = cur.slice(3);
      if (!cur) return val;
    }
    const sub100 = parseSub100(cur);
    if (sub100 === null) return null;
    return val + BigInt(sub100);
  };

  const tIdx = rest.indexOf('tausend');
  if (tIdx >= 0) {
    const pre = rest.slice(0, tIdx);
    const mult = pre === '' ? 1n : parseSub2000(pre);
    if (mult === null || mult === 0n) return null;
    total += mult * 1000n;
    rest = rest.slice(tIdx + 7);
    if (rest.startsWith('und')) rest = rest.slice(3);
    matched = true;
  }
  if (rest) {
    const sub = parseSub2000(rest);
    if (sub === null) return null;
    total += sub;
    matched = true;
  }
  return matched && total > 0n ? total.toString() : null;
}

const isEnWord = (w: string): boolean =>
  w in EN_UNIT || w in EN_TEEN || w in EN_TEN || w === 'hundred' || w === 'thousand' || w === 'grand' || w === 'million' || w === 'mil';
const isDeWord = (w: string): boolean => w in DE_UNIT || w in DE_TEEN || w in DE_TEN || w === 'hundert' || w === 'tausend';

const singleDigitOf = (w: string): string | null => {
  if (/^\d$/.test(w)) return w;
  if (w in EN_UNIT) return String(EN_UNIT[w]!);
  if (w in DE_UNIT) return String(DE_UNIT[w]!);
  return null;
};

const smallNum = (w: string): number | null => {
  if (w in EN_UNIT) return EN_UNIT[w]!;
  if (w in EN_TEEN) return EN_TEEN[w]!;
  if (w in EN_TEN) return EN_TEN[w]!;
  if (w in DE_UNIT) return DE_UNIT[w]!;
  if (w in DE_TEEN) return DE_TEEN[w]!;
  if (w in DE_TEN) return DE_TEN[w]!;
  return null;
};

const NUMERIC_AFTER = new Set([
  'point',
  'komma',
  'percent',
  'prozent',
  '%',
  'dollar',
  'dollars',
  'buck',
  'bucks',
  'usd',
  'usdc',
  'usdt',
  'euro',
  'euros',
  'eur',
  'gbp',
  'pound',
  'pounds',
  'chf',
  'cent',
  'cents',
  'hundred',
  'hundert',
  'thousand',
  'tausend',
  'grand',
  'million',
  'mil',
  'k',
  'm',
  'r',
  'rr',
  'x',
  'times',
  'to',
  'zu',
  'and',
  'und',
  'btc',
  'bitcoin',
  'eth',
  'ether',
  'ethereum',
  'sol',
  'solana',
  'link',
  'avax',
  'hype',
  'sui',
  'xrp',
  'doge',
  'ada',
  'aave',
  'near',
  'uni',
  'dot',
  'pepe',
  'nvda',
  'gold',
  'silver',
  'oil',
  'brent',
  'sole',
  'soul',
  'etherium',
]);

const PRONOUN_BEFORE_ONE = new Set([
  'the',
  'that',
  'this',
  'another',
  'which',
  'each',
  'every',
  'only',
  'same',
  'big',
  'small',
  'dog',
  'other',
  'last',
  'first',
  'new',
  'old',
  'good',
  'bad',
  'wrong',
  'right',
  'single',
  'scratch',
]);

/** Multiply a decimal string by an integer factor cleanly using BigInt (zero float). */
function scaleDecimal(decStr: string, factor: bigint): string {
  const [whole = '0', frac = ''] = decStr.split('.');
  const digits = BigInt((whole || '0') + frac);
  const scaled = digits * factor;
  if (!frac) return scaled.toString();
  const s = scaled.toString().padStart(frac.length + 1, '0');
  const head = s.slice(0, s.length - frac.length);
  const tail = s.slice(s.length - frac.length).replace(/0+$/, '');
  return tail ? `${head}.${tail}` : head;
}

/** Divide a positive decimal string by 100 cleanly (for "34.5 cents" -> "0.345"). */
function div100Decimal(decStr: string): string {
  const [whole = '0', frac = ''] = decStr.split('.');
  const digits = (whole || '0') + frac;
  const shift = frac.length + 2;
  const padded = digits.padStart(shift + 1, '0');
  const head = padded.slice(0, padded.length - shift).replace(/^0+(?=\d)/, '') || '0';
  const tail = padded.slice(padded.length - shift).replace(/0+$/, '');
  return tail ? `${head}.${tail}` : head;
}

/** Add two non-negative decimal strings exactly. */
function addDecStr(a: string, b: string): string {
  const [aw = '0', af = ''] = a.split('.');
  const [bw = '0', bf = ''] = b.split('.');
  const p = Math.max(af.length, bf.length);
  const ai = BigInt((aw || '0') + af.padEnd(p, '0'));
  const bi = BigInt((bw || '0') + bf.padEnd(p, '0'));
  const sum = ai + bi;
  if (p === 0) return sum.toString();
  const s = sum.toString().padStart(p + 1, '0');
  const head = s.slice(0, s.length - p);
  const tail = s.slice(s.length - p).replace(/0+$/, '');
  return tail ? `${head}.${tail}` : head;
}

/**
 * Compile all English and German spoken numbers, fractions, decimals, currencies,
 * percents, R-ratios, and leverage phrases into clean canonical numeric tokens.
 */
export function compileSpokenNumbers(input: string, nearMark?: (val: string) => boolean): string {
  // 0. Normalize numeric commas, hyphenated English compounds, & spacing FIRST (NEVER treat "0,345" as a thousands comma!)
  let s = input
    // Hyphenated English numbers: "forty-three" -> "forty three", "seventy-five" -> "seventy five"
    .replace(/\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)-(one|two|three|four|five|six|seven|eight|nine)\b/gi, '$1 $2')
    // Thousands commas: 46,750 / 12,500.50 -> 46750 / 12500.50 (MUST start with 1-9!)
    .replace(
      /(?<!\d)([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?(?!\d)/g,
      (_, whole: string, frac?: string) => whole.replace(/,/g, '') + (frac ? `.${frac}` : ''),
    )
    // European decimal commas: 0,345 / 0,77 / 55,50 / 5,40 -> 0.345 / 0.77 / 55.50 / 5.40
    .replace(/(?<!\d)(0),(\d+)(?!\d)/g, '$1.$2')
    .replace(/(?<!\d)(\d+),(\d{1,2})(?!\d)/g, '$1.$2')
    .replace(/(\d)\s+%/g, '$1%')
    .replace(/\bper\s+cent\b/gi, 'percent')
    .replace(/\bu\.?\s*s\.?\s*dollars?\b/gi, 'dollars')
    .replace(/\b(\d+)\s*er[\s-]?hebel\b/gi, '$1x')
    .replace(/\b(\d+)[\s-]?fach(?:er)?\s*(?:hebel)?\b/gi, '$1x')
    .replace(
      /(?<![a-zäöüß])(zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|fünfzehn|fuenfzehn|zwanzig|fünfundzwanzig|fuenfundzwanziger|dreißig|dreissig|vierzig|fünfzig|fuenfzig)fach(?:er|es|em|en)?(?![a-zäöüß])/gi,
      (_, w: string) => {
        const n = smallNum(w.toLowerCase()) ?? Number(parseGermanCompound(w) ?? NaN);
        return Number.isFinite(n) ? `${n}x` : `${w}fach`;
      },
    )
    .replace(/\bhebel\s+(?:auf\s+|von\s+)?(\d+)\b/gi, '$1x')
    .replace(/(?<![a-zäöüß])([a-zäöüß]+)hebel(?![a-zäöüß])/gi, (all, stem: string) => {
      const k = stem.toLowerCase();
      return k in DE_LEV_STEM ? `${DE_LEV_STEM[k]}x` : all;
    })
    .replace(/(?<![a-zäöüß])([a-zäöüß]+)\s+hebel(?![a-zäöüß])/gi, (all, stem: string) => {
      const k = stem.toLowerCase();
      return k in DE_LEV_STEM ? `${DE_LEV_STEM[k]}x` : all;
    });

  // 1. Pre-expand glued German compound words ("fünfundachtzig" -> "85", "fünfzehnhundertzehn" -> "1510", "zweieinhalb" -> "2.5").
  s = s.replace(/(?<![a-zäöüß])([a-zäöüß]{5,})(?![a-zäöüß])/gi, (word) => parseGermanCompound(word) ?? word);

  // 2. Spoken fractional shortcuts — ORDER MATTERS: check "... of a percent" and "... of a <coin>" BEFORE bare share fractions!
  s = s
    .replace(/\bhalf\s+a\s+grand\b/gi, '$500')
    .replace(/\ba\s+quarter\s+(?:of\s+)?a\s+grand\b/gi, '$250')
    .replace(/\bthree\s+quarters?\s+of\s+a\s+grand\b/gi, '$750')
    // Fractional percents: "three and three quarter percent", "one eighth of one percent", "three quarters of a percent", "half a percent", "quarter of a percent"
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+and\s+three\s+quarters?\s+(?:of\s+a\s+)?percent\b/gi,
      (_, w: string) => {
        const n = /^\d+$/.test(w) ? w : String(smallNum(w.toLowerCase()) ?? w);
        return /^\d+$/.test(n) ? `${n}.75%` : `${w} and three quarter percent`;
      },
    )
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+and\s+(?:a\s+)?quarter\s+(?:of\s+a\s+)?percent\b/gi,
      (_, w: string) => {
        const n = /^\d+$/.test(w) ? w : String(smallNum(w.toLowerCase()) ?? w);
        return /^\d+$/.test(n) ? `${n}.25%` : `${w} and a quarter percent`;
      },
    )
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+and\s+(?:a\s+)?half\s+percent\b/gi, (_, w: string) => {
      const n = /^\d+$/.test(w) ? w : String(smallNum(w.toLowerCase()) ?? w);
      return /^\d+$/.test(n) ? `${n}.5%` : `${w} and a half percent`;
    })
    .replace(/(?<!\band\s)\b(?:one|an?)\s+eighth\s+of\s+(?:one|a)\s+percent\b/gi, '0.125%')
    .replace(/(?<!\band\s)\bthree\s+quarters?\s+(?:of\s+(?:a|one)\s+)?percent\b/gi, '0.75%')
    .replace(/(?<!\band\s)(?<!\band\sa\s)\bhalf\s+(?:a|of\s+(?:a|one))\s+percent\b/gi, '0.5%')
    .replace(/(?<!\band\s)(?<!\band\sa\s)(?<!\bthree\s)\b(?:a\s+)?quarter\s+(?:of\s+(?:a|one)\s+)?percent\b/gi, '0.25%')
    .replace(/(?<!\bund\s)(?<!\bund\sein\s)\b(?:ein\s+)?halbes\s+prozent\b/gi, '0.5%')
    .replace(/(?<!\bund\s)(?<!\bund\sein\s)\b(?:ein\s+)?viertel\s+prozent\b/gi, '0.25%')
    .replace(/(?<!\bund\s)\bdrei\s+viertel\s+prozent\b/gi, '0.75%')
    // Fractional coin quantities: ALWAYS convert "<fraction> of a(n) <coin>" -> "<dec> <coin>" BEFORE any standalone close-share "%" rule!
    // IRON SAFETY LAW: when "<coin>" is followed by "position/Position/trade/long/short/perp" (e.g. "schließ die halbe Solana Position",
    // "close half a sol position"), NEVER rewrite into a base coin amount (0.5 SOL instead of 50% of 40 SOL)!
    .replace(
      /(?<!\band\s)\b(half|(?:a\s+|one\s+)?quarter|three\s+quarters?|(?:an?\s+|one\s+)?eighth|three\s+eighths?|five\s+eighths?|seven\s+eighths?|(?:a\s+|one\s+)?fifth|two\s+fifths?|three\s+fifths?|four\s+fifths?|(?:a\s+|one\s+)?tenth)\s+of\s+an?\s+([a-z][a-z0-9]*)\b/gi,
      (all, fracRaw: string, next: string, offset: number, str: string) => {
        if (
          /^(percent|prozent|grand|thousand|million|hour|minute|second|day|week|point|position|positions|trade|trades|my|the|original|size|book|bag|lot)$/i.test(
            next,
          )
        )
          return all;
        const f = fracRaw
          .toLowerCase()
          .replace(/^(?:a|an|one)\s+/, '')
          .replace(/s$/, '');
        const map: Record<string, [string, string]> = {
          half: ['0.5', '50%'],
          quarter: ['0.25', '25%'],
          'three quarter': ['0.75', '75%'],
          eighth: ['0.125', '12.5%'],
          'three eighth': ['0.375', '37.5%'],
          'five eighth': ['0.625', '62.5%'],
          'seven eighth': ['0.875', '87.5%'],
          fifth: ['0.2', '20%'],
          'two fifth': ['0.4', '40%'],
          'three fifth': ['0.6', '60%'],
          'four fifth': ['0.8', '80%'],
          tenth: ['0.1', '10%'],
        };
        const pair = map[f];
        if (!pair) return all;
        const after = str.slice(offset + all.length);
        if (/^\s+(?:position(?:s|en)?|trade(?:s)?|long(?:s)?|short(?:s)?|perp(?:s)?|order(?:s)?|bag|lot)\b/i.test(after)) {
          return /\b(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|cover|trim|reduce|shave|schließ|schliess|verkauf|glatt)/i.test(
            str,
          )
            ? `${pair[1]} ${next}`
            : all;
        }
        return `${pair[0]} ${next}`;
      },
    )
    .replace(/(?<!\band\s)\bhalf\s+an?\s+([a-z][a-z0-9]*)\b/gi, (all, next: string, offset: number, str: string) => {
      if (/^(percent|prozent|grand|thousand|million|hour|minute|second|day|week|point|position|positions|trade|trades)$/i.test(next))
        return all;
      const after = str.slice(offset + all.length);
      if (/^\s+(?:position(?:s|en)?|trade(?:s)?|long(?:s)?|short(?:s)?|perp(?:s)?|order(?:s)?|bag|lot)\b/i.test(after)) {
        return /\b(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|cover|trim|reduce|shave|schließ|schliess|verkauf|glatt)/i.test(
          str,
        )
          ? `50% ${next}`
          : all;
      }
      return `0.5 ${next}`;
    })
    .replace(/(?<!\band\s)\b(?:a\s+)?quarter\s+(?:of\s+)?an?\s+([a-z][a-z0-9]*)\b/gi, (all, next: string, offset: number, str: string) => {
      if (/^(percent|prozent|grand|thousand|million|hour|minute|second|day|week|point|position|positions|trade|trades)$/i.test(next))
        return all;
      const after = str.slice(offset + all.length);
      if (/^\s+(?:position(?:s|en)?|trade(?:s)?|long(?:s)?|short(?:s)?|perp(?:s)?|order(?:s)?|bag|lot)\b/i.test(after)) {
        return /\b(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|cover|trim|reduce|shave|schließ|schliess|verkauf|glatt)/i.test(
          str,
        )
          ? `25% ${next}`
          : all;
      }
      return `0.25 ${next}`;
    })
    .replace(
      /(?<!\bund\s)\b(?:ein(?:e|en|er)?\s+)?halb(?:e|en|er|es)\s+([a-zäöüß][a-zäöüß0-9]*)\b/gi,
      (all, next: string, offset: number, str: string) => {
        if (
          /^(prozent|stunde|minute|tag|position|positions|positionen|trade|trades|size|menge|coinmenge|stueckzahl|stückzahl|groesse|größe|anzahl)$/i.test(
            next,
          )
        )
          return all;
        const after = str.slice(offset + all.length);
        if (/^\s+(?:position(?:s|en)?|trade(?:s)?|long(?:s)?|short(?:s)?|perp(?:s)?|order(?:s)?|bag|lot)\b/i.test(after)) {
          return /\b(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|cover|trim|reduce|shave|schließ|schliess|mach|verkauf|glatt|raus)/i.test(
            str,
          )
            ? `50% ${next}`
            : all;
        }
        return `0.5 ${next}`;
      },
    )
    // Standalone rational share fractions (for closes: "three quarters", "three fifths", "drei Fünftel", "two fifths", etc.)
    .replace(/(?<!\band\s)\bthree\s+quarters?\b(?!\s+of\s+an?\s+(?:grand|thousand|million|percent|prozent))/gi, '75%')
    .replace(/(?<!\bund\s)\bdrei\s+viertel\b(?!\s+prozent)/gi, '75%')
    .replace(/(?<!\band\s)\b(?:one|a)\s+fifth\b/gi, '20%')
    .replace(/(?<!\band\s)\btwo\s+fifths?\b/gi, '40%')
    .replace(/(?<!\band\s)\bthree\s+fifths?\b/gi, '60%')
    .replace(/(?<!\band\s)\bfour\s+fifths?\b/gi, '80%')
    .replace(/(?<!\bund\s)\bein\s+(?:fünftel|fuenftel)\b/gi, '20%')
    .replace(/(?<!\bund\s)\bzwei\s+(?:fünftel|fuenftel)\b/gi, '40%')
    .replace(/(?<!\bund\s)\bdrei\s+(?:fünftel|fuenftel)\b/gi, '60%')
    .replace(/(?<!\bund\s)\bvier\s+(?:fünftel|fuenftel)\b/gi, '80%')
    .replace(/(?<!\band\s)\b(?:one|a)\s+tenth\b/gi, '10%')
    .replace(/(?<!\bund\s)\bein\s+zehntel\b/gi, '10%')
    .replace(/(?<!\band\s)\b(?:one|an)\s+eighth\b(?!\s+of\s+(?:one|a)\s+percent)/gi, '12.5%')
    .replace(/(?<!\bund\s)\bein\s+achtel\b/gi, '12.5%')
    .replace(/(?<!\band\s)\bthree\s+eighths?\b/gi, '37.5%')
    .replace(/\b(?:a|one)\s+grand\b/gi, '$1000')
    .replace(/\b(\d+(?:\.\d+)?)\s+grand\b/gi, (_, n: string) => `$${scaleDecimal(n, 1000n)}`)
    .replace(/\b(two|three|four|five|six|seven|eight|nine|ten)\s+grand\b/gi, (_, w: string) => {
      const n = smallNum(w.toLowerCase());
      return n !== null ? `$${n * 1000}` : `${w} grand`;
    });

  // 3. Tokenize preserving punctuation boundaries while keeping decimal dots & numeric commas intact!
  const parts = s.split(/(\s+|[,;!?()—–](?!\d)|\.(?!\d))/);
  const tokens = parts.filter((p) => p !== '');
  const out: string[] = [];

  const nextWordAt = (idx: number): { word: string; nextIdx: number } | null => {
    let j = idx;
    while (j < tokens.length && /^\s+$/.test(tokens[j]!)) j++;
    if (j >= tokens.length) return null;
    const t = tokens[j]!;
    if (/^[,;!?()—–.]$/.test(t)) return null;
    return { word: t, nextIdx: j };
  };

  const prevWord = (): string => {
    for (let k = out.length - 1; k >= 0; k--) {
      const t = out[k]!.trim();
      if (t) return t.toLowerCase();
    }
    return '';
  };

  let i = 0;
  while (i < tokens.length) {
    const raw = tokens[i]!;
    if (/^\s+$/.test(raw) || /^[,;!?()—–.]$/.test(raw)) {
      out.push(raw);
      i++;
      continue;
    }
    const low = raw.toLowerCase();

    // Handle leading decimal "point five one eight" / "point oh oh three seven three one" / "komma fünf"
    if (low === 'point' || low === 'komma') {
      const fracDigits: string[] = [];
      let j = i + 1;
      while (true) {
        const nw = nextWordAt(j);
        if (!nw) break;
        const lw = nw.word.toLowerCase();
        const d = singleDigitOf(lw);
        if (d !== null) {
          fracDigits.push(d);
          j = nw.nextIdx + 1;
          continue;
        }
        const n = smallNum(lw);
        if (fracDigits.length === 0 && n !== null && n >= 10 && n <= 99) {
          const afterN = nextWordAt(nw.nextIdx + 1);
          const u = afterN && (lw in EN_TEN || lw in DE_TEN) ? singleDigitOf(afterN.word.toLowerCase()) : null;
          if (u !== null && u !== '0') {
            fracDigits.push(String(n + Number(u)));
            j = afterN!.nextIdx + 1;
          } else {
            fracDigits.push(String(n));
            j = nw.nextIdx + 1;
          }
        }
        break;
      }
      if (fracDigits.length > 0) {
        out.push(`0.${fracDigits.join('')}`);
        i = j;
        continue;
      }
      out.push(raw);
      i++;
      continue;
    }

    const startsNumeric =
      isEnWord(low) ||
      isDeWord(low) ||
      /^\d+(?:\.\d+)?$/.test(low) ||
      ((low === 'a' || low === 'an') &&
        (() => {
          const nw = nextWordAt(i + 1);
          return !!nw && /^(hundred|thousand|million|grand)$/i.test(nw.word);
        })());

    if (!startsNumeric) {
      out.push(raw);
      i++;
      continue;
    }

    if (low === 'oh') {
      out.push(raw);
      i++;
      continue;
    }
    if (low === 'one' || low === 'ein' || low === 'eine' || low === 'einen' || low === 'einem' || low === 'einer') {
      const nw = nextWordAt(i + 1);
      const pw = prevWord();
      const nwLow = nw?.word.toLowerCase() ?? '';
      const nw2Low = nw ? (nextWordAt(nw.nextIdx + 1)?.word.toLowerCase() ?? '') : '';
      const isDeArticleBeforeSide =
        (low === 'ein' || low === 'eine' || low === 'einen') &&
        (nw2Low === 'long' || nw2Low === 'short' || pw === 'auf' || pw === 'für' || pw === 'fuer');
      const isPronoun = low === 'one' && PRONOUN_BEFORE_ONE.has(pw);
      const followedByNumeric =
        !!nw &&
        (NUMERIC_AFTER.has(nwLow) || isEnWord(nwLow) || isDeWord(nwLow) || nwLow === 'half' || nwLow === 'quarter' || nwLow === 'third');
      if (isDeArticleBeforeSide || isPronoun || !followedByNumeric) {
        out.push(raw);
        i++;
        continue;
      }
      if ((nwLow === 'and' || nwLow === 'und') && nw) {
        const afterAnd = nextWordAt(nw.nextIdx + 1);
        const afterAnd2 = afterAnd ? nextWordAt(afterAnd.nextIdx + 1) : null;
        const a1 = afterAnd?.word.toLowerCase() ?? '';
        const a2 = afterAnd2?.word.toLowerCase() ?? '';
        const isFrac =
          a1 === 'half' ||
          a1 === 'quarter' ||
          (a1 === 'a' && (a2 === 'half' || a2 === 'quarter' || a2 === 'third')) ||
          (a1 === 'three' && (a2 === 'quarters' || a2 === 'quarter'));
        if (!isFrac) {
          out.push(raw);
          i++;
          continue;
        }
      }
    }

    const parsed = parseNumberSpan(tokens, i, nextWordAt, nearMark);
    if (parsed) {
      out.push(parsed.value);
      i = parsed.endIdx;
      continue;
    }

    out.push(raw);
    i++;
  }

  let res = out.join('');

  // 4. Clean up post-number phrases (unit bindings FIRST so "500 dollars 20 times leverage" / "500 dollars 10 percent stop"
  // never glue a leverage, percent, R-ratio, or stop/coin number onto dollars as cents):
  res = res
    // Spoken negative numbers ("minus 500", "negative 200") -> "-500" (never touch "im minus" or "2% minus raus"!)
    .replace(/(?<!\bim\s)\b(?:minus|negative|negativ)\s+\$?(\d+(?:\.\d+)?)\b(?!\s*%)/gi, '-$1')
    .replace(/\b(\d+(?:\.\d+)?)\s+(?:even|flat|glatt)\b/gi, '$1')
    .replace(/\b(\d+(?:\.\d+)?)\s+times\s+(?:the\s+|my\s+)?risk\b/gi, '$1r')
    .replace(/\b(\d+(?:\.\d+)?)\s+(?:to|zu)\s+(?:1|one|eins)\b/gi, '$1r')
    .replace(/\b(?:1|one|eins)\s+(?:to|zu)\s+(\d+(?:\.\d+)?)\b/gi, '$1r')
    .replace(/\b(\d+(?:\.\d+)?)\s+rr?\b(?![\w:])/gi, '$1r')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:percent|prozent)\b/gi, '$1%')
    .replace(
      /\b(\d+)\s*(?:x|times)\b(?=\s*(?:leverage|lev|hebel|long|short|buy|sell|on|auf|in|at|stop|sl|tp|target|no|without|ohne|isolated|cross|with|mit|and|und|please|bitte|,|\.|$))/gi,
      '$1x',
    )
    .replace(/\b(\d+(?:\.\d+)?)\s*k\b(?=\s|$|[,;.])/gi, (_, n: string) => scaleDecimal(n, 1000n))
    // "$82 dollars and 75 cents", "785 Dollar und 40 Cent", "71 dollars and a quarter" -> "$82.75", "$785.40", "$71.25"
    .replace(/(?<![\d.$])(-?\d+)\s+(?:dollars?|bucks?)\s+(?:(?:and|und)\s+)?(\d{1,2})\s+cents?\b/gi, (_, d: string, c: string) =>
      d.startsWith('-') ? `-$${d.slice(1)}.${c.padStart(2, '0')}` : `$${d}.${c.padStart(2, '0')}`,
    )
    .replace(
      /(?<![\d.$])(\d+)\s+(?:dollars?|bucks?)\s+and\s+(?:(?:a\s+)?(half|quarter)|three\s+quarters?)\b/gi,
      (_, d: string, f?: string) => `$${d}.${f?.toLowerCase() === 'half' ? '5' : f?.toLowerCase() === 'quarter' ? '25' : '75'}`,
    )
    // Implicit cents ("eighty seven dollars fifty in margin", "sechs dollar zwanzig"): only join before end/punctuation or a phrase boundary, never before units, coins, or stop/target/limit words.
    .replace(
      /(?<![\d.$])(\d+)\s+dollars?\s+(\d{2})(?=$|[,;!?]|\.(?!\d)|\s+(?:in\s+margin|margin|worth|of|please|bitte|and|und|with|mit|no|without|ohne)\b|\s+to\s+(?!\d))/gi,
      (_, d: string, c: string) => `$${d}.${c}`,
    )
    // Standalone cents: "34.5 cents" -> "0.345", "40.5 cents" -> "0.405"
    .replace(/(?<![\d.$])(\d+(?:\.\d+)?)\s+cents?\b/gi, (_, c: string) => div100Decimal(c))
    .replace(/(?<![\d.$])(-?\d+(?:\.\d+)?)\s*(?:bucks?|dollars?|usdc?|usdt|u\.?\s*s\.?)\b/gi, (_, n: string) =>
      n.startsWith('-') ? `-$${n.slice(1)}` : `$${n}`,
    );

  return res;
}

function parseNumberSpan(
  tokens: readonly string[],
  startIdx: number,
  nextWordAt: (idx: number) => { word: string; nextIdx: number } | null,
  nearMark?: (val: string) => boolean,
): { value: string; endIdx: number } | null {
  const firstRaw = tokens[startIdx]!;
  const firstLow = firstRaw.toLowerCase();

  // Case A: 4+ consecutive single digits spoken digit-by-digit ("three five six zero" -> "3560")
  if (firstLow in EN_UNIT || firstLow in DE_UNIT) {
    const digs = [singleDigitOf(firstLow)!];
    let j = startIdx + 1;
    let lastEnd = startIdx + 1;
    while (true) {
      const nw = nextWordAt(j);
      if (!nw) break;
      const d = singleDigitOf(nw.word.toLowerCase());
      if (d === null) break;
      digs.push(d);
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
    }
    if (digs.length >= 4) return { value: digs.join(''), endIdx: lastEnd };
  }

  // Case B: Already a numeric literal followed by spoken scale ("44 thousand two hundred", "2.5 k", "2 and a half")
  if (/^\d+(?:\.\d+)?$/.test(firstLow)) {
    const ext = consumeTrailingExtensions(firstLow, tokens, startIdx + 1, nextWordAt, nearMark);
    return ext ? ext : null;
  }

  // Case C: Spoken integer/compound number phrase!
  let total = 0n;
  let current = 0n;
  let hasAny = false;
  let j = startIdx;
  let lastEnd = startIdx;
  let lastKind: 'none' | 'unit' | 'teen' | 'ten' | 'hundred' | 'thousand' | 'million' = 'none';

  while (true) {
    const nw = j === startIdx ? { word: firstRaw, nextIdx: startIdx } : nextWordAt(j);
    if (!nw) break;
    const w = nw.word.toLowerCase();

    if ((w === 'and' || w === 'und') && hasAny) {
      const after = nextWordAt(nw.nextIdx + 1);
      if (!after) break;
      const aw = after.word.toLowerCase();
      if (aw === 'a' || aw === 'half' || aw === 'quarter' || aw === 'three') {
        const a2 = nextWordAt(after.nextIdx + 1)?.word.toLowerCase();
        if (
          aw === 'half' ||
          aw === 'quarter' ||
          (aw === 'a' && (a2 === 'half' || a2 === 'quarter')) ||
          (aw === 'three' && (a2 === 'quarters' || a2 === 'quarter'))
        ) {
          break;
        }
      }
      if (isEnWord(aw) || isDeWord(aw)) {
        j = nw.nextIdx + 1;
        continue;
      }
      break;
    }

    if ((w === 'a' || w === 'an') && !hasAny) {
      const after = nextWordAt(nw.nextIdx + 1)?.word.toLowerCase();
      if (after === 'hundred' || after === 'thousand' || after === 'million' || after === 'grand') {
        current = 1n;
        hasAny = true;
        lastKind = 'unit';
        lastEnd = nw.nextIdx + 1;
        j = lastEnd;
        continue;
      }
      break;
    }

    if (w === 'hundred' || w === 'hundert') {
      if (!hasAny || current === 0n) {
        current = 100n;
        hasAny = true;
      } else {
        current *= 100n;
      }
      lastKind = 'hundred';
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
      continue;
    }

    if (w === 'thousand' || w === 'tausend' || w === 'grand') {
      const mult = current === 0n ? 1n : current;
      total += mult * 1000n;
      current = 0n;
      hasAny = true;
      lastKind = 'thousand';
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
      if (w === 'grand') {
        const ext = consumeTrailingExtensions((total + current).toString(), tokens, lastEnd, nextWordAt, nearMark);
        return { value: `$${(ext?.value ?? (total + current).toString()).replace(/^\$/, '')}`, endIdx: ext?.endIdx ?? lastEnd };
      }
      continue;
    }

    if (w === 'million' || w === 'mil') {
      const mult = current === 0n ? 1n : current;
      total += mult * 1_000_000n;
      current = 0n;
      hasAny = true;
      lastKind = 'million';
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
      continue;
    }

    // Spoken zero-middle 4-digit price: "fourteen oh two point five" -> 1402.5!
    if (
      (w === 'oh' || w === 'zero') &&
      (lastKind === 'teen' || lastKind === 'ten' || lastKind === 'unit') &&
      current >= 10n &&
      current <= 99n &&
      total === 0n
    ) {
      const afterOh = nextWordAt(nw.nextIdx + 1);
      const u2 = afterOh ? (afterOh.word.toLowerCase() in EN_UNIT ? EN_UNIT[afterOh.word.toLowerCase()]! : null) : null;
      if (u2 !== null && u2 >= 1 && u2 <= 9) {
        total += current * 100n;
        current = BigInt(u2);
        lastKind = 'unit';
        lastEnd = afterOh!.nextIdx + 1;
        j = lastEnd;
        continue;
      }
    }

    const u = w in EN_UNIT ? EN_UNIT[w]! : w in DE_UNIT ? DE_UNIT[w]! : null;
    const teen = w in EN_TEEN ? EN_TEEN[w]! : w in DE_TEEN ? DE_TEEN[w]! : null;
    const ten = w in EN_TEN ? EN_TEN[w]! : w in DE_TEN ? DE_TEN[w]! : null;

    if (u !== null) {
      // 5-digit spoken prices ("forty six two fifty" = 46250, "forty two one hundred" = 42100) ONLY when current is ALREADY complete (NOT after ten like "twenty five hundred"!)
      if ((lastKind === 'unit' || lastKind === 'teen') && current >= 10n && current <= 99n && u >= 1 && u <= 9) {
        const afterU = nextWordAt(nw.nextIdx + 1);
        const aw = afterU?.word.toLowerCase();
        if (aw === 'hundred' || aw === 'hundert') {
          total += current * 1000n;
          current = BigInt(u) * 100n;
          lastKind = 'hundred';
          lastEnd = afterU!.nextIdx + 1;
          j = lastEnd;
          continue;
        }
        if (aw && (aw in EN_TEN || aw in EN_TEEN || aw in DE_TEN || aw in DE_TEEN)) {
          const t2 = smallNum(aw)!;
          const afterT2 = nextWordAt(afterU!.nextIdx + 1);
          const u2 = afterT2 ? (afterT2.word.toLowerCase() in EN_UNIT ? EN_UNIT[afterT2.word.toLowerCase()]! : null) : null;
          if (aw in EN_TEN && u2 !== null && u2 >= 1) {
            total += current * 1000n;
            current = BigInt(u) * 100n + BigInt(t2 + u2);
            lastKind = 'unit';
            lastEnd = afterT2!.nextIdx + 1;
            j = lastEnd;
            continue;
          }
          total += current * 1000n;
          current = BigInt(u) * 100n + BigInt(t2);
          lastKind = 'ten';
          lastEnd = afterU!.nextIdx + 1;
          j = lastEnd;
          continue;
        }
        if (nearMark) {
          // Spoken 5-digit price shorthand ("forty seven five" = 47500 on BTC at 45k) ONLY when near current mark!
          const shorthand = `${current}${u}00`;
          if (nearMark(shorthand)) {
            const ext = consumeTrailingExtensions(shorthand, tokens, nw.nextIdx + 1, nextWordAt, nearMark);
            return ext ?? { value: shorthand, endIdx: nw.nextIdx + 1 };
          }
        }
        break;
      }
      if (lastKind === 'unit' || lastKind === 'teen') break;
      current += BigInt(u);
      hasAny = true;
      lastKind = 'unit';
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
      continue;
    }

    if (teen !== null) {
      // Spoken 2-part price ("fourteen ten" = 1410, "fifty five ten" = 55.10 if near mark)
      if ((lastKind === 'teen' || lastKind === 'ten' || lastKind === 'unit') && current >= 10n && current <= 99n && total === 0n) {
        const bigStr = `${current}${String(teen).padStart(2, '0')}`;
        const decStr = `${current}.${String(teen).padStart(2, '0')}`;
        if (lastKind !== 'teen' && nearMark && nearMark(decStr) && !nearMark(bigStr)) {
          const base = decStr.replace(/0+$/, '').replace(/\.$/, '');
          const ext = consumeTrailingExtensions(base, tokens, nw.nextIdx + 1, nextWordAt, nearMark);
          return ext ?? { value: base, endIdx: nw.nextIdx + 1 };
        }
        total += current * 100n;
        current = BigInt(teen);
        lastKind = 'teen';
        lastEnd = nw.nextIdx + 1;
        j = lastEnd;
        continue;
      }
      if (lastKind === 'ten' && current % 100n !== 0n) break;
      current += BigInt(teen);
      hasAny = true;
      lastKind = 'teen';
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
      continue;
    }

    if (ten !== null) {
      // Spoken 2-part price/number after unit 1..9 ("five thirty" = 530 or 5.30 on AVAX, "two fifty bucks" = $250 NEVER $2.50!)
      if (lastKind === 'unit' && current >= 1n && current <= 9n) {
        const afterTen = nextWordAt(nw.nextIdx + 1);
        const u2 = afterTen ? (afterTen.word.toLowerCase() in EN_UNIT ? EN_UNIT[afterTen.word.toLowerCase()]! : null) : null;
        const part2 = u2 !== null && u2 >= 1 ? ten + u2 : ten;
        const end2 = u2 !== null && u2 >= 1 ? afterTen!.nextIdx + 1 : nw.nextIdx + 1;
        const nextAfterPair = nextWordAt(end2)?.word.toLowerCase() ?? '';
        const isDollarSize = /^(?:bucks?|dollars?|usd|usdc|usdt)$/.test(nextAfterPair);
        if (total === 0n && nearMark && !isDollarSize) {
          const decStr = `${current}.${String(part2).padStart(2, '0')}`;
          const bigStr = `${current}${String(part2).padStart(2, '0')}`;
          if (nearMark(decStr) && !nearMark(bigStr)) {
            const base = decStr.replace(/0+$/, '').replace(/\.$/, '');
            const ext = consumeTrailingExtensions(base, tokens, end2, nextWordAt, nearMark);
            return ext ?? { value: base, endIdx: end2 };
          }
        }
        total += current * 100n;
        current = BigInt(part2);
        lastKind = u2 !== null && u2 >= 1 ? 'unit' : 'ten';
        lastEnd = end2;
        j = lastEnd;
        continue;
      }
      if ((lastKind === 'teen' || lastKind === 'ten' || lastKind === 'unit') && current >= 10n && current <= 99n && total === 0n) {
        const afterTen = nextWordAt(nw.nextIdx + 1);
        const u2 = afterTen ? (afterTen.word.toLowerCase() in EN_UNIT ? EN_UNIT[afterTen.word.toLowerCase()]! : null) : null;
        const part2 = u2 !== null && u2 >= 1 ? ten + u2 : ten;
        const end2 = u2 !== null && u2 >= 1 ? afterTen!.nextIdx + 1 : nw.nextIdx + 1;

        if (lastKind === 'teen') {
          total += current * 100n;
          current = BigInt(part2);
          lastKind = u2 !== null && u2 >= 1 ? 'unit' : 'ten';
          lastEnd = end2;
          j = lastEnd;
          continue;
        }
        if (current >= 20n && current <= 99n && nearMark) {
          const decStr = `${current}.${String(part2).padStart(2, '0')}`;
          const bigStr = `${current}${String(part2).padStart(2, '0')}`;
          const decOk = nearMark(decStr);
          const bigOk = nearMark(bigStr);
          if (decOk && !bigOk) {
            const base = decStr.replace(/0+$/, '').replace(/\.$/, '');
            const ext = consumeTrailingExtensions(base, tokens, end2, nextWordAt, nearMark);
            return ext ?? { value: base, endIdx: end2 };
          }
          if (bigOk && !decOk) {
            const ext = consumeTrailingExtensions(bigStr, tokens, end2, nextWordAt, nearMark);
            return ext ?? { value: bigStr, endIdx: end2 };
          }
        }
        break;
      }
      current += BigInt(ten);
      hasAny = true;
      lastKind = 'ten';
      lastEnd = nw.nextIdx + 1;
      j = lastEnd;
      continue;
    }

    break;
  }

  if (!hasAny) return null;
  const baseVal = (total + current).toString();
  const ext = consumeTrailingExtensions(baseVal, tokens, lastEnd, nextWordAt, nearMark);
  return ext ?? { value: baseVal, endIdx: lastEnd };
}

/** Consume ".digits", "point/komma ...", "and a half / and a quarter / and three quarters", and trailing "k / thousand / grand / million". */
function consumeTrailingExtensions(
  baseVal: string,
  tokens: readonly string[],
  idx: number,
  nextWordAt: (idx: number) => { word: string; nextIdx: number } | null,
  nearMark?: (val: string) => boolean,
): { value: string; endIdx: number } | null {
  let val = baseVal;
  let j = idx;
  let changed = false;

  // 1. Decimal part: "point five", "komma zwei fünf", "point zero one two five", "point thirteen"
  const n1 = nextWordAt(j);
  if (n1 && (n1.word.toLowerCase() === 'point' || n1.word.toLowerCase() === 'komma')) {
    const frac: string[] = [];
    let k = n1.nextIdx + 1;
    let lastFrac = k;
    while (true) {
      const nw = nextWordAt(k);
      if (!nw) break;
      const lw = nw.word.toLowerCase();
      const d = singleDigitOf(lw);
      if (d !== null) {
        frac.push(d);
        lastFrac = nw.nextIdx + 1;
        k = lastFrac;
        continue;
      }
      if (frac.length === 0 && /^\d+$/.test(lw)) {
        frac.push(lw);
        lastFrac = nw.nextIdx + 1;
        k = lastFrac;
        break;
      }
      const sn = smallNum(lw);
      if (frac.length === 0 && sn !== null && sn >= 10 && sn <= 99) {
        const afterSn = nextWordAt(nw.nextIdx + 1);
        const u = afterSn && (lw in EN_TEN || lw in DE_TEN) ? singleDigitOf(afterSn.word.toLowerCase()) : null;
        if (u !== null && u !== '0') {
          frac.push(String(sn + Number(u)));
          lastFrac = afterSn!.nextIdx + 1;
          k = lastFrac;
        } else {
          frac.push(String(sn));
          lastFrac = nw.nextIdx + 1;
          k = lastFrac;
        }
        break;
      }
      break;
    }
    if (frac.length > 0 && !val.includes('.')) {
      val = `${val}.${frac.join('')}`;
      j = lastFrac;
      changed = true;
    }
  }

  // 2. "and a half" / "and a quarter" / "and three quarter(s)"
  const n2 = nextWordAt(j);
  if (n2 && (n2.word.toLowerCase() === 'and' || n2.word.toLowerCase() === 'und') && !val.includes('.')) {
    const a1 = nextWordAt(n2.nextIdx + 1);
    const a2 = a1 ? nextWordAt(a1.nextIdx + 1) : null;
    const w1 = a1?.word.toLowerCase(),
      w2 = a2?.word.toLowerCase();
    if (w1 === 'a' && w2 === 'half') {
      val = addDecStr(val, '0.5');
      j = a2!.nextIdx + 1;
      changed = true;
      // "Target 350 and half off now": half of the trade, and no 350.5.
    } else if (
      w1 === 'half' &&
      !/^(?:off|of|out|now|the|my|it|them|at|is|goes|away|weg|raus|sofort|jetzt|gone|on|in|to|close|closed|sell|sold)$/.test(w2 ?? '')
    ) {
      val = addDecStr(val, '0.5');
      j = a1!.nextIdx + 1;
      changed = true;
    } else if (w1 === 'a' && w2 === 'quarter') {
      val = addDecStr(val, '0.25');
      j = a2!.nextIdx + 1;
      changed = true;
    } else if (w1 === 'three' && (w2 === 'quarters' || w2 === 'quarter')) {
      val = addDecStr(val, '0.75');
      j = a2!.nextIdx + 1;
      changed = true;
    }
  }

  // 3. Trailing scale after digit/decimal ("44 thousand two hundred", "2.5 k", "1.5 grand", "1.5 million")
  const n3 = nextWordAt(j);
  if (n3) {
    const w3 = n3.word.toLowerCase();
    if (w3 === 'k' || w3 === 'thousand' || w3 === 'tausend' || w3 === 'grand') {
      const scaled = scaleDecimal(val, 1000n);
      val = w3 === 'grand' ? `$${scaled}` : scaled;
      j = n3.nextIdx + 1;
      changed = true;
      if (w3 === 'thousand' || w3 === 'tausend') {
        const remStart = nextWordAt(j);
        if (remStart && (isEnWord(remStart.word.toLowerCase()) || isDeWord(remStart.word.toLowerCase()))) {
          const rem = parseNumberSpan(tokens, remStart.nextIdx, nextWordAt, nearMark);
          if (rem && !rem.value.includes('.') && BigInt(rem.value) < 1000n) {
            val = addDecStr(val, rem.value);
            j = rem.endIdx;
          }
        }
      }
    } else if (w3 === 'hundred' || w3 === 'hundert') {
      val = scaleDecimal(val, 100n);
      j = n3.nextIdx + 1;
      changed = true;
    } else if (w3 === 'million' || w3 === 'mil') {
      val = scaleDecimal(val, 1_000_000n);
      j = n3.nextIdx + 1;
      changed = true;
    }
  }

  return changed ? { value: val, endIdx: j } : null;
}
