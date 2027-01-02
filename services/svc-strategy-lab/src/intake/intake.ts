import {
  type Interval,
  FORMAT,
  type DraftRequest,
  type NotNamed,
  type Offer,
  type Problem,
  type Settings,
  type Strategy,
} from '@intafaced/strategy-lab-contract';
import { canonical, checkedStrategy, strategyHash } from '../format/check.js';
import { readBack } from '../format/read-back.js';
import { need } from '../fx.js';
import { Refusal } from '../refusal.js';
import { readPine } from './pine.js';
import { CoinNames, unmarked } from './coins.js';
import { STOP } from './fixes.js';
import { offersFor, type Held, type Lacks, type Tried } from './offers.js';
import { Asked, Doubt, NeedsDays, Unclear } from './talk/phrases.js';
import { asTheyWrote } from './quote.js';
import { startIn } from './start-money.js';
import { plainText } from './talk/plain-text.js';
import { NO_ENTRY, heldAgainst, readTalk, withCoins } from './talk/talk.js';
import type { Said } from './talk/said.js';
import { WHICH_HOUR, hourTonight, hourWithoutPlace } from './numbers.js';
import { readOnce, readsWith, readWords, unreadIn, wordsIn, type FromWords, type Word } from './words.js';

export interface Draft {
  readonly strategy: Strategy;
  readonly readBack: string[];
  readonly notes: Problem[];
  readonly hash: string;
  /** What the person never said and the lab filled in. */
  readonly notNamed: readonly NotNamed[];
  /** What the test begins with, in dollars. Missing: they named none. */
  readonly startMoney?: string;
}

const NEEDED: readonly [keyof Settings, string][] = [
  ['coin', 'the market, as "BTC"'],
  ['interval', 'the candle length, as "on the 1 hour chart"'],
  ['size', 'the size of a trade, as "$200 per trade" or "50% of my money"'],
  ['stopPercent', 'the stop, as "a 3% stop". The lab tests no trade without one'],
];
const NAMES: Record<keyof Settings, string> = {
  coin: 'market',
  interval: 'candle length',
  size: 'size',
  stopPercent: 'stop',
  takeProfitPercent: 'target',
};

const KEYS = ['coin', 'interval', 'size', 'stopPercent', 'takeProfitPercent'] as const satisfies readonly (keyof Settings)[];

/**
 * What people leave out of a sentence without thinking of it. It gets the usual value, and that is said twice before the yes: in what is read
 * back, and here. A stop is never filled in, and neither is anything for Pine or code: whoever writes those thinks of all of it.
 */
const USUAL: readonly { readonly key: NotNamed; readonly is: Settings; readonly why: string }[] = [
  { key: 'interval', is: { interval: '1h' }, why: 'You named no length of candle, so it looks at the price once an hour.' },
  { key: 'size', is: { size: { percentOfMoney: '100' } }, why: 'You named no size, so each trade uses all the money there is.' },
];
/** What looks back many days is mostly about days: a 200 day average on candles of an hour would need 4,800 of them. */
const DAYS: (typeof USUAL)[number] = {
  key: 'interval',
  is: { interval: '1d' },
  why: 'You named no length of candle, and this is about whole days, so it looks at the price once a day.',
};
const missingFrom = (...said: readonly Settings[]) => USUAL.filter(({ key }) => said.every((s) => s[key] === undefined));

/** The page always has a coin beside the words, chosen or only looked at. Whoever writes a coin means that one, and is told so. */
const otherCoin = (text: Settings, form: Settings): Problem[] =>
  text.coin === undefined || form.coin === undefined || text.coin === form.coin
    ? []
    : [
        {
          line: null,
          text: '',
          why: `You wrote ${text.coin}, so this is about ${text.coin} and not about ${form.coin}, the coin beside your words.`,
        },
      ];
