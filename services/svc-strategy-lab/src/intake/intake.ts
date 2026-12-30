import { FORMAT, type DraftRequest, type NotNamed, type Problem, type Settings, type Strategy } from '@intafaced/strategy-lab-contract';
import { canonical, checkedStrategy, strategyHash } from '../format/check.js';
import { readBack } from '../format/read-back.js';
import { need } from '../fx.js';
import { Refusal } from '../refusal.js';
import { readPine } from './pine.js';
import { CoinNames } from './coins.js';
import { offersFor, type Lacks, type Tried } from './offers.js';
import { readOnce, readWords, type FromWords, type Word } from './words.js';

export interface Draft {
  readonly strategy: Strategy;
  readonly readBack: string[];
  readonly notes: Problem[];
  readonly hash: string;
  /** What the person never said and the lab filled in. */
  readonly notNamed: readonly NotNamed[];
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
    return translated(request, listed);
  } catch (error) {
    // Thousands of brackets inside each other. Nobody writes that, so it is not worth a parser that can.
    if (error instanceof RangeError) throw new Refusal('lab.not_understood', 'this is nested too deeply');
    throw error;
  }
}

/** The same for a person who waits for an answer: words the lab cannot read are no dead end, and beside the "no" stands what it can read near them. */
export function draftOrOffers(request: DraftRequest, listed: readonly string[]): Draft {
  try {
    return draftFrom(request, listed);
  } catch (error) {
    if (request.from === 'words' && error instanceof Refusal && /^lab\.(not_understood|incomplete|format_invalid)$/.test(error.code))
      throw new Refusal(error.code, error.detail, { ...error.more, offers: offersNear(request, listed) });
    throw error;
  }
}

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
      return { draft: fromRead(got, { form, isByDay }) };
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
  if (read.rules === null)
    throw new Refusal('lab.incomplete', 'it does not say when to buy or to sell short, as "buy when the 20 EMA crosses above the 50 EMA"');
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
    const read = (usual: Settings): FromWords => readWords(request.text, { ...usual, ...form }, listed);
    const first = read(need(USUAL[0]).is);
    const byDay = first.needsDays && form.interval === undefined ? read(DAYS.is) : null;
    const isByDay = byDay !== null && byDay.problems.length === 0;
    // Where days did not help, what stopped it then is what is really in the way.
    const got = byDay ?? first;
    refuseFirst(got.problems);
    return fromRead(got, { form, isByDay, name });
  }
  if (request.from === 'code') {
    signal = { kind: 'code', language: 'javascript', source: request.text.replaceAll('\r\n', '\n'), inputs: [] };
    settings = settled({}, form);
  } else {
    const read = readPine(request.text);
    refuseFirst(read.problems);
    if (read.rules === null)
      throw new Refusal(
        'lab.incomplete',
        'it does not say when to buy or to sell short, as "buy when the 20 EMA crosses above the 50 EMA"',
      );
    signal = read.rules;
    settings = settled(read.settings, form);
    notes = [...read.notes];
    if (name === undefined && typeof read.name === 'string') name = read.name;
  }
  name ??= `${settings.coin} ${settings.interval} from ${request.from}`;
  return finish(strategyOf({ name, signal, settings }), { notes });
}

const finish = (strategy: Strategy, { notes = [], notNamed = [] }: { notes?: Problem[]; notNamed?: readonly NotNamed[] }): Draft => ({
  strategy,
  readBack: readBack(strategy),
  notes,
  hash: strategyHash(strategy),
  notNamed,
});
