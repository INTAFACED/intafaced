import { formatAmount, parseAmount } from '../shared/money';
import type { AskedExit } from '../shared/desk-ask';

/**
 * The lines a trader writes whole: a trade with its risk, stop and target, the ways out of one, and lines kept under a name. Every word
 * has to find its place. One that doesn't is handed back in `unread`, and then nothing can be pressed.
 */
export type CoinWords = ReadonlyMap<string, string>;
/** A stop as it was typed. `away`: how far from the entry, in dollars, so it has a price only once the entry has one. */
export type TypedStop = AskedExit | { readonly unit: 'away'; readonly text: string };
export type SavedLines = ReadonlyMap<string, string>;

export interface PlanAsk {
  verb: 'plan';
  side: 'buy' | 'sell';
  coin: string | null;
  entry: string | null;
  /** A bare number that is an entry or an amount. Only the price of the market can tell, or the person. */
  bare: { amount: string; behindName: boolean } | null;
  amount: { in: 'dollars' | 'coins'; amount: string } | null;
  risk: string | null;
  stop: TypedStop | null;
  target: AskedExit | null;
  /** The part that was named and has no figure yet, because it is still being typed. */
  missing: 'risk' | 'stop' | 'target' | 'entry' | null;
  /** Figures such as 44.200, which many people write for forty-four thousand. Only the market's price can tell. */
  dotted: readonly string[];
  unread: readonly string[];
}
export type PlannedAsk =
  | PlanAsk
  | { verb: 'breakeven'; coin: string | null; closes: number | null; unread: readonly string[] }
  | { verb: 'flip'; coin: string | null; to: 'long' | 'short' | null; unread: readonly string[] }
  | { verb: 'closeRest'; coin: null; except: readonly string[]; unread: readonly string[] }
  | { verb: 'save'; coin: null; name: string | null; line: string; why: 'name' | 'line' | null; unread: readonly string[] }
  | { verb: 'forget'; coin: null; name: string | null; unread: readonly string[] }
  /** A saved line that can't be used the way it was called, so it stands for nothing. */
  | { verb: 'saved'; coin: string | null; name: string; why: 'prices' | 'figure'; unread: readonly string[] };

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const PLAIN = /^(\d+(\.\d+)?|\.\d+)$/;
const ZERO_SO_FAR = /^[$]?0*\.?0*$/;
const TIMES: Readonly<Record<string, bigint>> = { k: 1_000n, m: 1_000_000n };

export function readNumber(text: string): string | null {
  const scale = TIMES[text.at(-1) ?? ''];
  const digits = scale ? text.slice(0, -1) : text;
  const bare = GROUPED.test(digits) ? digits.replaceAll(',', '') : digits;
  if (!PLAIN.test(bare)) return null;
  try {
    const value = parseAmount(bare.startsWith('.') ? `0${bare}` : bare) * (scale ?? 1n);
    return value > 0n ? formatAmount(value) : null;
  } catch {
    return null;
  }
}

const DOTTED = /^\$?[1-9]\d{0,2}\.\d{3}$/;

const LONG = words('long buy');
const SHORT = words('short sell');
const STOP = words('stop sl stop-loss stoploss');
const TARGET = words('target tp take-profit takeprofit');
const RISK = words('risk risking');
const ENTRY = words('entry at @ limit');
const DOLLAR = words('usd usdc dollar dollars buck bucks');
/** Behind a stop's figure these say that it is a distance, on the side where the trade loses. */
const LOSING = { buy: words('below under lower away'), sell: words('above over higher away') } as const;
const COIN_WORDS = words('coin coins');
const BREAKEVEN = words('entry breakeven break-even be b/e');
const FLIP = words('flip reverse');
const CLOSE = words('close exit flatten');
const EVERYTHING = words('everything all');
const EXCEPT = words('except but besides excluding');
const PART_WORDS: ReadonlyMap<string, number> = new Map([
  ['half', 50],
  ['quarter', 25],
]);
const TAKES_PART = words('off close take trim reduce cut');
const PLAN_FILLER = words(
  'a an the my me i please want to go open enter now on of with and for market perp perps futures position trade order',
);
const EXIT_FILLER = words('a the my me please now of on to it and then move put set bring position trade open i want');
const LEADS = words('a an i me my please want to go open enter now the');
const KNOWN: ReadonlySet<string> = new Set(
  [
    LONG,
    SHORT,
    STOP,
    TARGET,
    RISK,
    ENTRY,
    DOLLAR,
    COIN_WORDS,
    LOSING.buy,
    LOSING.sell,
    BREAKEVEN,
    FLIP,
    CLOSE,
    EVERYTHING,
    EXCEPT,
    PART_WORDS.keys(),
    TAKES_PART,
    PLAN_FILLER,
    EXIT_FILLER,
    LEADS,
  ].flatMap((set) => [...set]),
);