/** What the text says and what the form says, together. Where both speak they must agree. Only the coin is the one of the text. */
function settled(text: Settings, form: Settings): Settings {
  for (const key of KEYS) {
    if (key !== 'coin' && text[key] !== undefined && form[key] !== undefined && canonical(text[key]) !== canonical(form[key])) {
      const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));
      throw new Refusal(
        'lab.contradiction',
        `the ${NAMES[key]} is ${show(text[key])} in the text and ${show(form[key])} in the settings. Change one of them`,
      );
    }
  }
  const all = { ...form, ...text };
  const missing = NEEDED.filter(([key]) => all[key] === undefined).map(([, what]) => ({ line: null, text: '', why: `say ${what}` }));
  if (missing.length > 0)
    throw new Refusal('lab.incomplete', `something is missing, and the lab does not fill it in: ${missing.map((m) => m.why).join('; ')}`, {
      problems: missing,
    });
  return all;
}

function refuseFirst(problems: readonly Problem[]): void {
  const [first] = problems;
  if (first === undefined) return;
  const where = first.line === null ? '' : `line ${first.line}: `;
  throw new Refusal('lab.not_understood', `${where}${first.why}${first.text === '' ? '' : ` ("${first.text}")`}`, { problems });
}

/** From any way in to the strict format. Only checks and translates: nothing here runs a strategy. `listed`: the names of all markets there are. */
export function draftFrom(request: DraftRequest, listed: readonly string[] = []): Draft {
  try {
    const start = request.from === 'words' ? startIn(request.text, new CoinNames(listed)) : null;
    if (start === null) return translated(request, listed);
    const draft = translated({ ...request, text: start.rest }, listed);
    if (draft.startMoney !== undefined && draft.startMoney !== start.money)
      refuseFirst([{ line: null, text: start.said, why: 'you named two amounts to start with. Say the one you mean' }]);
    return { ...draft, startMoney: start.money };
  } catch (error) {
    // Thousands of brackets inside each other. Nobody writes that, so it is not worth a parser that can.
    if (error instanceof RangeError) throw new Refusal('lab.not_understood', 'this is nested too deeply');
    throw error;
  }
}

/** Longer than anybody says an idea. The reader of everyday talk is not tried on more. */
const MOST_TALK = 1_200;
/** What a second reader makes of the same words, one that knows how people talk. Null: it cannot read them either, or `why` it does not. */
function heard(
  text: string,
  form: Settings,
  listed: readonly string[],
):
  | { readonly said: Said }
  | { readonly why: string; readonly words: string; readonly doubts: boolean; readonly asks: boolean; readonly needsDays: boolean }
  | null {
  if (text.length > MOST_TALK) return null;
  const names = new CoinNames(listed);
  try {
    return { said: readTalk(text, form, names) };
  } catch (error) {
    if (error instanceof Unclear) {
      const [first = ''] = error.words.split('|');
      const bare = (words: string): string => words.replaceAll('coin_', '');
      const words = error.goesOn
        ? bare(unreadIn(wordsIn(first, names), 0, { text, names }))
        : asTheyWrote(bare(error.words).trim(), text, readsWith(names), (typed) => unmarked(plainText(typed, names)).trim());
      return {
        why: error.message,
        words,
        doubts: error instanceof Doubt,
        asks: error instanceof Asked || error.guess !== null,
        needsDays: error instanceof NeedsDays,
      };
    }
    throw error;
  }
}
/** What the first reader made of the words, seen from the outside: each guess in it, and whether it holds against them beside those. */
function heldTo(text: string, { rules, settings, notes }: FromWords, names: CoinNames): Held {
  const guesses: Unclear[] = [];
  if (rules === null || text.length > MOST_TALK) return { guesses, holds: true };
  const s = `${withCoins(plainText(text, names), names, [])} `;
  if (rules.enterShort !== undefined && rules.enterLong !== undefined && !/\bshort/.test(s)) return { guesses, holds: false };
  if (/\bdaily (?:candle|chart|coin|btc|eth|bitcoin|\uE000)|(?:\uE000|coin_)\w+ daily\b/.test(s) && settings.interval !== '1d')
    return { guesses, holds: false };
  try {
    heldAgainst(s, { rules, settings, notes: notes.map((n) => `${n.text} ${n.why}`), lacksFurthest: false }, (guess) =>
      guesses.push(guess),
    );
  } catch (error) {
    if (error instanceof Unclear) return { guesses, holds: false };
    throw error;
  }
  return { guesses, holds: true };
}
function isSound(text: string, read: FromWords, names: CoinNames): boolean {
  const { guesses, holds } = heldTo(text, read, names);
  return holds && guesses.length === 0;
}
/** Whether both readers understood the same: the same rules, and the same settings where one of them stands in the words. */
const isSame = (said: Said, read: FromWords, form: Settings): boolean => {
  const all = (settings: Settings, assumed?: Interval): string => {
    const { coin, interval = assumed, size, stopPercent, takeProfitPercent } = { ...form, ...settings };
    return JSON.stringify([coin, interval, size, stopPercent, takeProfitPercent]);
  };
  // Only the second one hears what the test begins with.
  if (said.startMoney !== undefined) return false;
  return JSON.stringify(said.rules) === JSON.stringify(read.rules) && all(said.settings, said.assumed) === all(read.settings, said.assumed);
};
const UNKNOWN = 'does not know these words';
const FINER = 'You named no length of candle, so it looks at the price as often as the times in your words need.';
const FURTHEST = `your stop is a line on the chart, and the lab looks at it each time a candle closes. Say also how far away it may be at most, as "at most 10% away": that stop is always there`;
/** The second reader's understanding as a draft, or what is still missing in it. */
function fromTalk(said: Said, form: Settings, name: string | undefined): Draft {
  if (said.lacksFurthest && form.stopPercent === undefined)
    throw new Refusal('lab.incomplete', FURTHEST, { problems: [{ line: null, text: '', why: FURTHEST }] });
  const usual = missingFrom(said.settings, form).map((u) => {
    if (u.key !== DAYS.key || said.assumed === '1h' || said.assumed === undefined) return u;
    return said.assumed === '1d' ? DAYS : { ...u, is: { interval: said.assumed }, why: FINER };
  });
  const settings = settled(said.settings, Object.assign({}, form, ...usual.map((u) => u.is)));
  return finish(strategyOf({ name: name ?? `${settings.coin} ${settings.interval} from words`, signal: said.rules, settings }), {
    notes: [
      ...otherCoin(said.settings, form),
      ...[...said.notes, ...usual.map(({ why }) => why)].map((why) => ({ line: null, text: '', why })),
    ],
    notNamed: usual.map((u) => u.key),
    startMoney: said.startMoney,
  });
}

