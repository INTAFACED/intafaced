/**
 * "if btc closes the hour below 44k, close half" and "close half btc if it closes the hour below 44k". The condition is read here, what
 * to do then by the reader of every other line, at the price it waits for. A line with "if" or "when" in it never means "now".
 */
import { WAIT_FRAME_MS, WAIT_LONGEST_MS, type WaitFrame } from '@intafaced/contracts/alert-wait';
import { hundredths } from '../../base/cents.ts';
import { plainly } from '../../base/command/number-read';
import type { Dec, Draft, Market, MarketId, Preview, Said, Time } from '../../plug';
import { readCondition, whenOfWatch, type Found } from '../../base/conditions';
import type { Away, WaitAsk, WaitLook, When } from '../../plug/waits';
import { ordinary } from '../../base/command/ordinary';
import { called, names, say } from '../say/reader';
import { WATCH_FRAME_MS, type Watch } from '@intafaced/contracts/alert-watch';
import { ONE, abs, div, mul, num, parse, posOf, text, toStep, usd, ZERO, type Amount, type Look, type Mine } from '../say/seen';
import { coinOf } from '../orders/words';
import { happensAt } from './happens';
import { actWords, waitsFor } from './words';

/** When the candle of now ends. */
export const endOf = (step: WaitFrame, now: Time): Time => (Math.floor(now / WAIT_FRAME_MS[step]) + 1) * WAIT_FRAME_MS[step];

export interface Reads {
  readonly mine: Mine;
  readonly look: Look;
  readonly all: readonly Market[];
  readonly now: Time;
  /** What a draft would do at this price, by the rules of its review. */
  readonly at: (draft: Draft, market: MarketId, price: string) => Preview;
}

/** The market with one price changed. */
export const shifted = (look: Look, id: MarketId, price: Amount, preview?: Look['preview']): Look => ({
  ...(preview ? { preview } : {}),
  market: look.market,
  mark: (one) => (one === id ? price : look.mark(one)),
  best: (one) => (one === id ? { bid: price, ask: price } : look.best(one)),
});

const NO_PRICE = 'Name the price of the order, or leave it out: then it goes at the market.',
  NO_STOP = 'Enter a stop price. The market price at that time isn’t known.';

/** How far two shares of a price may lie apart because both stand on the steps of their market, in percent. */
const STEPS = ONE / 20n;

/**
 * What to do then, read by the reader of every other line. Only futures can wait, so "buy eth" that could mean two markets means the one that can:
 * nobody is asked a question with one answer.
 */
function readAct(all: readonly Market[], read: (of: readonly Market[]) => Said): { said: Said; all: readonly Market[] } {
  const said = read(all),
    fine = ({ draft, problems }: Said): boolean => draft !== null && !problems.some((one) => one.weight === 'stops');
  if (fine(said)) return { said, all };
  const futures = all.filter((one) => one.kind === 'perp'),
    again = read(futures);
  return fine(again) ? { said: again, all: futures } : { said, all };
}

/** The market an order is for. Not always the one it waits for: "if btc falls below 60k, buy eth". */
const aimOf = (d: Draft, look: Look, m: Market): Market => ('market' in d && d.market ? look.market(d.market) : null) ?? m;

/**
 * What was said as a distance, by the same words read at another price of the order's own market: whatever moves along. Nobody knows that price
 * at the moment it happens, so the distance is kept and the price worked out then.
 */
function distances(d: Draft, mark: Amount, read: (price: Amount) => Said, m: Market): { away: Away } | { problem: string } {
  const at = (draft: Draft | null, one: 'stop' | 'target' | 'price'): Dec | undefined => {
      const said: unknown = Object.entries(draft ?? {}).find(([name]) => name === one)?.[1];
      return typeof said === 'string' && said !== 'none' && said !== 'keep' && said !== 'entry' ? said : undefined;
    },
    there = toStep(m, mark + mark / 20n),
    other = read(there).draft,
    moves = (one: 'stop' | 'target' | 'price'): boolean => at(d, one) !== undefined && at(d, one) !== at(other, one),
    share = (dec: Dec, of: Amount): Amount => div(abs(parse(dec) - of), of) * 100n;
  if (moves('price')) return { problem: NO_PRICE };
  let away: Away = {};
  for (const one of ['stop', 'target'] as const) {
    if (!moves(one)) continue;
    if (d.do !== 'open') return { problem: NO_STOP };
    const [here, then] = [at(d, one)!, at(other, one)],
      far = share(here, mark);
    // "Target 2r" beside a stop at a price, or "stop 50 below", is another share of every price: nobody can say today which one it will be.
    if (then === undefined || abs(far - share(then, there)) > STEPS) return { problem: `Say the ${one} as a price or in percent.` };
    away = { ...away, [one]: hundredths(text(far), 'half-up') };
  }
  return { away };
}

