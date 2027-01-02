/**
 * "Trail my eth stop by 2%" and "tell me when btc rsi is below 30": a stop that follows the price, and an alert on more than a price. Both were built after
 * the reader of trades, and each is one line here. What isn't said is asked, and no distance, number or side is ever filled in.
 */
import type { Watch, WatchFrame, WatchSide } from '@intafaced/contracts/alert-watch';
import type { Dec, Draft, Market, Position } from '../../plug.ts';
import { div, mul, plain as plainDec } from '../dec.ts';
import { price } from '../format.ts';
import { whileOpen } from '../tell-here.ts';
import { trailBehind, trailStart, validTrail } from '../trail.ts';
import { sameTrail } from '../trail-same.ts';
import { room } from './deeds.ts';
import { label, type Shelf } from './markets.ts';
import { val, type Row, type Seen } from './rows.ts';
import { marketBy } from './typed.ts';
import { whichOf } from './which.ts';
import { amountOf } from './words.ts';

export const make = (id: string, title: string, note: string, off: string | null, means: string, more: Partial<Row> = {}): Row => ({
  id,
  title,
  note,
  word: null,
  thing: { is: 'step' },
  off,
  means: `${id}|${means}`,
  typed: true,
  acts: [],
  ...more,
});
const tokens = (text: string): string[] =>
  text
    .trim()
    .toLowerCase()
    .replace(/[?!.;]+$/, '')
    .replace(/(\d)\s+(%|percent|usdc?|dollars?|bucks)(?=\s|$)/g, '$1$2')
    .split(/[\s,;]+/)
    .filter(Boolean);

// ---------------------------------------------------------------- a stop that follows the price

const TRAIL = /^(?!(?:what|how|why|when|if|alert|tell)\b)(?!.*\b(?:days?|weeks?|months?|pnl|results?|volume)\b).*\btrail(?:ing)?\b/i,
  AROUND =
    /^(?:trail|trailing|stops?|stop-?loss|loss|sl|on|for|my|the|a|an|by|at|of|with|set|put|add|use|make|start|please|behind|below|above|to|price|it|its|this|trade|position|long|short|distance|follow|following|and)$/;
export const trails = (text: string): boolean => TRAIL.test(text.trim());

/** A new trade, by its first word. */
export const NEW =
  /^(?:(?:please|pls|i want to|i'd like to|can you|let's|lets|go)\s+)*(?:(buy|open|enter)|long|short|put(?=\s+\$?\d[\d.,]*k?(?![\d.,k]*\s?(?:%|percent))))\b/i;
const FOLLOWS =
  /[\s,]*\b(?:(?:and|with|plus|using|use|set)\s+)*(?:(?:an?|the|my)\s+)?(?:(\d[\d.,]*\s?(?:%|percent))\s+)?trail(?:ing)?(?:\s+(?:the|my|a|it))?(?:\s+(?:stop(?:[- ]?loss)?|sl|loss))?(?:\s+(?:of|at|by|is|with))*(?:\s+(\$?\d[\d.,]*\s?(?:%|percent)?))?(?=[\s,.!]|$)/i;
/**
 * "Long btc 1000 with a 2% trailing stop": a new trade whose stop follows the price. The reader of trades knows the same line with a plain stop, which is
 * where this one begins. `away` null: the distance is missing, or isn't a percentage.
 */
export function newWithTrail(text: string): { readonly line: string; readonly away: Dec | null; readonly stem: string } | null {
  const starts = trails(text) ? NEW.exec(text.trim()) : null,
    at = starts && FOLLOWS.exec(text);
  if (!starts || !at) return null;
  const stem = text.replace(at[0], ' ').replace(/\s+/g, ' ').trim();
  // "Long trailing stop 2%" is about the long that is open. A new trade says how much, or buys.
  if (!starts[1] && !/\d/.test(stem)) return null;
  const said = /^(\d[\d.,]*)\s?(?:%|percent)$/i.exec((at[1] ?? at[2] ?? '').trim()),
    away = said && amountOf(said[1]!);
  return away && validTrail({ by: 'percent', away }) ? { line: `${stem} stop ${away}%`, away, stem } : { line: stem, away: null, stem };
}