/** The same for a person who waits for an answer: words the lab cannot read are no dead end, and beside the "no" stands what it can read near them. */
export function draftOrOffers(request: DraftRequest, listed: readonly string[]): Draft {
  try {
    const draft = draftFrom(request, listed);
    askWhichLine(request, listed);
    return draft;
  } catch (error) {
    if (error instanceof Refusal && error.message.includes(TWO_LINES)) throw error;
    // Where the stop is missing too, the line comes first: what is read back beside the question for the stop has to be what they mean.
    if (error instanceof Refusal && error.code === 'lab.incomplete') askWhichLine(request, listed);
    if (request.from === 'words' && error instanceof Refusal && /^lab\.(not_understood|incomplete|format_invalid)$/.test(error.code)) {
      const start = startIn(request.text, new CoinNames(listed));
      const asked = start === null ? request : { ...request, text: start.rest };
      const offers = withCoin(asked, listed, error) ?? withDays(asked, listed) ?? withStop(asked, listed) ?? offersNear(asked, listed);
      throw new Refusal(error.code, error.detail, {
        ...error.more,
        // What the test begins with was understood, so it stays in whatever is offered.
        offers: start === null ? offers : offers.map((offer) => ({ ...offer, text: `${start.said}. ${offer.text}` })),
      });
    }
    throw error;
  }
}

const near = (text: string, ...changed: string[]): Offer => ({ kind: 'almost', text, changed });
/** "Stop 10" beside a price is a price or a share of it: their own words, with the percent they may have left out. */
const BARE_STOP =
  /\b((?:stop(?:[- ]?loss)?|sl)(?: (?:at|is|of))*) (\d{1,2}(?:\.\d+)?)(?=\s*(?:[.,;!)](?!\d)|$|\band\b|\btp\b|\btake\b|\btarget\b))/i;
/** "Risk 2%" with nothing behind it is the stop, or what a trade may cost of the money. */
const BARE_RISK = /\brisk(?:ing)?(?: (?:is|of|only|max|just))* (\d+(?:\.\d+)?) ?%(?!\s*(?:of\b|per\b|each\b|every\b|a\b|on\b))/i;