/** "Limit 1% below", "limit 50 under": how far from a price, where the price itself has to stand. */
const LIMIT_AWAY =
  /\blimit\s+(?:at\s+|of\s+)?\$?\d[\d.,]*k?\s*(?:%|percent|(?:dollars?\s+|usdc?\s+)?(?:below|beneath|under|above|over|away|from|lower|higher)\b)/i;
const IF = '(?:if|when|once|whenever|as soon as)';
const TELL = /^(?:then\s+)?(?:please\s+)?(?:tell|alert|notify|ping|warn|remind|wake|let)\b[^,]*$/i;
/** The one number of a condition, or null. `far`: "5 %", away from now. */
interface Read {
  market: Market | null;
  step: WaitFrame | null;
  way: 'up' | 'down' | null;
  closes: boolean;
  price: Amount | null;
  far: boolean;
  /** Where the number starts, and how it was said: "drops by 25" is an amount, "drops to 25" a price, "drops 25" could be both. */
  at: number;
  said: 'by' | 'to' | 'bare' | null;
  strange: string[];
  other: string | null;
  not: boolean;
  it: boolean;
  end: number;
  done: boolean;
}

const DOWN = /^(?:below|under|beneath|down|falls?|falling|drops?|dropping|dips?|sinks?|loses?|lower|<)$/,
  UP = /^(?:above|over|up|rises?|rising|climbs?|reclaims?|gains?|jumps?|higher|>)$/;
