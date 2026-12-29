/**
 * What an order can't hold, held against the order that was made of the sentence, whoever read it: a stop that goes along, one of two prices, everything at
 * the price of one, so many "from here" taken for a price, a trade made so big and not bigger by so much. Each of these reads well and is another order.
 */
import { patterned } from './patterns';
import type { Market, Said } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { wordsIn } from './cover';
import { NAMES } from './cover-lists';
import { abs, parse, text, toStep, ZERO, type Amount, type Look, type Mine } from './seen';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu');
const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
const TRAILS = w(
    'trailing|trail|trails|nachziehende[nrms]?|mitlaufende[nrms]?|(?:stopp?|sl) [^.,;!?]{0,30}(?:follow\\p{L}*|mitlaufen|mitläuft|mitziehen|mitzieht|mitwandern|nachlaufen|move up with|moves up with)',
  ),
  FIXED = w('(?:no|not|kein\\p{L}*|nicht) (?:a )?trailing|fixed|fest\\p{L}*'),
  EITHER =
    /(?<a>\d[\d.,]*k?) ?(?:\$|dollars?|x|%)? (?:or|oder|bzw\.?) (?:at |bei |lieber |maybe |vielleicht )?(?<b>\d[\d.,]*k?)(?![\d\p{L}])/iu,
  ALL_OF_THEM = w(
    '(?:everything|all (?:of (?:it|them)|my|the|trades|positions|three|four|five|longs|shorts)|alles|alle (?:meine|trades|positionen|longs|shorts|drei|vier|fünf)|every (?:trade|position))',
  ),
  SHUTS = w('close|exit|sell|out|flat|schließ\\p{L}*|schliess\\p{L}*|mach|raus|zu|verkauf\\p{L}*|dump|kill'),
  TAKES = w('tak(?:e|ing) (?:my |the )?profits?|tp|gewinne? mitnehmen|(?:nimm|sicher) (?:den )?gewinne?|target|ziel'),
  ONCE = w('if|when|once|as soon as|wenn|falls|sobald'),
  /** "Drops a grand", "is down 50 dollars", "5 percent higher": how far, and no price. */
  SO_FAR =
    /(?<!\p{L})(?:(?:drop|fall|rise|climb|gain|go|move|lose|dip|jump|sink|steig|fäll|fall|verlier)\p{L}*|down|up|minus|plus|um|by|another|noch|weitere)(?: (?:down|up|by|um|another|noch|weitere|more|about|around|etwa|rund)){0,3} (?:\$ ?\d[\d.,]*k?|(?:\d[\d.,]*k?|a|an|one|two|three|five|ten|\p{L}+ty|ein(?:en)?|zwei|drei|fünf|zehn|\p{L}*zig|\p{L}*hundert) ?(?:\$|dollars?|bucks|grand|points?|punkte|tausend(?:er)?|hundred|thousand))(?!\p{L})/iu,
  TO = w('to|at|under|below|above|over|auf|bei|unter|über|reaches|hits|touches|erreicht'),
  SINKS = w('falls?|drops?|dips?|sinks?|fällt|sinkt|runter|unter|below|under|fallen|goes down|comes down'),
  CLIMBS = w('rises?|climbs?|jumps?|steigt|hoch|über|above|over|goes up|gets up|steigen|breaks'),
  /** "Make my ETH position 1 ETH": so big in all. */
  SO_BIG =
    /(?<!\p{L})(?:make|bring|get|set|take|mach|bring|setz|stell)\p{L}* (?:my |the |mein\p{L}* |den |die )?(?:[\p{L}&]+[- ]){1,3}(?:trade|position|long|short|size|größe)(?: (?:size|größe))? (?:to |auf |zu |up to |down to )?(?<n>\d[\d.,]*)(?: ?(?!x(?!\p{L})|%|percent|prozent)[\p{L}$]+)?[\s.!]*$/iu;