export function trailLine(s: Seen, names: Shelf, text: string): Row | null {
  if (!trails(text) || newWithTrail(text)) return null;
  const all = tokens(text),
    title = 'Let the stop follow the price',
    off = (words: string, next: readonly string[] = [], note = ''): Row => make('trail', title, note, words, words, { next });
  if (val(s.plug.trails?.read() ?? { is: 'unknown', why: '' }) !== true)
    return off('The exchange here can’t hold a stop that follows the price.');
  const open = val(s.plug.positions.read());
  if (!open) return off('Your trades can’t be read right now.');
  let by: { by: 'percent' | 'price'; away: Dec } | null = null,
    bare: string | null = null,
    twice = false;
  const left: string[] = [];
  for (const w of all) {
    const n = /^(\$?)(\d[\d.,]*k?)(%|percent|usdc?|dollars?|bucks|\$)?$/.exec(w),
      v = n && amountOf(n[2]!);
    if (n && v) {
      if (by || bare) twice = true;
      else if (n[3] === '%' || n[3] === 'percent') by = { by: 'percent', away: v };
      else if (n[1] || n[3]) by = { by: 'price', away: v };
      else bare = n[2]!;
    } else if (!AROUND.test(w)) left.push(w);
  }
  // One stop stands for the whole trade, so half of it, or five of its coins, is never read as a distance.
  if (
    left.includes('half') ||
    /\b(?:on|for|of) \$?\d[\d.,]*k?%? (?:of )?(?!(?:behind|below|above|from|on|for|under|over|please)\b)[a-z]/.test(all.join(' '))
  )
    return off('A stop here covers all of a trade, not a part of it.');
  const m = left.length ? marketBy(s, names, left.join(' ')) : null;
  if (left.length && !m) return off(`I don’t know “${left.join(' ')}”.`);
  const here = open.find((p) => p.market === s.here),
    held: Position | undefined = m
      ? (open.find((p) => p.market === m.id) ?? open.find((p) => names.by.get(p.market)?.base === m.base))
      : (here ?? (open.length === 1 ? open[0] : undefined)),
    base = (p: Position): string => (names.by.get(p.market)?.base ?? p.market).toLowerCase();
  if (!open.length || (m && !held))
    return off(m ? `You have no ${m.base} trade.` : 'You have no trade open. A trailing stop follows one that is.');
  if (!held) {
    const which = whichOf(
      'Which trade?',
      open.map((p) => `trail ${base(p)}${by ? ` ${by.by === 'percent' ? `${by.away}%` : `$${by.away}`}` : ''}`),
    );
    return off(which.words, which.next);
  }
  const on = names.by.get(held.market),
    name = base(held);
  if (twice) return off('Two distances in one line. Keep one.');
  if (bare) return off('Percent or dollars?', [`trail ${name} ${bare}%`, `trail ${name} $${bare}`]);
  if (!by) return off('How far behind the price?', [`trail ${name} 1%`, `trail ${name} 2%`, `trail ${name} 5%`]);
  const step = (x: Dec): Dec => on?.priceStep(x) ?? '0.01',
    at = validTrail(by) ? trailStart(by, held.side, held.mark, step) : null;
  if (!on || !at) return off('That is too far. The stop would stand below zero.');
  const draft: Draft = { do: 'protect', market: held.market, stop: at, target: 'keep', trail: by },
    problem = s.plug.preview(draft).problems.find((x) => x.weight === 'stops' && !x.reading)?.words ?? null,
    // It follows at that distance already, so none begins: where it stands is what there is to say.
    stands = problem && sameTrail(held.stop?.trail, by) ? held.stop!.trigger : null;
  return make(
    'trail',
    `${label(on, names.by)}: the stop follows the price`,
    `${trailBehind(by, held.side, (x) => price(x, step(x)))} · ${stands ? `stands at ${price(stands, step(stands))}` : `begins at ${price(at, step(at))}`}`,
    problem,
    `${held.market}|${by.by}|${by.away}`,
    { of: [held.market], ...(problem ? {} : { acts: [{ id: 'review', title: 'Review', do: { to: 'review', draft } }] }) },
  );
}