/** Words of a move. A number right behind one says how far it moves, or where to. */
const MOVES = /^(?:down|falls?|falling|drops?|dropping|dips?|sinks?|loses?|lower|up|rises?|rising|climbs?|gains?|jumps?|higher|moves)$/;
const CLOSES = /^(?:close|closes|closed|closing|ends|finishes|settles)$/;
const SMALL =
  /^(?:the|a|an|price|mark|candle|bar|close|chart|at|to|on|in|for|by|of|through|past|is|it|its|goes|gets|moves|trades|reaches|reach|hits?|touch|touches|crosses|cross|crossing|breaks?|back|than|its|’s|'s|and|stays|as|soon|again|with|from|here|ever|=|@)$/;
const COUNTED: Readonly<Record<string, number>> = { five: 5, fifteen: 15, one: 1, four: 4 };
/** The candles our service follows. */
const MINUTES: Readonly<Record<number, WaitFrame>> = { 60: '1h', 240: '4h', 1440: '1d' };
/** "the hour", "1h", "4 hours", "the day". Null: no length stands here. A `step` of null: one that nobody follows. */
function lengthAt(rest: string): { step: WaitFrame | null; long: number; said: string } | null {
  const one = /^(hourly|hour|hr|daily|day|h1|h4|d1|m5|m15)\b/i.exec(rest);
  if (one) {
    const w = one[1]!.toLowerCase();
    return {
      step: w === 'h4' ? '4h' : w.startsWith('m') ? null : w.startsWith('d') ? '1d' : '1h',
      long: one[0].length,
      said: one[0],
    };
  }
  const x = /^(\d{1,4}|five|fifteen|one|four)\s?-?\s?(minutes?|mins?|m|hours?|hourly|hrs?|h|days?|daily|d|weeks?|w)(?![a-z0-9])/i.exec(
    rest,
  );
  if (!x) return null;
  const k = COUNTED[x[1]!.toLowerCase()] ?? Number(x[1]),
    u = x[2]!.toLowerCase()[0]!,
    step = MINUTES[k * (u === 'm' ? 1 : u === 'h' ? 60 : u === 'd' ? 1440 : 10_080)] ?? null;
  return { step, long: x[0].length, said: x[0] };
}
const PRICE =
  /^\$?(0,\d+|[1-9]\d{0,2}(?:,\d{3})+(?!\d)(?:\.\d+)?|[1-9]\d{0,2}(?:\.\d{3})+,\d+(?!\d)|\d+,\d{1,2}(?!\d)|\d+(?:\.\d+)?|\.\d+)(k(?![a-z]))?\s?(%|percent\b)?(?![\w])/i;

/** Reads a condition from its first word on, and stops where it is complete. */
function condition(line: string, from: number, all: readonly Market[], pick: (ms: readonly Market[]) => Market): Read {
  const book = names(all),
    r: Read = {
      market: null,
      step: null,
      way: null,
      closes: false,
      price: null,
      far: false,
      at: 0,
      said: null,
      strange: [],
      other: null,
      not: false,
      it: false,
      end: line.length,
      done: false,
    };
  let i = from;
  const length = (): boolean => {
    const l = lengthAt(line.slice(i));
    if (!l) return false;
    if (l.step) r.step = l.step;
    else r.other = l.said;
    i += l.long;
    return true;
  };
  while (i < line.length) {
    const c = line[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[,;:]/.test(c)) {
      if (r.price !== null || r.market) break;
      i++;
      continue;
    }
    const rest = line.slice(i);
    if (r.price !== null) {
      // "below 44k on the hour", "below 44k on the 4h close": the length may stand behind the price.
      const tail = /^(?:(?:on|at|in|for|by)\s+)?(?:(?:the|a|an)\s+)?/i.exec(rest)![0],
        l = lengthAt(rest.slice(tail.length));
      if (!r.step && l && !l.said.match(/^\d+$/)) {
        i += tail.length;
        length();
        const more = /^(?:\s+(?:candle|close|bar|chart))+/i.exec(line.slice(i));
        if (more) {
          i += more[0].length;
          if (/close/i.test(more[0])) r.closes = true;
        }
        continue;
      }
      break;
    }
    if (length()) continue;
    const p = PRICE.exec(rest);
    if (p) {
      r.price = parse(plainly(p[1]!)) * (p[2] ? 1000n : 1n);
      r.far = !!p[3];
      r.at = i;
      i += p[0].length;
      continue;
    }
    const w = /^[^\s,;]+/.exec(rest)![0],
      low = w.toLowerCase().replace(/[.:]+$/, '');
    if (/^then$/.test(low)) break;
    i += w.length;
    if (/^(?:not|never|don.?t|doesn.?t|won.?t|no|or|unless)$/.test(low)) {
      r.not = true;
      continue;
    }
    if (low === 'by') r.said = 'by';
    else if (MOVES.test(low)) r.said = 'bare';
    else if (/^(?:to|at|below|under|beneath|above|over|through|past|hits?|reach|reaches|touch|touches|cross|crosses|<|>|=|@)$/.test(low))
      r.said = 'to';
    if (CLOSES.test(low)) {
      r.closes = true;
      continue;
    }
    if (DOWN.test(low)) {
      r.way = 'down';
      continue;
    }
    if (UP.test(low)) {
      r.way = 'up';
      continue;
    }
    if (low === 'it' || low === 'its') {
      r.it = true;
      continue;
    }
    const ms = SMALL.test(low) ? undefined : called(low.replace(/^[$#]/, '').replace(/['’]s$/, ''), book);
    if (ms?.length && !r.market) {
      r.market = pick(ms);
      continue;
    }
    if (!SMALL.test(low)) r.strange.push(w);
  }
  r.end = i;
  r.done = r.price !== null;
  return r;
}

const EMPTY = { ask: null, does: null, effect: '', leaves: false, warns: null, when: null, closes: null } as const;

/** Null: this is no waiting order, and something else may read it. */
export function readWait({ mine: s, look, all, now, at: doesAt }: Reads, line: string, here: MarketId | null): WaitLook | null {
  // "Put 200 on eth going up and get me out if it drops 3 percent" opens a trade now, and its "if" is the stop. Nothing that is open is closed by it.
  if (ordinary(line, (w) => Boolean(called(w, names(all))?.length))) return null;
  const lead = new RegExp(`^\\s*(${IF})\\s+`, 'i').exec(line),
    until: Time = now + WAIT_LONGEST_MS;
  const pick = (ms: readonly Market[]): Market =>
    ms.find((m) => posOf(s, m.id)) ??
    ms.find((m) => m.id === here) ??
    ms.find((m) => m.kind === 'perp' && !m.id.includes(':')) ??
    ms.find((m) => m.kind === 'perp') ??
    ms[0]!;
  const marketOf = (book: ReturnType<typeof names>) => (word: string) => {
    const ms = called(word, book);
    return ms?.length ? pick(ms) : null;
  };
  // An indicator, funding or open interest: that is no one price, and is read by its own reader.
  const starts = lead?.[0].length ?? new RegExp(`^(.*\\S)\\s+${IF}\\s+(?=\\S)`, 'i').exec(line)?.[0].length;
  const found = starts === undefined || /^\s*what\b/i.test(line) ? null : readCondition(line, starts, marketOf(names(all)));
  if (found && starts !== undefined)
    return onWatch({ mine: s, look, all, now, at: doesAt }, line, here, found, { starts, lead: !!lead }, pick);
  let r: Read,
    act: string,
    front = '',
    back = '';
  if (lead) {
    r = condition(line, lead[0].length, all, pick);
    const skip = /^[\s,;:.→-]*(?:then\b[\s,]*)?/i.exec(line.slice(r.end))![0].length;
    front = line.slice(0, r.end + skip);
    act = line.slice(r.end + skip).trim();
  } else {
    const open = new RegExp(`^(.*\\S)\\s+${IF}\\s*$`, 'i').exec(line);
    if (open) {
      // "close half btc if": the beginning of one. What it is about says the market.
      const x = say(s, look, all, open[1]!, here),
        id = (x.draft && 'market' in x.draft && x.draft.market) || null,
        m = id ? look.market(id) : null,
        mark = id ? look.mark(id) : null;
      if (!m || mark === null) return null;
      return {
        ...EMPTY,
        words: line.trim(),
        act: open[1]!,
        market: m.id,
        problem: 'If what?',
        next: [
          `${line.trim()} it closes the hour below ${plain(near(m, mark, false))}`,
          `${line.trim()} it falls to ${plain(near(m, mark, false))}`,
          `${line.trim()} it rises to ${plain(near(m, mark, true))}`,
        ],
        until,
      };
    }
    const at = new RegExp(`^(.*\\S)\\s+${IF}\\s+(?=\\S)`, 'i').exec(line);
    if (!at || /^\s*what\b/i.test(line)) return null;
    act = at[1]!.replace(/[,;]+$/, '').trim();
    back = ` ${line.slice(at[1]!.length).trim()}`;
    r = condition(line, at[0].length, all, pick);
    if (r.price === null && !r.closes && !r.market && !r.it) return null;
    if (line.slice(r.end).trim()) r.strange.push(line.slice(r.end).trim());
  }
  const said = line.trim(),
    tell = TELL.test(act),
    next: string[] = [];
  const stop = (problem: string, ...more: string[]): WaitLook => ({
    ...EMPTY,
    words: said,
    act,
    market: r.market?.id ?? null,
    problem,
    next: [...new Set([...more, ...next])].slice(0, 4),
    until,
  });
  const mine = s.pos.map((p) => p.market);
  // The market may stand only in what to do.
  if (!r.market && !lead) {
    const x = say(s, look, all, act, here).parts.find((p) => p.means && called(p.text.toLowerCase(), names(all)));
    const ms = x && called(x.text.toLowerCase(), names(all));
    if (ms?.length) r.market = pick(ms);
  }
  if (r.not) return stop('Only one plain “if”. Leave out “not” and “or”.');
  if (lead && !r.market && !r.strange.length && r.price === null) {
    // The price of an open trade can still be on its way, as on a page just opened.
    const id = [here, ...mine].find((one) => one && look.mark(one) !== null),
      m = id ? look.market(id) : null,
      other = ['ETH-PERP', 'BTC-PERP', 'SOL-PERP']
        .filter((x) => x !== id)
        .map((x) => look.market(x))
        .find((x) => x && look.mark(x.id) !== null);
    const one = (x: Market, up: boolean): string => plain(near(x, look.mark(x.id)!, up)),
      base = (x: Market): string => x.base.toLowerCase();
    return stop(
      'If what?',
      ...(m ? [`if ${base(m)} closes the hour below ${one(m, false)}, ${posOf(s, m.id) ? 'close half' : 'buy $500 stop 2%'}`] : []),
      ...(other ? [`if ${base(other)} crosses ${one(other, true)}, buy $500 stop 2%`] : []),
      ...(m ? [`if ${base(m)} rises to ${one(m, true)}, ${posOf(s, m.id) ? `${base(m)} stop to entry` : 'tell me'}`] : []),
    );
  }
  if (r.strange.length) {
    // The last word is still being typed.
    const bit = r.strange.at(-1)!,
      open = lead && line.endsWith(bit) && r.strange.length === 1;
    if (!r.market && r.price === null && !r.closes && !open) return null;
    if (open) {
      const words = r.market
        ? ['closes the hour below ', 'crosses ', 'falls to ', 'rises to ']
        : [...new Set([...mine, ...s.watch])].map((x) => `${coinOf(x).toLowerCase()} `);
      for (const w of words) if (w.startsWith(bit.toLowerCase())) next.push(line.slice(0, line.length - bit.length) + w);
      if (!next.length && !r.market && !r.closes) return null;
      return stop(next.length ? 'Go on typing.' : `I don’t know “${bit}”.`);
    }
    return stop(`I don’t know “${r.strange.join(' ')}”.`);
  }
  const m = r.market ?? (here && (r.it || r.closes || r.price !== null) ? look.market(here) : null);
  if (!m) return lead ? stop('Which market?') : null;
  const mark = look.mark(m.id),
    base = m.base.toLowerCase();
  if (mark === null) return stop(`No price for ${m.base} yet.`);
  if (r.other) return stop(`It can wait for a candle of 1h, 4h or 1d, and not of ${r.other}.`);
  if (r.price === null) {
    const start = line.trimEnd(),
      low = plain(near(m, mark, false)),
      high = plain(near(m, mark, true));
    if (r.closes || r.step)
      return stop(
        r.step || !r.closes ? 'Above or below which price?' : 'Which candle, and which price?',
        ...(r.way
          ? [`${start} ${r.way === 'up' ? high : low}`]
          : r.step
            ? [`${start} below ${low}`, `${start} above ${high}`]
            : [`${start} the hour below ${low}`, `${start} the day above ${high}`]),
      );
    return stop(
      'At which price?',
      ...(r.way
        ? [`${start} ${r.way === 'up' ? high : low}`]
        : [`${start} closes the hour below ${low}`, `${start} crosses ${high}`, `${start} falls to ${low}`]),
    );
  }
  if (r.far && r.way === null) return stop('Up or down?');
  if (r.far && r.price >= 100n * ONE && r.way === 'down') return stop('That far the price can’t fall.');
  // "drops 1000" with a price of 46,000 is an amount, "drops 44000" a price. Between the two nobody can tell, so the person says it.
  const loose = r.said === 'bare' && !r.far && !r.closes && !r.step;
  if (loose && r.price * 4n > mark && r.price * 4n < mark * 3n) {
    const [head, tail] = [line.slice(0, r.at), line.slice(r.at)];
    return stop(`To ${num(r.price)}, or by ${num(r.price)}?`, `${head}by ${tail}`, `${head}to ${tail}`);
  }
  const by = !r.far && (r.said === 'by' || (loose && r.price * 4n <= mark));
  if (by && r.way === null) return stop('Up or down?');
  if (by && r.way === 'down' && r.price >= mark) return stop('That far the price can’t fall.');
  const away = r.far ? mul(mark, r.price / 100n) : by ? r.price : null;
  const price = toStep(m, away === null ? r.price : mark + (r.way === 'up' ? away : -away));
  if (price <= 0n) return stop('Zero is no price.');
  if (price * 3n < mark || price > mark * 3n) return stop(`${num(price)} is far from the price of ${num(mark)}. Check it.`);
  const closes = r.closes || r.step !== null;
  if (closes && !r.step) {
    const cut = /\bclos(?:es?|ed|ing)\b/i.exec(line.slice(lead ? 0 : line.length - back.length)),
      at = cut ? cut.index + cut[0].length + (lead ? 0 : line.length - back.length) : line.length;
    return stop('Which candle?', ...['the hour', '4 hours', 'the day'].map((x) => `${line.slice(0, at)} ${x}${line.slice(at)}`));
  }
  if (closes && r.way === null) return stop('Above or below?');
  if (r.way === 'down' && !closes && price >= mark) return stop(`${m.base} is below ${num(price)} already.`);
  if (r.way === 'up' && !closes && price <= mark) return stop(`${m.base} is above ${num(price)} already.`);
  if (!closes && price === mark) return stop(`${m.base} is there now.`);
  const way = r.way ?? (price > mark ? 'up' : 'down'),
    when: When = closes ? { is: 'close', step: r.step!, way, price: text(price) } : { is: 'touch', way, price: text(price) };
  const words = waitsFor(m.id, when),
    ends = closes ? endOf(r.step!, now) : null,
    p = posOf(s, m.id);
  const sofar = { ...EMPTY, words, act, market: m.id, when, until, closes: ends };
  const whole = (then: string): string => (lead ? `${front.replace(/[\s,;:]+$/, '')}, ${then}` : `${then}${back}`);
  if (!act)
    return {
      ...sofar,
      problem: 'What then?',
      next: [...(p ? [whole('close half'), whole(`close ${base}`)] : [whole('buy $500 stop 2%')]), whole('tell me')],
    };
  // A price alone is what the alerts are for.
  if (tell)
    return !closes && !lead
      ? null
      : { ...sofar, act: 'tell me', ask: { line: said, market: m.id, when, draft: null }, effect: '', problem: null, next: [] };
  if (new RegExp(`\\b(?:${IF})\\b`, 'i').test(act)) return { ...sofar, problem: 'One “if” in a line.', next: [] };
  const there = happensAt(when, mark);
  const { said: x, all: among } = readAct(all, (of) =>
      say(
        s,
        shifted(look, m!.id, there, (draft) => doesAt(draft, m!.id, text(there))),
        of,
        act,
        m!.id,
      ),
    ),
    wrong = x.problems.find((y) => y.weight === 'stops'),
    d = x.draft;
  const typing = (wrong?.words ?? '').startsWith('What about '),
    on = x.next
      .filter((y) => !typing || (y.toLowerCase().startsWith(act.toLowerCase()) && !y.toLowerCase().startsWith(`${act.toLowerCase()} `)))
      .map((y) => whole(y));
  // "buy 500 stop 2%" against a position of the other side: without its exits it makes that one smaller.
  const bare = act.replace(/[\s,]*\b(?:with\s+(?:a\s+)?)?(?:stop|sl|target|tp)\b\s*(?:at|to)?\s*[$\d.,]+\s*(?:%|k|r)?/gi, '').trim();
  if (wrong && /takes no stop/.test(wrong.words) && bare !== act) on.unshift(whole(`${bare} no stop`));
  if (!d || wrong) return { ...sofar, problem: typing ? 'What then?' : (wrong?.words ?? 'What then?'), next: on.slice(0, 4) };
  if (d.do === 'withdraw' || d.do === 'leverage' || d.do === 'margin') return { ...sofar, problem: 'Only a trade can wait.', next: [] };
  // In its own market the price of that moment is known now. In another one it is not.
  const aim = aimOf(d, look, m),
    aimed = aim.id === m.id ? null : look.mark(aim.id);
  let kept: Away = {};
  if (aim.id !== m.id) {
    if (aimed === null) return { ...sofar, problem: `No price for ${aim.base} yet.`, next: [] };
    const apart = distances(
      d,
      aimed,
      (at) =>
        say(
          s,
          shifted(look, aim.id, at, (draft) => doesAt(draft, aim.id, text(at))),
          among,
          act,
          m!.id,
        ),
      aim,
    );
    if ('problem' in apart) return { ...sofar, problem: apart.problem, next: [] };
    kept = apart.away;
  }
  const does = doesAt(d, m.id, text(there)),
    no = does.problems.find((y) => y.weight === 'stops');
  if (no) return { ...sofar, act: actWords(d, look.market, kept), does, problem: no.words, next: on.slice(0, 4) };
  const ask: WaitAsk = { line: said, market: m.id, when, draft: d, ...(kept.stop || kept.target ? { away: kept } : {}) };
  const warned = [...does.problems, ...x.problems].find((y) => y.weight === 'warns')?.words ?? null;
  return {
    ...sofar,
    act: actWords(d, look.market, kept),
    ask,
    does,
    effect: effectOf(d, does, aim),
    ...termsOf(s, aim, d, does),
    warns: first(s, m, mark, there, d) ?? warned,
    problem: null,
    next: [],
  };
}

/** The same for a condition that was chosen by mouse: only what to do then is typed. A line somebody drew can be waited for this way alone. */
export function readThen(reads: Reads, watch: Watch, market: Market, act: string): WaitLook {
  const front = `If ${coinOf(market.id)} ${whenOfWatch(watch).says}`,
    line = `${front}, ${act}`;
  const found: Found<Market> = { market, watch, problem: null, next: [], strange: [], end: front.length };
  const one = onWatch(reads, line, market.id, found, { starts: 0, lead: true }, (ms) => ms[0]!)!;
  // Only what stands behind the condition was asked for.
  return { ...one, next: one.next.map((x) => (x.startsWith(front) ? x.slice(front.length).replace(/^[\s,]+/, '') : x)) };
}

/** "If eth rsi goes below 30 on 1h, buy $500 stop 2%": the condition is read, and this is what to do then. Nobody knows at which price that will be. */
function onWatch(
  { mine: s, look, all, now, at: doesAt }: Reads,
  line: string,
  here: MarketId | null,
  found: Found<Market>,
  { starts, lead }: { starts: number; lead: boolean },
  pick: (ms: readonly Market[]) => Market,
): WaitLook | null {
  const said = line.trim(),
    after = line.slice(found.end),
    skip = /^[\s,;:.→-]*(?:then\b[\s,]*)?/i.exec(after)![0].length,
    before = line
      .slice(0, starts)
      .replace(new RegExp(`[\\s,;]+${IF}\\s+$`, 'i'), '')
      .trim(),
    act = lead ? after.slice(skip).trim() : before,
    left = lead ? '' : after.replace(/[\s,;.!]+$/, '').trim(),
    front = line.slice(0, found.end).trimEnd();
  // "Tell me when eth rsi is below 30" is an alert, and Search has a line for it.
  if (!lead && TELL.test(act)) return null;
  let m = found.market;
  if (!m && !lead) {
    // The market may stand only in what to do.
    const x = say(s, look, all, act, here).parts.find((p) => p.means && called(p.text.toLowerCase(), names(all))),
      ms = x && called(x.text.toLowerCase(), names(all));
    if (ms?.length) m = pick(ms);
  }
  m ??= here ? look.market(here) : null;
  const base: WaitLook = { ...EMPTY, words: said, act, market: m?.id ?? null, problem: null, next: [], until: now + WAIT_LONGEST_MS };
  const whole = (then: string): string =>
    lead ? `${front}, ${then}` : `${then} ${line.slice(line.length - line.slice(before.length).length).trim()}`;
  if (found.problem !== null) return { ...base, problem: found.problem, next: found.next.map((x) => `${front}${x}`) };
  if (left) return { ...base, problem: `I don’t know “${left}”.` };
  if (!m) return { ...base, problem: 'Which market?' };
  const mark = look.mark(m.id);
  const when: When = whenOfWatch(found.watch!),
    { watch } = when,
    words = waitsFor(m.id, when),
    ends = watch.on === 'close' && watch.frame ? (Math.floor(now / WATCH_FRAME_MS[watch.frame]) + 1) * WATCH_FRAME_MS[watch.frame] : null;
  const sofar: WaitLook = { ...base, words, when, closes: ends };
  const p = posOf(s, m.id),
    coin = m.base.toLowerCase();
  if (!act)
    return {
      ...sofar,
      problem: 'What then?',
      next: [...(p ? [whole('close half'), whole(`close ${coin}`)] : [whole('buy $500 stop 2%')]), whole('tell me')],
    };
  if (TELL.test(act))
    return {
      ...sofar,
      act: 'tell me',
      until: null,
      ask: {
        line: said,
        market: m.id,
        when,
        draft: null,
        ...(/\b(?:whenever|every time|each time|always)\b/i.test(line) ? { again: true as const } : {}),
      },
      warns: null,
    };
  if (new RegExp(`\\b(?:${IF})\\b`, 'i').test(act)) return { ...sofar, problem: 'One “if” in a line.' };
  if (LIMIT_AWAY.test(act)) return { ...sofar, problem: NO_PRICE };
  if (mark === null) return { ...sofar, problem: `No price for ${m.base} yet.` };
  const read = (of: Market, price: Amount, list: readonly Market[]): Said =>
    say(
      s,
      shifted(look, of.id, price, (draft) => doesAt(draft, of.id, text(price))),
      list,
      act,
      m!.id,
    );
  const { said: x, all: among } = readAct(all, (list) => read(m!, mark, list)),
    wrong = x.problems.find((y) => y.weight === 'stops'),
    d = x.draft,
    typing = (wrong?.words ?? '').startsWith('What about ');
  if (!d || wrong)
    return { ...sofar, problem: typing ? 'What then?' : (wrong?.words ?? 'What then?'), next: x.next.map((y) => whole(y)).slice(0, 4) };
  if (d.do === 'withdraw' || d.do === 'leverage' || d.do === 'margin') return { ...sofar, problem: 'Only a trade can wait.' };
  const aim = aimOf(d, look, m),
    aimed = look.mark(aim.id);
  if (aimed === null) return { ...sofar, problem: `No price for ${aim.base} yet.` };
  const apart = distances(d, aimed, (at) => read(aim, at, among), aim);
  if ('problem' in apart) return { ...sofar, problem: apart.problem };
  const { away } = apart;
  const does = doesAt(d, aim.id, text(aimed)),
    no = does.problems.find((y) => y.weight === 'stops');
  if (no) return { ...sofar, act: actWords(d, look.market, away), does, problem: no.words };
  const effect = effectOf(d, does, aim);
  return {
    ...sofar,
    act: actWords(d, look.market, away),
    ask: { line: said, market: m.id, when, draft: d, ...(away.stop || away.target ? { away } : {}) },
    does,
    effect: effect && `At the price now: ${effect}`,
    ...termsOf(s, aim, d, does),
    warns: [...does.problems, ...x.problems].find((y) => y.weight === 'warns')?.words ?? null,
  };
}

/** An order that waits can't bring a leverage (plan.ts): it goes out at the ticket's, and that is said before it is kept. */
function termsOf(s: Mine, m: Market, d: Draft, p: Preview): Pick<WaitLook, 'currentTerms'> {
  if (d.do !== 'open' || m.kind !== 'perp' || p.effect === 'closes' || p.effect === 'shrinks') return {};
  if (s.unread || s.old) return { currentTerms: null };
  const open = posOf(s, m.id);
  if (open) return { currentTerms: { leverage: text(open.lev), marginMode: open.iso !== null ? 'isolated' : 'cross' } };
  const set = (s.usual ?? s.setting)(m.id);
  return { currentTerms: set && { leverage: text(set.lev), marginMode: set.mode } };
}

/** The dollars of it, in one line. */
function effectOf(d: Draft, p: Preview, m: Market): string {
  if ((d.do === 'close' || d.do === 'close all') && p.earns) {
    const a = parse(p.earns.amount);
    const what = d.do === 'close' && p.size && p.price ? `${num(parse(p.size))} ${m.base} at ${num(parse(p.price))}. ` : '';
    return `${what}${a < ZERO ? 'Loses' : 'Makes'} ${usd(abs(a))}, ${p.earns.whole ? 'every fee and funding included' : 'the fee of leaving included'}.`;
  }
  if (d.do === 'open' && p.size) {
    // Without a stop of its own, what `ifStop` holds is the position it adds to, and this line is about the order.
    const at = d.stop === 'none' ? null : p.effect === 'adds' ? p.ownIfStop : (p.ownIfStop ?? p.ifStop);
    const stop = at
      ? ` ≈${usd(abs(parse(at)))} ${parse(at) < ZERO ? 'loss' : 'gain'} at the stop loss.`
      : d.stop === 'none'
        ? ' No stop loss.'
        : ' Loss at stop unknown.';
    return `${num(parse(p.size))} ${m.base}${p.price ? ` at ${num(parse(p.price))}` : ''}.${stop}`;
  }
  return '';
}

/** What happens before the line is reached: then there is nothing left to do. */
function first(s: Mine, m: Market, mark: Amount, price: Amount, d: Draft): string | null {
  const p = ['close', 'protect', 'flip'].includes(d.do) && 'market' in d && d.market === m.id ? posOf(s, m.id) : undefined;
  if (!p) return null;
  const between = (x: Amount | undefined): x is Amount => x !== undefined && (price < mark ? x > price && x < mark : x < price && x > mark);
  for (const [name, x] of [
    ['stop', p.stop?.price],
    ['target', p.target?.price],
  ] as const)
    if (between(x)) return `Your ${name} at ${num(x)} comes first and closes it.`;
  return null;
}

/** A round price two percent away. */
function near(m: Market, mark: Amount, up: boolean): Amount {
  const raw = up ? mark + mark / 50n : mark - mark / 50n;
  for (const k of [100n, 200n, 1000n]) {
    let unit = 1_000_000n * ONE;
    while (unit > raw / k) unit /= 10n;
    if (unit <= 0n) break;
    const x = toStep(m, (raw / unit) * unit);
    if (x > 0n && (up ? x > mark : x < mark) && div(abs(x - mark), mark) > ONE / 200n) return x;
  }
  return toStep(m, raw);
}
const plain = (a: Amount): string => num(a).replace(/,/g, '');
