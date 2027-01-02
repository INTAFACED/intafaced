/**
 * The chart of the phone, said in Search: "btc 15m", "add ema 200", "remove rsi". It does what the presses on a coin's page do, with the same names, and
 * what those don't have (a book, a layout, a drawing) stays on the desk. Nothing here reads a chart: the words alone say what is meant.
 */
import { someRead } from '../../base/known.ts';
import { shelf } from '../../base/command/markets.ts';
import { plain } from '../../base/command/plain.ts';
import { tradersWords } from '../../base/command/traders-words.ts';
import type { Market, MarketId, Plug } from '../../plug.ts';
import { known } from '../columns/trail.ts';
import type { Used } from '../desk/chart/studies.ts';
import { STEPS, isStep, readChoice, setChoice, type StudyStep } from './study-way.ts';

export interface ChartSaid {
  title: string;
  note: string;
  market: MarketId;
  /** Why it changes nothing. */
  off?: string;
  keep(): void;
}
const STUDY: Readonly<Record<string, readonly [id: string, short: string, first: number]>> = {
  ema: ['ema', 'EMA', 21],
  'exponential moving average': ['ema', 'EMA', 21],
  sma: ['sma', 'MA', 20],
  ma: ['sma', 'MA', 20],
  'moving average': ['sma', 'MA', 20],
  rsi: ['rsi', 'RSI', 14],
  'relative strength': ['rsi', 'RSI', 14],
  vwap: ['vwap', 'VWAP', 1],
};
const NAMES = Object.keys(STUDY)
    .sort((a, b) => b.length - a.length)
    .join('|'),
  MANY = String.raw`\d{1,4}(?:[ ,/]+(?:and )?\d{1,4}){0,4}`,
  ONE = new RegExp(
    `^(?:(add|show|put|plot|turn on|use|remove|hide|take off|turn off|drop|clear)(?: me)?(?: an?| the| my)? )?(?:(${NAMES})s?(?: (${MANY}))?|(${MANY})(?: day| period)? (${NAMES})s?)(?: (off))?(?: (?:on|to|from|for|of)(?: the| my)? (.+?))?(?: charts?)?$`,
  ),
  SESSIONS =
    /^(?:(add|show|turn on|remove|hide|take off|turn off) )?(?:the )?(?:volume (?:by|per|of each) session|session volume(?: profiles?)?|volume profiles?(?: (?:by|per) session)?)(?: on (?:the |my )?chart)?$/,
  VOLUME = /^(add|show|turn on|remove|hide|take off|turn off)(?: the)? volume(?: (?:bars|on (?:the |my )?chart))?$/,
  OFF = /^(?:remove|hide|take off|turn off|drop|clear)$/,
  STEP = /^(?:(.{1,24}?) )??(\d{1,2}[mhd])(?: (?:charts?|candles))?(?: (?:(?:of|on|for) )?(.{1,24}))?$/;

/** The market of a coin that is named, the future before its spot, and ours before one of another place. */
function marketOf(plug: Plug, word: string): Market | null {
  const all = shelf(known(plug.markets.read()) ?? []),
    key = plain(word).replaceAll(' ', ''),
    hits = all.calls.get(key) ?? all.said.get(key) ?? [];
  return hits.find((m) => m.kind === 'perp' && !m.id.includes(':')) ?? hits[0] ?? null;
}
/** Where a chart is meant without a name: the coin in front, their first trade, or the market everybody begins with. */
function usual(plug: Plug, here: MarketId | null): Market | null {
  const all = someRead(plug.markets.read()),
    find = (id: MarketId | null | undefined): Market | undefined => (id ? all.find((m) => m.id === id) : undefined);
  return find(here) ?? find(known(plug.positions.read())?.[0]?.market) ?? marketOf(plug, 'btc');
}
const nameOf = (step: StudyStep): string => STEPS.find(([k]) => k === step)![1];
const called = (id: string, short: string, n: number): string => (id === 'vwap' ? short : `${short} ${n}`);