/** "Buy near when ..." can be the coin: their own words with it marked as one, where the lab reads the rest. */
function withCoin(request: DraftRequest, listed: readonly string[], refused: Refusal): Offer[] | null {
  const [, coin = ''] = /If you mean the coin, write \$(\w+)/.exec(`${refused.message} ${refused.detail ?? ''}`) ?? [];
  if (coin === '') return null;
  const text = request.text.replace(new RegExp(`(?<![\\w$])${coin}\\b`, 'i'), () => `$${coin}`);
  if (text === request.text) return null;
  try {
    draftFrom({ ...request, text }, listed);
    return [near(text, `“${coin.toLowerCase()}” is taken as the coin ${coin}.`)];
  } catch (error) {
    if (error instanceof Refusal) return null;
    throw error;
  }
}
/** A length of candles as people write it: "1h", "15 min", "4 hour", "hourly". */
const SHORT_CANDLES = /\b(?:(?:1|5|15)[ -]?(?:m|mins?|minutes?)|[14][ -]?(?:h|hrs?|hours?)|hourly)\b/gi;
/** Where the candles they named are too short for what they say, their own words on candles of one day, if the lab reads those. */
function withDays(request: DraftRequest, listed: readonly string[]): Offer[] | null {
  // A length chosen beside the words stays chosen, and would speak against the one in the offer.
  if (request.settings?.interval !== undefined) return null;
  for (const { 0: said, index } of request.text.matchAll(SHORT_CANDLES)) {
    const text = `${request.text.slice(0, index)}1d${request.text.slice(index + said.length)}`;
    try {
      const { strategy, notNamed } = draftFrom({ ...request, text }, listed);
      // "Falls 2% in 1h" is part of the rule: there a day would be another idea, and it names no candles.
      if (strategy.interval === '1d' && !notNamed.includes('interval'))
        return [near(text, `You wrote “${said}”. Here it looks at the price once a day.`)];
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
    }
  }
  return null;
}
/** Where only the stop is missing or not clear, their own words with one, read again as they stand there. */
function withStop(request: DraftRequest, listed: readonly string[]): Offer[] | null {
  const form = request.settings ?? {};
  if (form.stopPercent !== undefined) return null;
  const isReadable = ({ text }: Offer): boolean => {
    try {
      draftFrom({ ...request, text }, listed);
      return true;
    } catch (error) {
      if (error instanceof Refusal) return false;
      throw error;
    }
  };
  const orNull = (offers: readonly Offer[]): Offer[] | null => {
    const read = offers.filter(isReadable);
    return read.length === 0 ? null : read;
  };
  const got = heard(request.text, form, listed);
  if (got === null || !('said' in got)) {
    const [, , n = ''] = BARE_STOP.exec(request.text) ?? [];
    if (n === '') return null;
    return orNull([near(request.text.replace(BARE_STOP, '$1 $2%'), `You did not say what the ${n} at your stop is. Here it is ${n}%.`)]);
  }
  if (got.said.settings.stopPercent !== undefined || (got.said.settings.coin === undefined && form.coin === undefined)) return null;
  const { lacksFurthest } = got.said;
  const wantsNone = /\b(?:no|without(?: an?| any)?) stop\b/i.test(request.text);
  const theirs = request.text
    .replace(
      /[,;(]?\s*\b(?:and |but |with )?(?:no|without(?: an?| any)?) stop(?:[- ]?loss)?(?:,? (?:or|and|no) (?:no )?(?:take[- ]?profit|target|tp))?\b\)?/gi,
      '',
    )
    .trim()
    .replace(/[\s,;:]+$/, '')
    .replace(/\s*\.(?:\s*\.)+$/, '.');
  const text = `${theirs}${/[.!?]$/.test(theirs) ? '' : '.'} ${lacksFurthest ? `At most ${FAR}% away.` : `Stop at ${STOP}%.`}`;
  const added = lacksFurthest
    ? FAR_ADDED
    : wantsNone
      ? `You want no stop, but the lab tests nothing without one. Here it is ${STOP}%.`
      : `The lab tests nothing without a stop. Here it is ${STOP}%.`;
  const [, risked = ''] = lacksFurthest || wantsNone ? [] : (BARE_RISK.exec(request.text) ?? []);
  if (risked === '') return orNull([near(text, added)]);
  return orNull([
    near(request.text.replace(BARE_RISK, 'stop $1%'), `“Risk ${risked}%” is taken as your stop: it gets out at ${risked}% against you.`),
    near(text, `“Risk ${risked}%” is taken as the share of all your money that one trade may lose.`, added),
  ]);
}
const TWO_LINES = 'you named two lines, and the way out could mean either. Say which';
const AVERAGE = String.raw`\d+[ -]?(?:(?:day|hour|week|candle|period|bar|d|h)s?[ -]?)?(?:sma|ema|wma|ma|moving average|simple average|exponential average|average)\b`;
const LINE_NAMED = new RegExp(
  String.raw`\b(above|over|below|under)\s+(?:both\s+)?(?:the\s+|its\s+)?(${AVERAGE})(?:\s+and\s+(?:the\s+)?(${AVERAGE}))?`,
  'gi',
);
/** "Sell when it closes below", "get out below it": which line isn't said. */
const BARE_WAY_OUT =
  /\b(?:sell|exit|close|cover|get out|leave)\b[^.;,]*?\b(above|over|below|under)\b(?: (?:it|that|that line|the line)\b)?(?=\s*(?:[.,;!)]|$|(?:and|with|or|stop)\b))/i;