export const GOES_ALONG = 'A stop that follows the price isn’t possible here. One that stays where it is?';
/** A stop that is to follow the price. */
export const goesAlong = (sentence: string): boolean => TRAILS.test(sentence) && !FIXED.test(sentence);
/** "It can run all the way to 162, then grab it": the price, and no amount. The question, or null. */
export function takenForMoney(look: Look, sentence: string, market: string, dollars: string): string | null {
  const costs = look.mark(market),
    v = parse(dollars),
    fig = text(v).replace('.', '\\.');
  if (costs === null || costs <= ZERO || abs(v - costs) * 4n >= costs) return null;
  return patterned(
    `(?<!\\p{L})(?:to|at|hits?|reaches|touches|under|below|above|over|bis|auf|bei|unter|über|zu|erreicht) (?:\\$ ?)?${fig}(?![\\d.,]*\\d|\\p{L}| ?(?:dollars?|bucks|usd|worth|for|für))`,
    'iu',
  ).test(sentence.replace(/[,'](?=\d{3})/g, ''))
    ? `${text(v)}: is that the price, or $${text(v)} to put in?`
    : null;
}
export function within(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  wants: readonly Want[],
  strict: (line: string) => Said,
): Heard | null {
  const ask = (words: string, next: readonly string[] = []): Heard => ({ wants: [{ is: 'ask', words, next }], sure: 2 }),
    lines = wants.flatMap((k) => (k.is === 'ask' ? [] : [k.line]));
  if (!lines.length || lines.length !== wants.length) return null;
  // "It needs to trail up, put it at 66": that price was said.
  const at = lines.flatMap((l) => / stop ([\d.]+)/.exec(l)?.[1] ?? [])[0];
  if (goesAlong(sentence) && at && !sentence.replace(/[,'](?=\d{3})/g, '').includes(at)) return ask(GOES_ALONG, lines.slice(0, 1));
  const one = lines.length === 1 ? lines[0]! : null;
  // "Stop at 47,000 or 48,000": the order holds one of them, and nobody said which.
  const two = one && EITHER.exec(sentence);
  if (two && !/whichever|was zuerst|je nachdem/iu.test(sentence)) {
    const [a, b] = [two.groups!['a']!, two.groups!['b']!].map((x) => wordsIn(x, all)),
      figs = [a, b].map((x) => (Array.isArray(x) ? x.find((k) => k.fig)?.fig : undefined)),
      there = figs.map(
        (f) => !!f && [f.v, ...f.or, f.v * 1000n].some((v) => patterned(`(?<![\\d.])${text(v).replace('.', '\\.')}(?![\\d.]|%)`).test(one)),
      );
    if (figs[0] && figs[1] && there.filter(Boolean).length < 2) return ask(`${two.groups!['a']!} or ${two.groups!['b']!}?`);
  }
  // "Close everything if BTC drops to 46,000": only the one with that price can wait for it.
  if (
    one &&
    s.pos.length > 1 &&
    ONCE.test(sentence) &&
    ALL_OF_THEM.test(sentence) &&
    SHUTS.test(sentence) &&
    (/^close \S+ at [\d.]+$/.test(one) || /^\S+ (?:stop|target) [\d.]+$/.test(one))
  ) {
    const id = /(\S+-(?:PERP|USDC))/.exec(one)?.[1];
    if (
      id &&
      !patterned(`(?<!\\p{L})(?:all|everything|alles|alle) (?:of |in )?(?:my |the |mein\\p{L}* |die )?${NAMES}(?!\\p{L})`, 'iu').test(
        sentence,
      )
    )
      return ask(`Only ${baseOf(id)} can close at its own price; the others would stay open. Close only that one there?`, [one]);
  }
  // "If the S and P hits 7450, I'm out", while it stands higher: a price that ends the loss is a stop, and a limit there would close it at once.
  const leave = one && /^close ((?:exactly )?[\d.]+%? )?(\S+-PERP) at ([\d.]+)$/.exec(one),
    trade = leave && s.pos.find((p) => p.market === leave[2]),
    stands = leave ? look.mark(leave[2]!) : null;
  if (leave && trade && stands !== null) {
    const at = parse(leave[3]!);
    if (trade.dir === 1 ? at < stands : at > stands) {
      const line = `${leave[2]!} stop ${leave[3]!}`;
      if (leave[1]) return ask(`A stop at ${leave[3]!} closes all of ${baseOf(leave[2]!)}, not a part. Set it?`, [line]);
      return { wants: [{ is: 'order', line, said: strict(line) }], sure: 2 };
    }
    // On the good side of the price it is a target.
    if (!leave[1] && (ONCE.test(sentence) || TAKES.test(sentence)) && !/limit/iu.test(sentence)) {
      const line = `${leave[2]!} target ${leave[3]!}`;
      return { wants: [{ is: 'order', line, said: strict(line) }], sure: 2 };
    }
  }
  // "It can run all the way to 162, then grab it": the price, and no amount.
  const opens = one && /^(?:long|short|buy) (\S+) \$([\d.]+)(?: .*)?$/.exec(one),
    price = opens && takenForMoney(look, sentence, opens[1]!, opens[2]!);
  if (price) return ask(price);
  const tell = one && /^tell me when (\S+) (rises|falls) to ([\d.]+)$/.exec(one),
    market = tell ? all.find((m) => m.base.toLowerCase() === tell[1]!.toLowerCase()) : undefined,
    mark = market ? look.mark(market.id) : null;
  if (tell && market && mark !== null && SO_FAR.test(sentence)) {
    const at = parse(tell[3]!),
      rest = sentence.replace(SO_FAR, ' '),
      far = (a: Amount): boolean => abs(a - mark) * 2n > mark;
    if (far(at) && !/\d/.test(rest)) {
      // What a trade has lost is another price for each trade.
      if (w('trades?|positions?|position|long|short').test(sentence)) return ask(`At which ${market.base} price?`);
      const down = tell[2] === 'falls' || SINKS.test(sentence) || w('down').test(sentence),
        level = toStep(market, down ? mark - at : mark + at);
      if (level <= ZERO) return ask(`At which ${market.base} price?`);
      const line = `tell me when ${market.base.toLowerCase()} ${down ? 'falls' : 'rises'} to ${text(level)}`;
      return { wants: [{ is: 'tell', line } as Want], sure: 2 };
    }
  }
  // "Buy BTC if it falls to 60,000", while it costs less already.
  const wait = one && /^if (\S+) (rises|falls) to ([\d.]+), /.exec(one);
  if (wait && TO.test(sentence) && SINKS.test(sentence) !== CLIMBS.test(sentence) && SINKS.test(sentence) !== (wait[2] === 'falls')) {
    const m = all.find((x) => x.id.toLowerCase() === wait[1]!.toLowerCase());
    return ask(
      `${m?.base ?? wait[1]!.toUpperCase()} is ${wait[2] === 'rises' ? 'below' : 'above'} ${wait[3]!} already. Do it now, or at another price?`,
    );
  }
  const big = one && SO_BIG.exec(sentence),
    grown = one && /^(long|short) exactly ([\d.]+) (\S+)$/.exec(one),
    pos = grown && s.pos.find((p) => p.market === grown[3]);
  if (big && grown && pos && (pos.dir === 1) === (grown[1] === 'long')) {
    const size = parse(grown[2]!);
    if (size === pos.size) return ask(`${baseOf(pos.market)} is that big already. How big should it be?`);
    const line =
      size > pos.size
        ? `${grown[1]!} exactly ${text(size - pos.size)} ${pos.market}`
        : `close exactly ${text(pos.size - size)} ${pos.market}`;
    return { wants: [{ is: 'order', line, said: strict(line) }], sure: 2 };
  }
  return null;
}