export function chartSaid(plug: Plug, here: MarketId | null, text: string): ChartSaid | null {
  const t = tradersWords(text)
      .trim()
      .toLowerCase()
      .replace(/[?!.]+$/, '')
      .replace(/\s+/g, ' '),
    now = readChoice(plug);
  const step = STEP.exec(t);
  if (step) {
    const to = step[2]!,
      name = step[1] ?? step[3],
      m = name ? marketOf(plug, name) : usual(plug, here);
    return isStep(to) && m && !(step[1] && step[3])
      ? {
          title: `${m.name ?? m.base}, candles of ${nameOf(to)}`,
          note: 'Opens its chart',
          market: m.id,
          keep: () => setChoice(plug, { step: to }),
        }
      : null;
  }
  const at = now.step ?? '15m',
    says = (m: Market): string => `On ${m.name ?? m.base}, candles of ${nameOf(at)}`;
  const sessions = SESSIONS.exec(t);
  if (sessions) {
    const m = usual(plug, here),
      on = !OFF.test(sessions[1] ?? '');
    return m
      ? {
          title: on ? 'Show the volume by session' : 'Hide the volume by session',
          note: says(m),
          market: m.id,
          keep: () => setChoice(plug, { step: at, sessions: on }),
        }
      : null;
  }
  const volume = VOLUME.exec(t);
  if (volume) {
    const m = usual(plug, here),
      on = !OFF.test(volume[1]!);
    return m
      ? {
          title: on ? 'Show the volume' : 'Hide the volume',
          note: says(m),
          market: m.id,
          keep: () => setChoice(plug, { step: at, volume: on }),
        }
      : null;
  }
  const hit = ONE.exec(t),
    study = hit && STUDY[hit[2] ?? hit[5]!];
  if (!hit || !study) return null;
  const [id, short, first] = study,
    numbers = (hit[3] ?? hit[4] ?? '').match(/\d+/g)?.map(Number) ?? [],
    // "Add ema 20 50 200" are three lines. The others have one length each.
    many = id === 'ema' || id === 'sma' ? numbers : numbers.slice(0, 1);
  if (numbers.length > many.length || numbers.some((n) => n < 1 || n > (id === 'vwap' ? 30 : 1000))) return null;
  const where = hit[7]?.replace(/^(?:charts?|it)$/, ''),
    m = where ? marketOf(plug, where) : usual(plug, here);
  if (!m) return null;
  const drops = !!hit[6] || OFF.test(hit[1] ?? ''),
    lengths = many.length ? many : [first],
    names = lengths.map((n) => called(id, short, n)).join(', '),
    is = (u: Used, n: number): boolean => u.id === id && u.p.join() === String(n),
    put = (studies: readonly Used[], more: Partial<{ step: StudyStep }> = {}): void =>
      setChoice(plug, { ...more, studies, strips: now.strips + strips(studies) - strips(now.studies) });
  if (drops) {
    const gone = (u: Used): boolean => (many.length ? many.some((n) => is(u, n)) : u.id === id),
      what = many.length ? names : short;
    return {
      title: `Take off ${what}`,
      note: says(m),
      market: m.id,
      ...(now.studies.some(gone) ? {} : { off: `${what} isn’t on your chart.` }),
      keep: () => put(now.studies.filter((u) => !gone(u))),
    };
  }
  const fresh = lengths.filter((n) => !now.studies.some((u) => is(u, n)));
  return {
    title: `Add ${names}`,
    note: says(m),
    market: m.id,
    keep: () => put([...now.studies, ...fresh.map((n) => ({ key: `said-${id}-${n}`, id, p: [n] }))], { step: at }),
  };
}
/** Of what can be said here only this one has a strip of its own. */
const strips = (all: readonly Used[]): number => all.filter((u) => u.id === 'rsi').length;