const isUp = (way: string): boolean => /^(?:above|over)$/i.test(way);
/** How the price stands to a line is what tells two lines apart: "is above the 200 EMA and closes above the 20 EMA, sell when it closes below" is the 20. */
const howOf = (said: string, before: string): string =>
  /\bclos/i.test(said)
    ? 'closes'
    : /\b(?:cross|break|reclaim)/i.test(said)
      ? 'crosses'
      : /\b(?:is|are|stays?|trades?|while|price)\b/i.test(said)
        ? 'is'
        : before;
/** Where two lines are named in just the same way and the way out names neither, their own words with the one and with the other. */
function whichLine(request: DraftRequest, listed: readonly string[]): Offer[] {
  if (request.from !== 'words') return [];
  const { text } = request;
  const out = BARE_WAY_OUT.exec(text);
  if (out === null) return [];
  const lines: { readonly name: string; readonly up: boolean; readonly how: string }[] = [];
  let from = 0;
  for (const { 0: all, 1: way = '', 2: name = '', 3: other, index } of text.slice(0, out.index).matchAll(LINE_NAMED)) {
    const said = text.slice(from, index);
    from = index + all.length;
    // "Volume above its 20 day average" and "the 9 EMA above the 21 EMA" are no line that the price is held against.
    if (/\b(?:rsi|macd|volume|adx|atr|cci|mfi|sma|ema|wma|ma|average)\b/i.test(said)) continue;
    const how = howOf(said, lines.at(-1)?.how ?? 'is');
    for (const one of [name, other]) if (one !== undefined) lines.push({ name: one, up: isUp(way), how });
  }
  const last = lines.at(-1);
  const [way = ''] = out.slice(1);
  if (last === undefined || last.up === isUp(way)) return [];
  const meant = [...new Set(lines.filter((x) => x.up === last.up && x.how === last.how).map((x) => x.name.toLowerCase()))];
  if (meant.length < 2) return [];
  const end = out.index + out[0].length;
  const start = out.index + out[0].toLowerCase().lastIndexOf(way.toLowerCase());
  const offers = meant.map((name) => {
    const line = lines.find((x) => x.name.toLowerCase() === name)?.name ?? name;
    return near(`${text.slice(0, start)}${way} the ${line}${text.slice(end)}`, `It gets out ${way.toLowerCase()} the ${line}.`);
  });
  const isRead = (words: string, settings = request.settings): boolean => {
    try {
      draftFrom({ ...request, text: words, ...(settings && { settings }) }, listed);
      return true;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // A stop that nobody has named yet is asked for afterwards, and doesn't make their words unreadable.
      return error.code === 'lab.incomplete' && settings?.stopPercent === undefined && isRead(words, { ...settings, stopPercent: '5' });
    }
  };
  return offers.every(({ text: words }) => isRead(words)) ? offers : [];
}
function askWhichLine(request: DraftRequest, listed: readonly string[]): void {
  const offers = whichLine(request, listed);
  if (offers.length > 0)
    throw new Refusal('lab.not_understood', TWO_LINES, { problems: [{ line: null, text: '', why: TWO_LINES }], offers });
}
const FAR = '10';
const FAR_ADDED = `Your stop is looked at each time a candle closes. Between two closes the lab needs one in percent as well. Here it is ${FAR}%.`;