// ---------------------------------------------------------------- an alert on more than a price

const TELL = /\b(?:alert|alarm|notify me|ping me|wake me|(?:tell me|let me know) (?:when|once|if|as soon as))\b/i,
  WHAT =
    /\b(?:rsi|mfi|cci|adx|macd|stoch\w*|ema|sma|ma|moving averages?|vwap|bollinger|funding|oi|open interest|trend ?lines?|volume|golden cross|death cross|oversold|overbought)\b/i,
  // "Drops 5%" alone is a price, which the plain alerts know. With a day beside it, it is the market's own move in 24 hours.
  MOVE =
    /\b(?:moves?|changes?|up|down|rises?|falls?|drops?|gains?|loses?|pumps?|dumps?)\b.*\d ?(?:%|percent).*\b(?:24 ?h(?:ours?)?|(?:in|within|over) (?:a|the|one|1) day|today|on the day)\b/i;
/** It asks for an alert, and on something else than a price. */
export const asksWatch = (text: string): boolean => TELL.test(text) && (WHAT.test(text) || MOVE.test(text));

/** As the chart sets them at first. Which of a study's lines is meant, where it has more. */
const STUDY: Readonly<Record<string, readonly [name: string, set: readonly number[], low: string, high: string, line?: number]>> = {
    rsi: ['RSI', [14], '30', '70'],
    mfi: ['MFI', [14], '20', '80'],
    cci: ['CCI', [20], '-100', '100'],
    adx: ['ADX', [14], '20', '25'],
    stoch: ['Stochastic', [14, 3, 3], '20', '80'],
    srsi: ['Stochastic RSI', [14, 14, 3, 3], '20', '80'],
    macd: ['MACD', [12, 26, 9], '0', '0', 1],
  },
  FACT = { funding: 'funding', interest: 'open interest', move: 'the move in 24 hours' } as const,
  FRAMES: readonly (readonly [RegExp, WatchFrame])[] = [
    [/\b(?:1 ?m|1 ?min(?:ute)?)\b/, '1m'],
    [/\b(?:5 ?m|5 ?min(?:ute)?s?)\b/, '5m'],
    [/\b(?:15 ?m|15 ?min(?:ute)?s?)\b/, '15m'],
    [/\b(?:4 ?h|4 ?hours?|h4)\b/, '4h'],
    [/\b(?:1 ?h|1 ?hour|hourly|h1|hour)\b/, '1h'],
    [/\b(?:1 ?d|daily|1 ?day|d1|day)\b/, '1d'],
  ],
  AVERAGE = /\b(?:(\d{1,3}) ?(h|d)? )?(ema|sma|ma|vwap)s?\b(?: (\d{1,3})(?=\s))?/,
  SMALL =
    /\b(?:please|the|is|are|goes?|gets?|falls?|drops?|rises?|moves?|changes?|gains?|loses?|pumps?|dumps?|crosses|crossing|cross|breaks?|hits?|touches|reaches|trades?|closes?|when|once|if|as|soon|on|for|of|at|to|by|in|its|it|a|an|me|my|i|price|rate|chart|candles?|line|signal|alert|alarm|than|set|add|make|and|with|per|every)\b/g;

const sideKey = (x: WatchSide): string => JSON.stringify(x, Object.keys(x).sort());
const sameWatch = (a: Watch, b: Watch): boolean =>
  a.way === b.way && a.frame === b.frame && a.on === b.on && sideKey(a.what) === sideKey(b.what) && sideKey(a.than) === sideKey(b.than);