type Token =
  | { is: 'word'; text: string }
  | { is: 'coin'; coin: string; text: string }
  | { is: 'number'; amount: string; dollars: boolean; coins: boolean; text: string }
  | { is: 'percent'; percent: string; text: string }
  | { is: 'r'; times: string; text: string };

const QUOTED_IN = /^[#$]?([a-z][a-z0-9]*)(?:[-/_:]?(?:usdt|usdc|usd|perp))(?:[.-]?p(?:erp)?)?$/;

function coinNamed(said: string, coins: CoinWords): string | null {
  const direct = coins.get(said);
  if (direct) return direct;
  const tagged = /^[#$]([a-z][a-z0-9]*)$/.exec(said)?.[1];
  const base = tagged ?? QUOTED_IN.exec(said)?.[1];
  return base === undefined ? null : (coins.get(base) ?? null);
}

function tokensOf(text: string, coins: CoinWords): Token[] {
  const said = text
    .toLowerCase()
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/\p{Extended_Pictographic}|\u{FE0F}/gu, ' ')
    .replaceAll(/([a-z])\s*[:=]\s*(?=[\d$.@]|$)|([a-z])\s*[:=]\s+/g, '$1$2 ')
    .replaceAll(/[,;|]+(?=\s|$)|,(?=[a-z])/g, ' ')
    .replaceAll(/@/g, ' at ')
    .replaceAll(/\bbreak\s+even\b/g, 'breakeven')
    .replaceAll(/\bstop\s+loss\b/g, 'stop-loss')
    .replaceAll(/\btake\s+profit\b/g, 'take-profit')
    .replaceAll(/\b(sl|tp)(?=(?:\d{3,}|\d+[.,]\d+|\d+k)[\d.,]*k?(?:\s|$))/g, '$1 ')
    .replaceAll(/(\d)\.(?=\s|$)/g, '$1')
    .split(/\s+/)
    .filter(Boolean);
  const out: Token[] = [];
  for (let at = 0; at < said.length; at++) {
    let named: { coin: string; count: number } | null = null;
    for (let count = Math.min(3, said.length - at); count > 0 && !named; count--) {
      const phrase = said.slice(at, at + count).join(' ');
      const coin = count === 1 ? coinNamed(phrase, coins) : (coins.get(phrase) ?? null);
      if (coin && !(count === 1 && KNOWN.has(phrase))) named = { coin, count };
    }
    if (named) {
      out.push({ is: 'coin', coin: named.coin, text: said.slice(at, at + named.count).join(' ') });
      at += named.count - 1;
      continue;
    }
    if (at === said.length - 1 && ZERO_SO_FAR.test(said[at]!)) continue;
    out.push(tokenOf(said[at]!, coins));
  }
  return out;
}

function tokenOf(text: string, coins: CoinWords): Token {
  const percent = /^(\d{1,2}(?:\.\d+)?|100)%$/.exec(text)?.[1];
  if (percent !== undefined) {
    const read = readNumber(percent);
    return read === null ? { is: 'word', text } : { is: 'percent', percent: read, text };
  }
  const times = /^(\d+(?:\.\d+)?)r$/.exec(text)?.[1];
  if (times !== undefined) {
    const read = readNumber(times);
    return read === null ? { is: 'word', text } : { is: 'r', times: read, text };
  }
  const dollars = text.startsWith('$') || text.endsWith('$');
  const bare = dollars ? text.replace(/^\$|\$$/g, '') : text;
  const amount = readNumber(bare);
  if (amount !== null) return { is: 'number', amount, dollars, coins: false, text };
  const joined = /^([\d.,]+k?)([a-z]+)$/.exec(bare);
  const joinedAmount = joined ? readNumber(joined[1]!) : null;
  if (joinedAmount !== null && DOLLAR.has(joined![2]!)) return { is: 'number', amount: joinedAmount, dollars: true, coins: false, text };
  if (joinedAmount !== null && !dollars && coins.has(joined![2]!) && !KNOWN.has(joined![2]!))
    return { is: 'number', amount: joinedAmount, dollars: false, coins: true, text: joined![2]! };
  return { is: 'word', text };
}

const wordOf = (token: Token | undefined): string => (token?.is === 'word' ? token.text : '');
const firstMeant = (tokens: readonly Token[]) => tokens.findIndex((token) => !(token.is === 'word' && LEADS.has(token.text)));

/** Null: none of these lines, so the plainer reading has its turn. */
export function readPlan(text: string, coins: CoinWords): PlannedAsk | null {
  const tokens = tokensOf(text, coins);
  const start = firstMeant(tokens);
  if (start < 0) return null;
  return readTrade(tokens, start, coins) ?? readBreakeven(tokens) ?? readFlip(tokens, start) ?? readCloseRest(tokens, start) ?? null;
}

/** "btc half off". It is a plain close, so the plain close answers it. */
export function readPartOff(text: string, coins: CoinWords): { coin: string; percent: number } | null {
  const left = partOf(tokensOf(text, coins));
  return left.coin !== null && left.percent !== null && left.unread.length === 0 ? { coin: left.coin, percent: left.percent } : null;
}

/** "$500 below the entry": the last word of what the distance is measured from. An entry with a price behind it is a price of its own. */
function pastEntry(tokens: readonly Token[], at: number): number {
  let to = at + 1;
  while (['from', 'the', 'my'].includes(wordOf(tokens[to]))) to++;
  const priced = tokens.slice(to + 1, to + 3).some((token) => token.is === 'number');
  return wordOf(tokens[to]) === 'entry' && !priced ? to : at;
}

function readTrade(tokens: readonly Token[], start: number, coins: CoinWords): PlanAsk | null {
  const sideAt = tokens.findIndex((token) => LONG.has(wordOf(token)) || SHORT.has(wordOf(token)));
  if (sideAt < 0) return null;
  const [first, second, third] = [tokens[start], tokens[start + 1], tokens[start + 2]];
  const has = (set: ReadonlySet<string>) => tokens.some((token) => set.has(wordOf(token)));
  const named = has(RISK) || has(STOP) || has(TARGET) || tokens.some((token) => token.is === 'r');
  /** "stop 44200 risk $2 long btc" and "limit long btc …": with a risk said it is a whole trade, whatever comes first. */
  const partFirst =
    has(RISK) && (wordOf(first) === 'limit' || ((STOP.has(wordOf(first)) || TARGET.has(wordOf(first))) && sideAt > start + 1));
  const sideFirst = start === sideAt || partFirst || RISK.has(wordOf(first)) || (first?.is === 'number' && RISK.has(wordOf(second)));
  const nameFirst = first?.is === 'coin' && start + 1 === sideAt;
  const behindName = nameFirst && third?.is === 'number';
  if (!(sideFirst && named) && !(nameFirst && (behindName ? named : has(RISK) || (ENTRY.has(wordOf(third)) && named)))) return null;

  const plan: PlanAsk = {
    verb: 'plan',
    side: LONG.has(wordOf(tokens[sideAt])) ? 'buy' : 'sell',
    coin: null,
    entry: null,
    bare: null,
    amount: null,
    risk: null,
    stop: null,
    target: null,
    missing: null,
    dotted: tokens.flatMap((token) => (token.is === 'number' && DOTTED.test(token.text) ? token.text.replace('$', '') : [])),
    unread: [],
  };
  const unread: string[] = [];
  let atMarket = false;
  let limited = false;
  /** The figure behind a word that wants one: "stop", "stop at" and "stop loss at" are the same. */
  const figureAfter = (at: number): { token: Token | undefined; at: number } => {
    const over = ['at', 'is', '@'].includes(wordOf(tokens[at + 1])) ? at + 2 : at + 1;
    return { token: tokens[over], at: over };
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (i === sideAt) continue;
    if (token.is === 'coin') {
      if (plan.coin === null || plan.coin === token.coin) plan.coin = token.coin;
      else unread.push(token.text);
      continue;
    }
    if (token.is === 'r') {
      if (plan.target === null) plan.target = { unit: 'r', text: token.times };
      else unread.push(token.text);
      continue;
    }
    if (token.is === 'percent') {
      unread.push(token.text);
      continue;
    }
    if (token.is === 'number') {
      const behind = wordOf(tokens[i + 1]);
      const nextIsFigure = tokens[i + 2]?.is === 'number';
      if (RISK.has(behind) && !nextIsFigure && plan.risk === null) {
        plan.risk = token.amount;
        i++;
        continue;
      }
      const inDollars = token.dollars || DOLLAR.has(behind);
      const inCoins =
        token.coins || COIN_WORDS.has(behind) || (!inDollars && !(behindName && i === start + 2) && tokens[i + 1]?.is === 'coin');
      if (token.coins) {
        const coin = coins.get(token.text) ?? null;
        if (plan.coin === null || plan.coin === coin) plan.coin = coin;
        else unread.push(token.text);
      }
      if (plan.amount !== null || plan.bare !== null) unread.push(token.text);
      else if (inDollars || inCoins) {
        plan.amount = { in: inDollars ? 'dollars' : 'coins', amount: token.amount };
        if (DOLLAR.has(behind) || COIN_WORDS.has(behind)) i++;
      } else plan.bare = { amount: token.amount, behindName: behindName && i === start + 2 };
      continue;
    }
    const word = token.text;
    const part = STOP.has(word) ? 'stop' : TARGET.has(word) ? 'target' : RISK.has(word) ? 'risk' : ENTRY.has(word) ? 'entry' : null;
    if (part === null) {
      if (word === 'market') atMarket = true;
      else if (!PLAN_FILLER.has(word)) unread.push(word);
      continue;
    }
    const behind =
      part === 'entry' && word !== 'at' && word !== '@'
        ? figureAfter(i)
        : part === 'entry'
          ? { token: tokens[i + 1], at: i + 1 }
          : figureAfter(i);
    if (part === 'entry' && ['market', 'the'].includes(wordOf(behind.token))) continue;
    if (word === 'limit' && behind.token !== undefined && behind.token.is !== 'number') {
      limited = true;
      continue;
    }
    if (behind.token === undefined) {
      if (plan[part] === null) plan.missing = part;
      else unread.push(word);
      i = behind.at;
      continue;
    }
    const figure = behind.token;
    const taken = plan[part] !== null;
    if (taken) unread.push(word);
    else if (part === 'risk' || part === 'entry') {
      if (figure.is !== 'number' || figure.coins) unread.push(figure.text === word ? word : `${word} ${figure.text}`);
      else plan[part] = figure.amount;
    } else if (figure.is === 'number' && !figure.coins) plan[part] = { unit: 'price', text: figure.amount };
    else if (figure.is === 'percent') plan[part] = { unit: 'percent', text: figure.percent };
    else if (figure.is === 'r' && part === 'target') plan[part] = { unit: 'r', text: figure.times };
    else unread.push(`${word} ${figure.text}`);
    i = behind.at;
    const money = figure.is === 'number' && !figure.coins ? figure.amount : null;
    if (money !== null && DOLLAR.has(wordOf(tokens[i + 1])) && tokens[i + 2]?.is !== 'number') i++;
    if (part === 'stop' && !taken && (money !== null || figure.is === 'percent') && LOSING[plan.side].has(wordOf(tokens[i + 1]))) {
      if (money !== null) plan.stop = { unit: 'away', text: money };
      i = pastEntry(tokens, i + 1);
    }
  }
  // Said to be a limit order, so without its price it isn't finished, and a number that can also be an amount doesn't stand in for it.
  if (limited && plan.entry === null) {
    if (plan.bare === null) plan.missing ??= 'entry';
    else if (plan.risk === null) unread.push(plan.bare.amount);
  }
  if (limited && atMarket) unread.push('market');
  if (plan.risk !== null && plan.amount !== null) unread.push(plan.amount.amount);
  if (atMarket && plan.entry !== null) unread.push('market');
  if (plan.bare?.behindName && plan.entry !== null) unread.push(plan.bare.amount);
  return { ...plan, unread };
}

/** What is left of a line about a position: whose it is, and which part of it. */
function partOf(tokens: readonly Token[]) {
  let coin: string | null = null;
  let percent: number | null = null;
  let takes = false;
  const unread: string[] = [];
  for (const token of tokens) {
    const share = token.is === 'word' ? PART_WORDS.get(token.text) : token.is === 'percent' ? Number(token.percent) : undefined;
    if (token.is === 'coin') {
      if (coin === null || coin === token.coin) coin = token.coin;
      else unread.push(token.text);
    } else if (share !== undefined) {
      if (percent === null && Number.isInteger(share) && share >= 1 && share < 100) percent = share;
      else unread.push(token.text);
    } else if (TAKES_PART.has(wordOf(token))) takes = true;
    else if (!EXIT_FILLER.has(wordOf(token))) unread.push(token.text);
  }
  if (takes !== (percent !== null)) unread.push(takes ? 'off' : `${percent}%`);
  return { coin, percent, unread };
}

/** "btc half off, stop to entry". The stop has to be said to go there: "stop entry" by itself is not a move. */
function readBreakeven(tokens: readonly Token[]): PlannedAsk | null {
  for (let at = 0; at < tokens.length; at++) {
    if (!STOP.has(wordOf(tokens[at]))) continue;
    let end = at + 1;
    const between: Token[] = [];
    while (end < tokens.length && !['to', 'at'].includes(wordOf(tokens[end])) && between.length < 2) between.push(tokens[end++]!);
    const goes = ['to', 'at'].includes(wordOf(tokens[end]));
    const [where, whereAt] = goes ? [wordOf(tokens[end + 1]), end + 1] : [wordOf(tokens[at + 1]), at + 1];
    if (!BREAKEVEN.has(where) || (!goes && where === 'entry')) continue;
    const rest = [...tokens.slice(0, at), ...(goes ? between : []), ...tokens.slice(whereAt + 1)];
    const { coin, percent, unread } = partOf(rest);
    return { verb: 'breakeven', coin, closes: percent, unread };
  }
  return null;
}

function readFlip(tokens: readonly Token[], start: number): PlannedAsk | null {
  const at = tokens.findIndex((token) => FLIP.has(wordOf(token)));
  if (at < 0 || !(at === start || (at === start + 1 && tokens[start]?.is === 'coin'))) return null;
  let coin: string | null = null;
  let to: 'long' | 'short' | null = null;
  const unread: string[] = [];
  for (const [i, token] of tokens.entries()) {
    const word = wordOf(token);
    if (i === at) continue;
    if (token.is === 'coin' && (coin === null || coin === token.coin)) coin = token.coin;
    else if ((word === 'long' || word === 'short') && wordOf(tokens[i - 1]) === 'to' && to === null) to = word;
    else if (!EXIT_FILLER.has(word)) unread.push(token.text);
  }
  return coin === null ? null : { verb: 'flip', coin, to, unread };
}

function readCloseRest(tokens: readonly Token[], start: number): PlannedAsk | null {
  if (!CLOSE.has(wordOf(tokens[start])) || !tokens.some((token) => EVERYTHING.has(wordOf(token)))) return null;
  const at = tokens.findIndex((token) => EXCEPT.has(wordOf(token)));
  const ahead = tokens.slice(start + 1, at);
  if (at < 0) return null;
  const except: string[] = [];
  const unread = ahead
    .filter(
      (token) =>
        !['positions', 'everything', 'all', 'my', 'the', 'open', 'of', 'position', 'trades', 'now', 'please'].includes(wordOf(token)),
    )
    .map((token) => token.text);
  for (const token of tokens.slice(at + 1)) {
    if (token.is === 'coin') except.push(token.coin);
    else if (!['and', 'my', 'the', 'for', '&', '+', 'or'].includes(wordOf(token))) unread.push(token.text);
  }
  if (!except.length && !unread.length) unread.push(wordOf(tokens[at]));
  return { verb: 'closeRest', coin: null, except: [...new Set(except)], unread };
}

/** Whether a word belongs to these lines, so that it is never taken for a coin written wrong. */
export const isPlanWord = (word: string): boolean => KNOWN.has(word);

const SAVED_NAME = /^[a-z][a-z0-9_-]{1,19}$/;
export const nameIsFree = (name: string, coins: CoinWords, plain: (word: string) => boolean): boolean =>
  SAVED_NAME.test(name) && coinNamed(name, coins) === null && !KNOWN.has(name) && !plain(name);

type ReadLine = (line: string) => ReadableAsk | null;
/** What a saved line can turn out to be. Named loosely, because the plainer reader has verbs of its own. */
type ReadableAsk = { verb: string; coin: string | null; unread: readonly string[]; missing?: unknown };

const readsWhole = (ask: ReadableAsk | null): boolean =>
  ask !== null && !ask.unread.length && !ask.missing && !['save', 'forget', 'saved'].includes(ask.verb);

/** "save scalp: long btc risk $200 stop 1%", or the line first and "as scalp" behind it. Null: it is no such sentence. */
export function readSave(text: string, coins: CoinWords, plain: (word: string) => boolean, read: ReadLine): PlannedAsk | null {
  const said = text.trim().replaceAll(/[“”"]/g, '').replaceAll(/\s+/g, ' ');
  if (!/^save /i.test(said) && !/ save as( \S+)?$/i.test(said)) return null;
  const body = said.replace(/^save /i, '');
  const behind = /^(.+?),?(?: save)? as(?: (\S+))?$/i.exec(body);
  const ahead = /^(\S+?)\s*[:=]\s*(.+)$/.exec(body) ?? /^(\S+) (.+)$/.exec(body);
  const made = (name: string | null, line: string): PlannedAsk => {
    const ask = read(line);
    const why = !readsWhole(ask) ? 'line' : name !== null && !nameIsFree(name, coins, plain) ? 'name' : null;
    return { verb: 'save', coin: null, name, line, why, unread: why === 'line' ? (ask?.unread ?? []) : [] };
  };
  if (behind) return made(behind[2]?.toLowerCase() ?? null, behind[1]!);
  if (readsWhole(read(body))) return made(null, body);
  if (!ahead) return null;
  const asked = made(ahead[1]!.toLowerCase(), ahead[2]!);
  return asked.verb === 'save' && asked.why === 'line' && !/^\S+\s*[:=]/.test(body) ? null : asked;
}

export function readForget(text: string, saved: SavedLines): PlannedAsk | null {
  const name = /^forget (\S+)$/i.exec(text.trim())?.[1]?.toLowerCase();
  return name !== undefined && saved.has(name) ? { verb: 'forget', coin: null, name, unread: [] } : null;
}

/** What was said behind a saved name: another coin, another figure or another part. */
export function readBehindName(text: string, coins: CoinWords, saved: SavedLines) {
  const [name = '', ...rest] = text.trim().toLowerCase().split(/\s+/);
  const line = saved.get(name);
  if (line === undefined) return null;
  let coin: string | null = null;
  let figure: { amount: string; dollars: boolean } | null = null;
  let percent: number | null = null;
  const unread: string[] = [];
  for (const token of tokensOf(rest.join(' '), coins)) {
    if (token.is === 'coin' && coin === null) coin = token.coin;
    else if (token.is === 'number' && !token.coins && figure === null) figure = token;
    else if (token.is === 'percent' && percent === null && Number.isInteger(Number(token.percent))) percent = Number(token.percent);
    else if (!['on', 'with', 'risk', 'usd', 'dollars'].includes(wordOf(token))) unread.push(token.text);
  }
  return { name, line, coin, figure, percent, unread };
}