function offersNear(request: DraftRequest, listed: readonly string[]): ReturnType<typeof offersFor> {
  const form = request.settings ?? {};
  const names = new CoinNames(listed);
  const tryOut = (words: readonly Word[]): Tried => {
    const read = (usual: Settings): ReturnType<typeof readOnce> => readOnce(words, { ...usual, ...form }, names);
    const [first, byDay] = [read(need(USUAL[0]).is), (): ReturnType<typeof readOnce> => read(DAYS.is)];
    const days = first.needsDays && form.interval === undefined ? byDay() : null;
    const isByDay = days !== null && days.problems.length === 0;
    // Where days did not help, what stopped it then is what is really in the way.
    const got = days ?? first;
    if (got.problems.length > 0) return { stopped: got.stopped, why: got.problems[0]?.why ?? '' };
    const said = { ...form, ...got.settings };
    const isMissing: Record<Lacks, boolean> = {
      entry: got.rules === null || (got.rules.enterLong === undefined && got.rules.enterShort === undefined),
      coin: said.coin === undefined,
      stop: said.stopPercent === undefined,
    };
    const lacks = (['entry', 'coin', 'stop'] as const).filter((what) => isMissing[what]);
    if (lacks.length > 0) return { lacks };
    try {
      return {
        draft: fromRead(got, { form, isByDay }),
        // What refuses their words refuses an offer made of them too, unless it can say what it took them for.
        heldTo: (text) => {
          const [held, talk] = [heldTo(text, got, names), heard(text, form, listed)];
          return talk !== null && 'why' in talk && talk.doubts ? { ...held, holds: false } : held;
        },
      };
    } catch (error) {
      if (error instanceof Refusal) return null;
      throw error;
    }
  };
  return offersFor({ text: request.text, form, names, listed, tryOut });
}

/** From words that were read to a draft, with what people leave out filled in. */
function fromRead(
  read: FromWords,
  { form, isByDay, name }: { readonly form: Settings; readonly isByDay: boolean; readonly name?: string },
): Draft {
  if (read.rules === null) throw new Refusal('lab.incomplete', NO_ENTRY);
  const usual = missingFrom(read.settings, form).map((u) => (isByDay && u.key === DAYS.key ? DAYS : u));
  const settings = settled(read.settings, Object.assign({}, form, ...usual.map((u) => u.is)));
  return finish(strategyOf({ name: name ?? `${settings.coin} ${settings.interval} from words`, signal: read.rules, settings }), {
    notes: [...otherCoin(read.settings, form), ...read.notes, ...usual.map(({ why }) => ({ line: null, text: '', why }))],
    notNamed: usual.map((u) => u.key),
  });
}
const strategyOf = ({
  name,
  signal,
  settings,
}: {
  readonly name: string;
  readonly signal: unknown;
  readonly settings: Settings;
}): Strategy => {
  const { coin, interval, size, stopPercent, takeProfitPercent } = settings;
  return checkedStrategy({
    format: FORMAT,
    name,
    coin,
    interval,
    signal,
    size,
    stopPercent,
    ...(takeProfitPercent === undefined ? {} : { takeProfitPercent }),
  });
};