export function watchLine(s: Seen, names: Shelf, text: string): Row | null {
  const alerts = s.plug.daily?.alerts;
  if (!alerts || !asksWatch(text)) return null;
  let left = ` ${tokens(text)
    .join(' ')
    .replace(/\bmoving averages?\b/g, 'ma')
    .replace(/\bstoch\w*(?: |-)?rsi\b/g, 'srsi')
    .replace(/\bstoch(?:astics?)?\b/g, 'stoch')
    .replace(/\b(?:(?:goes|gets|turns?|flips?|becomes?) )?(negative|positive)\b(?! [\d$])/g, (_, is) =>
      is === 'negative' ? 'below 0' : 'above 0',
    )
    .replace(/\bzero\b/g, '0')
    .replace(/(\d)\/(\d+) (ema|sma|ma)s?\b/g, '$3 $1 $3 $2')} `;
  const take = (re: RegExp): RegExpExecArray | null => {
      const hit = re.exec(left);
      if (hit) left = left.replace(hit[0], ' ').replace(/\s+/g, ' ');
      return hit;
    },
    again = !!take(/\b(?:every time|always|again)\b/),
    move =
      !WHAT.test(left) &&
      MOVE.test(left) &&
      !!take(/\b(?:(?:in|within|over|on) )?(?:(?:the|a|one|1|last) )*(?:24 ?h(?:ours?)?|day|today)\b/),
    fact = move
      ? ('move' as const)
      : take(/\bfunding\b/)
        ? ('funding' as const)
        : take(/\b(?:open interest|oi)\b/)
          ? ('interest' as const)
          : null,
    famous = take(/\b(golden|death) cross\b/)?.[1] ?? null,
    extreme = take(/\b(oversold|overbought)\b/)?.[1] ?? null;
  let frame: WatchFrame = famous ? '1d' : '1h';
  // "Above 5m" is a sum of money where dollars are counted, and a market's own figures have no candle.
  if (!fact)
    for (const [re, is] of FRAMES)
      if (take(re)) {
        frame = is;
        break;
      }
  // "Ema 200" and "200 ema" are lengths, so they go before any other number is read.
  const averages = [take(AVERAGE), take(AVERAGE)].filter((x) => x !== null),
    long = take(/\b(rsi|mfi|cci|adx|stoch|srsi|macd)\b(?: \(?(\d{1,2})\)?(?= .*\d))?/),
    way = take(/\b(?:below|under|down|bearish|falls? (?:to|below)|drops? (?:to|below)|less than)\b|</)
      ? ('below' as const)
      : take(/\b(?:above|over|up|bullish|rises? (?:to|above)|more than|exceeds)\b|>/)
        ? ('above' as const)
        : move && /\b(?:falls?|drops?|loses?|dumps?)\b/.test(left)
          ? ('below' as const)
          : move && /\b(?:rises?|gains?|pumps?)\b/.test(left)
            ? ('above' as const)
            : ('through' as const),
    eight = fact === 'funding' ? take(/\b(?:an|per|every|in|a)? ?8 ?h(?:ours?)?\b/) : null;
  if (fact === 'funding') take(/\b(?:(?:an|per|every|in|1) ?)?(?:h|hour|hourly)\b/);
  for (const x of averages) if (x[2]) frame = x[2] === 'd' ? '1d' : '1h';
  const number = take(/(?:^|\s)([-−]?)\$?(\d[\d.,]*)([kmb]?)(%|percent)?(?=\s)/),
    // Another condition, or another number, that this one line would leave out without a word.
    more = WHAT.test(left) || /\s[-−$]?\d[\d.,]*[kmb]?%?(?=\s)/.test(left),
    otherFrame = /\b(?:\d+ ?(?:m|min(?:ute)?s?|h|hours?|w|weeks?)|weekly|week|monthly)\b/.test(left),
    rest = left.replace(new RegExp(TELL, 'gi'), ' ').replace(SMALL, ' ').trim().replace(/\s+/g, ' '),
    named = rest ? marketBy(s, names, rest) : null,
    m: Market | null = rest ? named : s.here ? (names.by.get(s.here) ?? null) : null;
  const coin = (m?.base ?? 'btc').toLowerCase(),
    off = (words: string, next: readonly string[] = []): Row =>
      make('alert', 'Tell me when', m ? label(m, names.by) : '', words, words, {
        of: m ? [m.id] : [],
        next,
        acts: m ? [openIt(s, m)] : [],
      });
  if (otherFrame && !fact) return off('Alerts follow candles of 1m, 5m, 15m, 1h, 4h and 1d.');
  if (!averages.length && !long && !fact && !famous && !extreme)
    return off(
      /\bvolume\b/i.test(text)
        ? 'Alerts follow price, indicators, funding and open interest. Volume isn’t one of them yet.'
        : /trend ?line/i.test(text)
          ? 'Draw the line on the desk’s chart, and choose the alert there.'
          : 'Choose this one in Alerts.',
      [`alert ${coin} rsi below 30`, `alert ${coin} funding above 0.01%`],
    );
  if (more || [!!averages.length, !!long, !!fact, !!famous].filter(Boolean).length > 1) return off('One condition at a time.');
  if (!m) return off(rest ? `I don’t know “${rest}”.` : 'Which market?', rest ? [] : ['btc', 'eth'].map((x) => `${text.trim()} ${x}`));
  const size = number && amountOf(number[2]!),
    // Whoever says "down 5%" means below minus five.
    typed = size && `${number![1] || (move && way === 'below') ? '-' : ''}${plainDec(size)}`,
    // It rings on the way there, and never because it is so already.
    crosses = way === 'through' ? 'next crosses' : `next goes ${way}`,
    study = (id: string, set: readonly number[], line = 0): WatchSide => ({ is: 'study', id, set: [...set], line });
  let what: WatchSide,
    than: WatchSide,
    says: string,
    side: Watch['way'] = way;
  if (extreme && !long)
    return off(
      extreme === 'oversold' ? 'Oversold by which measure?' : 'Overbought by which measure?',
      (extreme === 'oversold'
        ? ['rsi below 30', 'rsi below 20', 'stochastic below 20']
        : ['rsi above 70', 'rsi above 80', 'stochastic above 80']
      ).map((x) => `alert ${coin} ${x}`),
    );
  if (famous) {
    if (number) return off('One condition at a time.');
    [what, than, side] = [study('sma', [50]), study('sma', [200]), famous === 'golden' ? 'above' : 'below'];
    says = `SMA 50 next goes ${side} SMA 200`;
  } else if (averages.length) {
    const read = averages.map((x) => {
      const id = x[3] === 'vwap' ? 'vwap' : x[3] === 'ema' ? 'ema' : 'sma',
        far = Number(x[1] ?? x[4] ?? (id === 'vwap' ? 1 : 0));
      return { id, far, name: id === 'vwap' ? 'VWAP' : `${id.toUpperCase()} ${far}` };
    });
    if (number) return off('One condition at a time.', [`alert ${coin} above ema 50`]);
    const [one, two] = read as [(typeof read)[0], (typeof read)[0] | undefined];
    if (read.some((x) => !x.far))
      return off(
        'Which length?',
        ['20', '50', '200'].map((n) => `alert ${coin} ${way === 'through' ? 'crosses' : way} ${one.id} ${n}`),
      );
    if (two && one.name === two.name) return off('Two different ones, please.', [`alert ${coin} ema 20 crosses ema 50`]);
    [what, than] = two ? [study(one.id, [one.far]), study(two.id, [two.far])] : [{ is: 'price' }, study(one.id, [one.far])];
    says = `${two ? one.name : 'the price'} ${crosses} ${(two ?? one).name}`;
  } else if (long?.[1] === 'macd' && !number) {
    [what, than] = [study('macd', STUDY.macd![1], 1), study('macd', STUDY.macd![1], 2)];
    says = `MACD ${crosses} its signal line`;
  } else {
    const is = long ? STUDY[long[1]!]! : null,
      word = fact ? (fact === 'interest' ? 'open interest' : fact) : long![1] === 'srsi' ? 'stoch rsi' : long![1]!;
    if (!typed) return off('At which number?', is ? [`alert ${coin} ${word} below ${is[2]}`, `alert ${coin} ${word} above ${is[3]}`] : []);
    if (move && way === 'through') return off('Up or down?', [`alert ${coin} up ${typed}% in 24h`, `alert ${coin} down ${typed}% in 24h`]);
    if (eight)
      return off('Funding is counted by the hour here.', [
        `alert ${coin} funding ${way === 'below' ? 'below' : 'above'} ${div(typed, '8', 'half-up')}%`,
      ]);
    if (fact === 'funding' && !number![4] && Number(typed) !== 0)
      return off('Percent an hour?', [`alert ${coin} funding ${way === 'below' ? 'below' : 'above'} ${typed}%`]);
    if (fact === 'interest' && number![4])
      return off('Open interest is counted in dollars here.', [`alert ${coin} open interest above 1b`]);
    if (is && number![4])
      return off(`${is[0]} is a plain number.`, [`alert ${coin} ${word} ${way === 'above' ? 'above' : 'below'} ${typed}`]);
    const times = { k: '1000', m: '1000000', b: '1000000000' }[number![3] ?? ''],
      share = fact === 'funding' || move,
      value = share ? div(typed, '100', 'half-up') : times ? mul(typed, times, 'half-up') : typed,
      set = is && long![2] && is[1].length === 1 ? [Number(long![2])] : (is?.[1] ?? []);
    if (is && long![2] && is[1].length > 1)
      return off(`${is[0]} stands at ${is[1].join(', ')} here.`, [`alert ${coin} ${word} ${way === 'above' ? 'above' : 'below'} ${typed}`]);
    what = is ? study(long![1]!, set, is[4]) : { is: 'fact', fact: fact! };
    than = { is: 'level', value };
    says = `${is ? `${is[0]}${set.length === 1 ? ` ${set[0]}` : ''}` : FACT[fact!]} ${crosses} ${typed.replace('-', '−')}${number![3] ?? ''}${fact === 'funding' ? '% an hour' : move ? '%' : ''}`;
  }
  const watch: Watch = { what, way: side, than, frame: fact ? null : frame, on: fact ? 'touch' : 'close' },
    name = label(m, names.by),
    // The same one twice would ring twice.
    same = val(alerts.read())?.list?.some(
      (x) =>
        x.market === m.id && (x.state === 'watching' || x.state === 'blind') && x.on && sameWatch(x.on.watch, watch) && x.again === again,
    );
  return make(
    'alert',
    `Tell me when ${name}: ${says}`,
    [fact ? 'As soon as it happens' : `Judged when a ${frame} candle closes`, again ? 'every time' : ''].filter(Boolean).join(' · '),
    same ? 'You have this alert already.' : null,
    `${m.id}|${JSON.stringify(watch)}|${again}`,
    {
      of: [m.id],
      acts: [
        {
          id: 'make',
          title: 'Set the alert',
          do: {
            to: 'work',
            run: async () => {
              // How it is worded in the list, and whether it can be worked out, only its own arithmetic says. That comes with the press.
              const { conditionWords, wrongWithWatch } = await import('@intafaced/conditions'),
                wrong = wrongWithWatch(watch);
              if (wrong !== null) return { to: 'told', words: wrong, good: false };
              const mark = val(s.plug.quote(m.id).read())?.mark ?? '1',
                r = await alerts.make({ market: m.id, price: mark, again, on: { watch, says: conditionWords(watch) } });
              return 'refused' in r
                ? { to: 'told', words: r.words, good: false }
                : {
                    to: 'told',
                    words: `Alert set · ${name} · ${says}${whileOpen(s.plug)}.`,
                    good: true,
                    undo: {
                      words: `the ${name} alert`,
                      do: {
                        to: 'work',
                        run: async () => {
                          const x = await alerts.remove(r.id);
                          return 'refused' in x
                            ? { to: 'told', words: x.words, good: false }
                            : { to: 'told', words: 'The alert is gone.', good: true };
                        },
                      },
                    },
                  };
            },
          },
        },
        openIt(s, m),
      ],
    },
  );
}
const openIt = (s: Seen, m: Market) => ({ id: 'alerts', title: 'Open Alerts', do: room(s, 'alerts', undefined, m.id) });
