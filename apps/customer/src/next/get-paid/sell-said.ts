/**
 * What somebody sells, read from the one line in which they say it: "Trading group 50 a month". A price is taken only where nothing else on the line could be
 * meant. Everywhere else the readings are offered to press: a price that was guessed is paid by strangers.
 */
import type { Every } from '@intafaced/get-paid-contract';

export interface Reading {
  readonly title: string;
  readonly amount: string;
  /** Null: it is paid once. */
  readonly every: Every | null;
}
export interface Said {
  /** Empty: it isn't said yet. */
  readonly title: string;
  /** Null: no price yet. */
  readonly amount: string | null;
  /** Null: it is paid once. */
  readonly every: Every | null;
  /** What stops it, in words for whoever types. */
  readonly no: string | null;
  /** What the line can mean. One of them has to be pressed: `no` is the question. */
  readonly readings: readonly Reading[];
}

const words = (list: string): string => list.trim().split(/\s+/).join('|');
const MONTH = 'months?|mos?|mths?|mnths?|mes|mois|monat|bulan',
  WEEK = 'weeks?|wks?|semana|semaine|woche|minggu',
  MINUTE = 'minutes?|mins?',
  /** Nothing is paid that often here. */
  RARE = words(
    'days? nights? years? yrs? annum quarters? hours? hrs? h seconds? secs? semesters? terms? seasons? fortnights? decades? d y',
  ),
  PER = '(?:(?:once\\s+|paid\\s+|billed\\s+)?(?:an?|per|each|every|al|par|pro)\\s+|p?\\/\\s*)',
  /** Right behind the price: "a month of calls 80" is paid once. */
  EVERY = new RegExp(
    `^\\s*(?:\\(\\s*)?(?:${PER}(?:(${MONTH}|m)|(${WEEK})|(${MINUTE}))|(m(?:on)?thly|mnthly|pcm)|(weekly|pw))\\b\\)?(?!\\s+of\\b)`,
    'iu',
  ),
  SELDOM = new RegExp(
    `^\\s*(?:${PER}(?:(?:other|second|single|few|couple|two|three|four|six)\\b|\\d|${RARE})|daily|nightly|hourly|yearly|annual|quarterly|bi-?weekly|bi-?monthly|fortnightly|p\\.?[aw]\\.?(?=\\s|$))`,
    'iu',
  ),
  /** "80 per session", "20 each": paid once by each, and the words stay. */
  EACH = /^\s*(?:\/\s*\p{L}|(?:per|an?)\s+\p{L}|each\b|pp\b)/iu,
  /** Said somewhere else on the line: then nobody knows whether the price goes with it. */
  OFTEN = new RegExp(
    `\\b(?:(monthly|membership|subscription|subscribe|recurring|retainer|rent)|(weekly))\\b|(?:\\b(?:an?|per|each|every)\\s+(?:\\p{L}+\\s+)?|\\/\\s*)(?:(${MONTH})|(${WEEK}))\\b(?!\\s+of\\b)`,
    'iu',
  ),
  ONCE = /\b(?:lifetime|life-time|one[- ]time|one[- ]off|once)\b(?!\s+(?:a|per|every|each)\b)/iu,
  /** What only joins the two. */
  JOINS = /(?:(?:^|\s)(?:for|at|costs?|is|only|just|price:?)|[-–—:,;(])\s*$/iu;

/** Another money, beside a number. The dollar coin people here are paid in is the only one that is a dollar. */
const CODES = words(
    'eur euros? gbp pounds? quid sterling jpy yen idr rupiah rp aud cad sgd nzd hkd chf francs? usdt tether usde dai pyusd busd tusd usds eurc inr rupees? rs aed dirhams? mxn pesos? brl reais zar rands? krw cny rmb yuan php thb baht vnd dong myr ringgit ngn naira kes shillings? ghs cedis? pln zloty zł sek nok dkk kr kronor kroner czk huf forint rub rubles? roubles? ils nis shekels? sar riyals? qar kwd dinars? pkr bdt taka lkr egp uah hryvnia ron lei bgn twd clp cop ars btc bitcoins? eth ether sats? satoshis? xrp doge bnb hype ltc avax sol ada matic',
  ),
  FOREIGN =
    '(?:canadian|australian|singapore|singaporean|hong kong|new zealand|aussie|taiwan|jamaican|us(?=\\s+cents))\\s+(?:dollars?|bucks?)',
  OTHER = new RegExp(
    `[€£¥₹₩₽₺฿₫₱₦₿₴₪₡₲₵₸]|(?<![\\p{L}])(?!us\\$)[a-z]{1,2}\\$|\\d\\s?k?\\s?(?:${CODES}|${FOREIGN}|TRY|[Ww]on|[Ll]ira)(?![\\p{L}\\d])|(?<![\\p{L}\\d])(?:${CODES})\\.?\\s?\\$?\\s?\\d|(?<![\\p{L}\\d])TRY\\s?\\d`,
    'u',
  ),
  /** What somebody trades, or is called: before a number with its own sign it is what the line is about, and never which dollars. */
  COIN_BEFORE = /(?:^|\s)[(]?(?:btc|bitcoins?|eth|ether|sats|xrp|doge|bnb|hype|ltc|avax|sol|ada|matic|ron)[:,.]?\s*$/iu,
  otherIn = (line: string): boolean => OTHER.test(line) || OTHER.test(line.toLowerCase()),
  FAR = words(
    'eur euros? gbp jpy idr aud cad sgd nzd hkd chf inr aed mxn brl zar krw cny php thb myr canadian australian aussie singapore',
  ),
  /** Somewhere on the line, away from the number: "Canadian tax course 50". Standing last it says which dollars: "$20 a month, AUD". */
  ABROAD = new RegExp(`(?<![\\p{L}])(?:${FAR})(?![\\p{L}])`, 'iu'),
  ABROAD_LAST = new RegExp(`(?<![\\p{L}])(?:${FAR})[\\s.!?)]*$`, 'iu'),
  CENTS = /\d\s?(?:¢|cents?\b|c\b)/iu;

/** Before a number it is a name's: "Tier 2", "Vol. 3", "iPhone 15", "Top 100". */
const LABEL = new RegExp(
    `(?<![\\p{L}])(?:${words(
      'tier level lvl phase part vol volume version ver v chapter module lesson unit season episode ep stage step class grade group? gen generation series edition ed no nr number room table seat lot page day week month year q quarter top best first last next age ages over under above below formula web gpt python java ios android windows iphone ipad galaxy pixel ps playstation xbox area route studio catch apollo model size type category cat act scene round batch cohort plan option package pack set bundle zone district street floor gate flight boeing airbus porsche unit channel fm radio u under- psalm article section rule law world cup euro olympics agenda vision summer winter spring autumn fall',
    )
      .replace('group?|', '')
      .replace(/\|under-/, '')})\\.?\\s?$`,
    'iu',
  ),
  /** Behind a number it is counted: "3 calls", "30 days", "200 pages". */
  COUNTED = new RegExp(
    `^[\\s-]?(?:more\\s+|extra\\s+|free\\s+|live\\s+|private\\s+|full\\s+|full-length\\s+|online\\s+|new\\s+|daily\\s+|weekly\\s+)?(?:${words(
      'minutes? mins? hours? hrs? h days? nights? weeks? wks? months? mos? years? yrs? seconds? secs? am pm calls? sessions? lessons? classes videos? modules? chapters? pages? recipes? tips? trades? signals? alerts? setups? ideas? charts? indicators? strategies strategy books? ebooks? templates? presets? prompts? files? photos? pics? pictures? images? designs? logos? posts? reels? shorts? tweets? emails? mails? newsletters? issues? episodes? tracks? beats? songs? people persons? persons guests? members? seats? spots? places? slots? tickets? students? kids? adults? users? devices? licen[cs]es? copies copy pieces? items? units? pcs pack packs parts? steps? questions? reviews? revisions? rounds? words? characters? credits? points? pips? lots? coins? tokens? stocks? pairs? markets? steps? miles? km kms? kg kgs? g grams? lbs? pounds? cm mm ml inch inches ft feet times? hour-long minute days-?long steps workouts? exercises? meals? plans? programs? bots? tools? apps? pages winners? losers? wins? degrees? rooms? beds? bedrooms? cups? bottles? plates?',
    )})(?![\\p{L}])`,
    'iu',
  ),
  CALENDAR = `(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`,
  DAY_BEFORE = new RegExp(`(?<![\\p{L}])${CALENDAR}\\.?\\s$`, 'iu'),
  DAY_BEHIND = new RegExp(`^\\s(?:of\\s)?${CALENDAR}(?![\\p{L}])`, 'iu'),
  /** It says something about another price, or about more than one. */
  LOOSE =
    /(?<![\p{L}])(?:off|save|saves|savings|discount|discounted|worth|value|valued|was|were|instead|normally|usually|originally|previously|deposit|upfront|down ?payment|vat|tax|taxes|gst|fee|fees|shipping|tips? welcome|from|starting|starts|min|minimum|max|maximum|up to|around|about|approx|roughly|ca|at least|or|then|after|first|between|negotiable|obo|installments?|instalments?|payments? of|refund|refundable|bonus|cashback|prize|giveaway)(?![\p{L}])|[~≈+×*=&]|(?<![\p{L}])x(?![\p{L}])/iu,
  /** "$5000 portfolio review": the sum is what it is about. */
  ABOUT =
    /^\s?(?:portfolios?|accounts?|challenges?|funded|capital|bankroll|investments?|budgets?|gift ?cards?|vouchers?|coupons?|profits?|goals?|in|to|into|loans?|savings|credits?|days?|bills?|bets?|trades?|stores?|shops?|ideas?|dates?|dinners?|flips?|business|businesses|clubs?)(?![\p{L}])/iu;

const LIKE_A_YEAR = /^(?:19|20|21)\d\d$/,
  /** Up to twelve of something are counted as often as paid: "2 a week", "Coffee 5". */
  FEW = /^(?:(?:\d|1[01])(?:\.\d+)?|12)$/,
  /** More than that without a dollar sign is a number of something. */
  HUGE = /^\d{6}/,
  MOST = 80,
  MOST_READINGS = 3;
const NO_DOLLARS = 'You are paid in US dollars here. Write the price in dollars, like $50.';

interface Num {
  readonly from: number;
  readonly to: number;
  /** What it can be as an amount. More than one: "1.500". */
  readonly amounts: readonly string[];
  /** A dollar sign or word says that it is money. */
  readonly told: boolean;
  /** `name`: no price at all. `bare`: nothing says so either way. */
  readonly is: 'name' | 'bare';
  /** Part of a word: "3D", "24/7", "1:1". Nobody can take it for a price. */
  readonly inWord: boolean;
  /** Its writing alone leaves a doubt. */
  readonly odd: boolean;
}
const plain = (whole: string, part = ''): string => {
  const [a, b] = [whole.replace(/\D/g, '').replace(/^0+(?=\d)/, ''), part.replace(/0+$/, '')];
  return b ? `${a}.${b}` : a;
};
/** Every amount that these digits can stand for, the likelier first. "1.500" is a thousand and more to half the world. */
function amountsOf(digits: string): { amounts: string[]; odd: boolean } {
  if (digits.startsWith('.')) return { amounts: [plain('0', digits.slice(1))], odd: true };
  const [, whole = '', part] = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(digits) ?? [];
  if (whole) {
    if (part?.length === 3 && /^[1-9]\d{0,2}$/.test(whole)) return { amounts: [plain(whole + part), plain(whole, part)], odd: true };
    return { amounts: [plain(whole, part)], odd: /^0\d/.test(whole) };
  }
  const cents = /^(\d{1,3}(?:[.'’]\d{3})+|\d+),(\d{1,2})$/.exec(digits);
  if (cents) return { amounts: [plain(cents[1]!, cents[2])], odd: true };
  const grouped = /^\d{1,3}(?:[.'’]\d{3})+(?:\.(\d{1,2}))?$/.exec(digits);
  if (grouped) return { amounts: [plain(grouped[1] ? digits.slice(0, -grouped[1].length - 1) : digits, grouped[1])], odd: true };
  return { amounts: [], odd: true };
}
const BEFORE = /(?:(?<![\p{L}])(?:us\s?\$|usdc?\s?\$?)|\$)\s?$/iu,
  BEHIND = /^\s?(?:\$(?!\s?\d)|(?:usdc?|(?:us\s)?dollars?|bucks?)(?![\p{L}\d]))/iu;

function numbersIn(line: string): Num[] {
  const all: Num[] = [];
  for (const m of line.matchAll(/(?<![\d\p{L}])\.\d+|\d(?:[\d.,'’]*\d)?/gu)) {
    const [left, right] = [line.slice(0, m.index), line.slice(m.index + m[0].length)],
      before = BEFORE.exec(left),
      thousand = /^\s?k(?![\p{L}])/iu.exec(right),
      after = right.slice(thousand?.[0].length ?? 0),
      behind = BEHIND.exec(after),
      rest = after.slice(behind?.[0].length ?? 0),
      told = before !== null || behind !== null,
      { amounts, odd } = amountsOf(m[0]),
      // "24/7", "1:1", "10-50", "F-16", "3D", "90-day", "#5", "50%".
      stuck =
        /(?:[\p{L}\d][-–:/x×.,']|[\p{L}#№@_])$/iu.test(left.slice(0, before?.index ?? left.length)) ||
        /^(?:[\p{L}_]|[-–:/x×]\s?\$?\d|[-–]\p{L}|\s?%|\s?(?:percent|per cent|pct)(?![\p{L}]))/iu.test(told ? rest : after) ||
        /^\s(?:on|to|v|vs)\s1(?!\d)/iu.test(right) ||
        /(?<!\d)1\s(?:on|to|v|vs)\s$/iu.test(left),
      named = LABEL.test(left) || DAY_BEFORE.test(left),
      // "Workshop 15 January 45": what stands last behind another number can still be the price, and then it is asked.
      last = named && !stuck && /^[\s.!?)]*$/.test(right) && (!FEW.test(amounts[0] ?? '') || /\d/.test(left)),
      counted = (named && !last) || COUNTED.test(right) || DAY_BEHIND.test(right) || m[0].length > 9;
    all.push({
      from: before?.index ?? m.index,
      to: m.index + m[0].length + (thousand?.[0].length ?? 0) + (behind?.[0].length ?? 0),
      amounts: thousand ? amounts.filter((x) => !x.includes('.') || x.split('.')[1]!.length < 4).map(times1000) : amounts,
      told,
      is:
        amounts.length === 0 || (/^\p{L}/u.test(rest) && !EVERY.test(rest)) || (!told && (stuck || (counted && !EVERY.test(right))))
          ? 'name'
          : 'bare',
      inWord:
        !told &&
        stuck &&
        (/\p{L}-?$/u.test(left) ||
          /^-?\p{L}/u.test(right) ||
          /(?:^|\s)(?:1\s?(?:on|to|v|vs|:|-)\s?1|24[/x]7)(?!\S)/iu.test(line.slice(Math.max(0, m.index - 6), m.index + 7))),
      odd: odd || thousand !== null || stuck || last,
    });
  }
  return all;
}
const times1000 = (x: string): string => {
  const [whole = '', part = ''] = x.split('.');
  return plain(whole + part.padEnd(3, '0').slice(0, 3));
};

const UNITS: Readonly<Record<string, number>> = Object.fromEntries(
    'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
      .split(' ')
      .map((w, i) => [w, i + 1]),
  ),
  TENS: Readonly<Record<string, number>> = Object.fromEntries(
    'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, 20 + i * 10]),
  ),
  SPELLED = `(?:${Object.keys({ ...UNITS, ...TENS }).join('|')}|hundred|thousand)`,
  SPOKEN = new RegExp(
    `(?<![\\p{L}\\d])(?:an?\\s+)?${SPELLED}(?:(?:\\s+and\\s+|[\\s-]+)${SPELLED})*(?=\\s*(?:$|[.!?)]|dollars?\\b|bucks?\\b|usdc?\\b|monthly\\b|weekly\\b|${PER}(?:${MONTH}|${WEEK}|${MINUTE})\\b))`,
    'iu',
  );
/** "a hundred and fifty". Null: "one fifty" is a dollar and a half to some. */
function spelled(text: string): string | null {
  let [sum, part, last] = [0, 0, Infinity];
  for (const w of text.toLowerCase().split(/[\s-]+/)) {
    if (/^(?:and|an?)$/.test(w)) continue;
    const size = w === 'hundred' ? 100 : w === 'thousand' ? 1000 : null;
    if (size === 100) part = (part || 1) * 100;
    else if (size === 1000) [sum, part] = [sum + (part || 1) * 1000, 0];
    else {
      const n = UNITS[w] ?? TENS[w]!;
      if (n >= last || (last < 20 && last !== Infinity)) return null;
      part += n;
      last = n;
      continue;
    }
    last = Infinity;
  }
  return String(sum + part);
}

const often = (m: RegExpExecArray | null): Every | null =>
  m === null ? null : m[1] || m[4] ? 'month' : m[2] || m[5] ? 'week' : m[3] ? 'minute' : null;
/** What is left over at the ends once the price is gone. */
const ENDS = /^(?:(?:for|at|or|and|then|to|now)\s+|[\s,.;:/|~+!?–—-]+)|(?:\s+(?:or|and|then|to|now|from|was)|[\s|~+,;:]+)$/iu;
function titleOf(line: string, from: number, to: number): string {
  let title = `${line.slice(0, from).trim()} ${line.slice(to)}`
    .replace(/(?:^|\s)\/\s*(?=\p{L})/gu, ' per ')
    .replace(/\(\s*[,;]?\s*\)?/g, (m) => (m.endsWith(')') ? ' ' : ' ('))
    .replace(/\s+/g, ' ')
    .replace(/ (?=[,.;:!?)])/g, '')
    .replace(/(?:\| )+\|/g, '|')
    .trim();
  if (!title.includes('(')) title = title.replace(/^\)\s*|\)$/, '');
  if (from === line.length) return title;
  for (let was = ''; was !== title;) [was, title] = [title, title.replace(JOINS, '').replace(ENDS, '').trim()];
  return /^(?:once|one[- ](?:time|off))$/i.test(title) ? '' : title;
}
type Span = Pick<Num, 'from' | 'to'>;
const everyAt = (line: string, { to }: Span): { every: Every | null; end: number } => {
  const m = EVERY.exec(line.slice(to));
  return { every: often(m), end: to + (m?.[0].length ?? 0) };
};
/** All that these numbers can mean as the price, each once, and never more than fit under the line. */
function readingsOf(line: string, ones: readonly (Span & Pick<Num, 'amounts'>)[], hints: readonly (Every | null)[]): Reading[] {
  const all = ones.flatMap((one) => {
    const { every, end } = everyAt(line, one),
      title = titleOf(line, one.from, end);
    return one.amounts.flatMap((amount) => (every ? [every] : hints).map((x): Reading => ({ title, amount, every: x })));
  });
  return all
    .filter((r, i) => !isNothing(r.amount) && fits(r) === null && all.findIndex((o) => o.amount === r.amount && o.every === r.every) === i)
    .slice(0, MOST_READINGS);
}
const isNothing = (amount: string): boolean => /^0(?:\.0*)?$/.test(amount);
function fits({ title, amount }: Pick<Reading, 'title' | 'amount'>): string | null {
  const [whole = '', cents = ''] = amount.split('.');
  if (cents.length > 6) return 'A price has at most six digits behind the point.';
  if (whole.length > 9) return 'That is more than one link can take.';
  return title.length > MOST ? 'Say it shorter. Whoever pays reads this first.' : null;
}

/** Is this one the price beyond doubt? `all`: every number on the line, the names too. */
function isSure(line: string, one: Num, all: readonly Num[]): boolean {
  const { every, end } = everyAt(line, one),
    behind = line.slice(one.to),
    others = all.filter((x) => x !== one);
  if (one.odd || one.amounts.length !== 1 || ABROAD.test(line) || LOOSE.test(line.slice(0, one.from) + ' ' + line.slice(end))) return false;
  if (every === null && SELDOM.test(behind)) return false;
  // "$50 a month for 3 months" ends, and a membership doesn't.
  if (every !== null && (/^\s*(?:for|x|×)\s/iu.test(line.slice(end)) || SELDOM.test(line.slice(end)))) return false;
  // Whoever says how often somewhere else hasn't said that the price goes with it.
  if (every === null && !ONCE.test(line) && OFTEN.test(line)) return false;
  if (one.told) return others.every((x) => x.is === 'name' || (!x.told && yearly(x))) && !ABOUT.test(behind);
  const amount = one.amounts[0]!;
  if (one.from === 0 && one.to === line.length) return true;
  if (FEW.test(amount) || HUGE.test(amount) || LIKE_A_YEAR.test(amount)) return false;
  if (every !== null) return others.every((x) => x.is === 'name');
  return others.every((x) => x.inWord) && (/^[\s.!?)]*$/.test(behind) || EACH.test(behind));
}

export function sellSaid(text: string): Said {
  const line = text.trim().replace(/\s+/g, ' '),
    no = (words: string, readings: readonly Reading[] = []): Said => ({ title: line, amount: null, every: null, no: words, readings }),
    all = numbersIn(line),
    can = all.filter((x) => x.is === 'bare'),
    told = can.filter((x) => x.told);
  if (/(?:^|[\s(])[-−–]\$?\d|\$[-−–]\d/.test(line)) return no('A price has no minus in front of it. Write it like $50.');
  if (otherIn(line)) {
    // "BTC 100k party $10": the other money is what it is about, and the dollars are the price. Beside the other money's name nobody knows whose dollars they are.
    const theirs = told.filter((one) => {
        const before = line.slice(0, one.from),
          near = `${line[one.from] === '$' && COIN_BEFORE.test(before) ? '' : /\S*\s*$/.exec(before)![0]}${line.slice(one.from, one.to)}${/^\s*\S*/.exec(line.slice(one.to))![0]}`;
        return !otherIn(near) && !ABROAD.test(near);
      }),
      readings = theirs.length ? readingsOf(line, theirs, [null]) : [];
    return readings.length ? no(asks(readings, all.length), readings) : no(NO_DOLLARS);
  }
  if (all.length > 0 && ABROAD_LAST.test(line)) return no(NO_DOLLARS);
  if (CENTS.test(line)) return no('Write it in dollars, like $0.50.');

  const seldom = can.some((x) => SELDOM.test(line.slice(x.to))),
    hint = seldom || ONCE.test(line) ? null : OFTEN.exec(line),
    hinted: Every | null = hint === null ? null : hint[2] || hint[4] ? 'week' : 'month',
    carried = ONCE.test(line) ? null : (can.map((x) => everyAt(line, x).every).find((x) => x !== null) ?? null),
    hints = [...new Set([null, hinted ?? carried])];
  if (can.length === 0) {
    // "Trading group fifty a month"
    const spoken = SPOKEN.exec(line),
      amount = spoken && spelled(spoken[0]);
    if (spoken && amount) {
      const to = spoken.index + spoken[0].length,
        money = BEHIND.exec(line.slice(to))?.[0].length ?? 0,
        readings = readingsOf(line, [{ from: spoken.index, to: to + money, amounts: [amount] }], hints);
      if (readings.length) return no(asks(readings, 1), readings);
    }
    return {
      title: titleOf(line, line.length, line.length),
      amount: null,
      every: null,
      no: line.length > MOST ? fits({ title: line, amount: '1' }) : null,
      readings: [],
    };
  }
  const sure = can.filter((x) => isSure(line, x, all));
  if (sure.length === 1) {
    const [one] = sure as [Num],
      { every, end } = everyAt(line, one),
      amount = one.amounts[0]!,
      title = titleOf(line, one.from, end),
      bad = fits({ title, amount });
    if (isNothing(amount)) return { title, amount: null, every, no: null, readings: [] };
    return { title, amount: bad && title.length <= MOST ? null : amount, every, no: bad, readings: [] };
  }
  if (can.length === 1 && can[0]!.amounts.every(isNothing)) {
    const { every, end } = everyAt(line, can[0]!);
    return { title: titleOf(line, can[0]!.from, end), amount: null, every, no: null, readings: [] };
  }
  // What says that it is money comes first, then what stands last: a name or a count stands in front.
  const only = told.length === 1 && !ABOUT.test(line.slice(told[0]!.to)) && !LOOSE.test(line),
    rest = only ? [] : can.filter((x) => !x.told),
    paced = (x: Num): boolean => everyAt(line, x).every !== null && !FEW.test(x.amounts[0] ?? ''),
    inOrder = [...told, ...rest.filter((x) => !yearly(x)).reverse(), ...rest.filter(yearly)].sort(
      (a, b) => Number(paced(b)) - Number(paced(a)),
    ),
    split = [...line.matchAll(/(?<![\d.,])(?:\$\s?)?(\d{1,3}(?: \d{3})+)(?![\d.,]*\d)/g)].map((m) => ({
      from: m.index,
      to: m.index + m[0].length,
      amounts: [plain(m[1]!)],
    })),
    readings = readingsOf(line, [...split, ...inOrder], hints);
  if (readings.length === 0)
    return no(
      fits({ title: '', amount: can[0]!.amounts[0]! }) ??
        fits({ title: line, amount: '1' }) ??
        'Which number is the price? Put a $ in front of it.',
    );
  return no(asks(readings, all.length), readings);
}
const yearly = (x: Num): boolean => LIKE_A_YEAR.test(x.amounts[0] ?? '');
/** The question over the readings. */
const asks = (readings: readonly Reading[], numbers: number): string => {
  const prices = new Set(readings.map((r) => r.amount)).size;
  if (numbers > 1 || prices > 1) return 'Which is the price? Press it, or write it with a $.';
  return readings.length > 1 ? 'How often do they pay it?' : 'Is this what they pay? Press it, or write the price with a $.';
};