function translated(request: DraftRequest, listed: readonly string[]): Draft {
  const form = request.settings ?? {};
  let signal: unknown;
  let settings: Settings;
  let notes: Problem[] = [];
  let name = request.name;
  let startMoney: string | undefined;
  if (request.from === 'format') {
    let value: unknown;
    try {
      value = JSON.parse(request.text);
    } catch {
      throw new Refusal('lab.format_invalid', 'this is not JSON');
    }
    return finish(checkedStrategy(value), {});
  }
  if (request.from === 'words') {
    const tonight = hourTonight(request.text);
    if (tonight !== null) refuseFirst([{ line: null, text: tonight, why: WHICH_HOUR }]);
    const read = (usual: Settings): FromWords => readWords(request.text, { ...usual, ...form }, listed);
    const first = read(need(USUAL[0]).is);
    const byDay = first.needsDays && form.interval === undefined ? read(DAYS.is) : null;
    const isByDay = byDay !== null && byDay.problems.length === 0;
    // Where days did not help, what stopped it then is what is really in the way.
    const got = byDay ?? first;
    const talk = heard(request.text, form, listed);
    const isRead = got.problems.length === 0 && got.rules !== null && isSound(request.text, got, new CoinNames(listed));
    // The second one hears more of what people say, and refuses more of what is not clear. Where it reads something else, it counts.
    // So do its candles where nobody named any: a 200 day average is one of days, wherever in the sentence it stands.
    const isOnOther =
      talk !== null &&
      'said' in talk &&
      form.interval === undefined &&
      got.settings.interval === undefined &&
      (talk.said.assumed ?? '1h') !== '1h';
    if (talk !== null && 'said' in talk && (!isRead || isOnOther || !isSame(talk.said, got, form))) return fromTalk(talk.said, form, name);
    const hour = got.problems.length === 0 ? null : hourWithoutPlace(request.text);
    if (hour !== null) refuseFirst([{ line: null, text: hour, why: WHICH_HOUR }]);
    // What the words alone show to be unclear says more than where the first one stopped.
    const isBlank = got.problems.length > 0 && got.problems.every((p) => p.why.includes(UNKNOWN));
    if (
      talk !== null &&
      'why' in talk &&
      // Read to the end, with only one thing in it that can be meant in two ways: that question is nearer than where the other one stopped.
      (talk.asks ||
        // The other one stopped at the same words and knows less of why: "yesterday" on candles of an hour.
        (talk.needsDays && got.problems.length > 0) ||
        (talk.doubts && got.problems.length === 0) ||
        (isBlank && !talk.why.includes(UNKNOWN) && !talk.why.startsWith(NO_ENTRY)))
    )
      refuseFirst([{ line: null, text: talk.words, why: talk.why }]);
    // The first one read it, and what it read does not hold against the words.
    if (!isRead && got.problems.length === 0 && got.rules !== null)
      refuseFirst([
        {
          line: null,
          text: talk !== null && 'why' in talk ? talk.words : '',
          why: talk !== null && 'why' in talk ? talk.why : `the lab ${UNKNOWN} here`,
        },
      ]);
    // "Risk 2% per trade, target 2R" alone: what is missing is when to buy.
    if (
      talk !== null &&
      'why' in talk &&
      talk.why.startsWith(NO_ENTRY) &&
      got.problems.length > 0 &&
      got.problems.every((p) => /^risk/i.test(p.text))
    )
      refuseFirst([{ line: null, text: '', why: talk.why }]);
    refuseFirst(got.problems);
    return fromRead(got, { form, isByDay, name });
  }
  if (request.from === 'code') {
    signal = { kind: 'code', language: 'javascript', source: request.text.replaceAll('\r\n', '\n'), inputs: [] };
    settings = settled({}, form);
  } else {
    const read = readPine(request.text);
    refuseFirst(read.problems);
    if (read.rules === null) throw new Refusal('lab.incomplete', NO_ENTRY);
    signal = read.rules;
    settings = settled(read.settings, form);
    notes = [...read.notes];
    ({ startMoney } = read);
    if (name === undefined && typeof read.name === 'string') name = read.name;
  }
  name ??= `${settings.coin} ${settings.interval} from ${request.from}`;
  return finish(strategyOf({ name, signal, settings }), { notes, startMoney });
}

const finish = (
  strategy: Strategy,
  { notes = [], notNamed = [], startMoney }: { notes?: Problem[]; notNamed?: readonly NotNamed[]; startMoney?: string | undefined },
): Draft => ({
  strategy,
  readBack: readBack(strategy),
  notes,
  hash: strategyHash(strategy),
  notNamed,
  ...(startMoney === undefined ? {} : { startMoney }),
});
