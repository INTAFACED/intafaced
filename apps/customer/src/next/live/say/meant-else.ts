/**
 * The last look at a sentence and at what was made of it. The reader drops words it takes for talk, and some of them change the trade: "400 of my own money" is
 * no trade of $400, "I'm fine losing 80" is no size, "the losing one" isn't all three, and "my short" isn't the market on the chart. Where such a word
 * is in the sentence and not in the trade, nothing is ready: it is asked, or said that it wasn't understood. It never makes another trade by itself.
 */
import type { Draft, Market, MarketId, Said } from '../../plug';
import { everyday } from '../../base/command/everyday';
import { whichOf } from '../../base/command/which';
import { coinOf } from '../orders/words';
import { isSaid, MARGIN_SIZE } from './spoken';
import { compileSpokenNumbers } from './numbers-spoken';
import { mul, num, parse, text as written, type Look, type Mine } from './seen';

const N = String.raw`\$?(\d+(?:[.,]\d+)*)(?![\d%])(?!\s*(?:%|x\b|percent|prozent))`,
  CASH = String.raw`(?:\s*(?:dollars?|bucks|usdc?|\$))?`,
  OWN_WORDS = String.raw`(?:own\s+(?:money|cash|funds?|capital|dollars?)|eigen(?:e[mnrs]?)?\s*(?:geld\p{L}*|kapital\p{L}*|mittel\p{L}*|dollars?)|einsatz|stake|dinero\s+propio|mi\s+(?:propio\s+)?dinero|(?<=my\s)own)`,
  OWN_AFTER = new RegExp(
    String.raw`(?<![\p{L}\d.,])${N}${CASH}\s*(?:(?:of|from|out\s+of|von|aus|de)\s+)?(?:(?:my|meine[mnrs]?|mein)\s+)?(?:\p{L}+\s+)?${OWN_WORDS}(?!\p{L})`,
    'iu',
  ),
  /** "100 dollars from my savings", "100 dollar von mir": theirs as well, whatever they call it. */ OWN_FROM = new RegExp(
    String.raw`(?<![\p{L}\d.,])${N}${CASH}\s*(?:of|from|out\s+of|von|aus)\s+(?:my|mir|meine[mnrs]?)(?!\p{L})`,
    'iu',
  ),
  OWN_AT_ALL = /(?<!\p{L})(?:own|eigen(?!tlich|art)\p{L}*|propi[oa]s?)(?!\p{L})/iu,
  OWN_BEFORE = new RegExp(
    String.raw`(?<!\p{L})(?:my\s+own|eigene[mnrs]?|i(?:['’]?m|\s+am)?\s+(?:bring(?:ing)?|put(?:ting)?\s+(?:in|up))|${OWN_WORDS}(?:\s+(?:is|ist|of|von|sind))?)\s*:?\s+${N}(?!\p{L})`,
    'iu',
  ),
  MOST = String.raw`(?:(?:at\s+most|max(?:imum|imal)?|up\s+to|only|just|about|around|h(?:ö|oe)chstens|nur|etwa|von|of)\s+)*`,
  LOSS_BEFORE = new RegExp(String.raw`(?<!\p{L})(?:los(?:e|ing)|verlier\p{L}*|verlust|perder)\s+${MOST}${N}(?!\p{L})`, 'iu'),
  LOSS_AFTER = new RegExp(
    String.raw`(?<![\p{L}\d.,])${N}${CASH}\s*(?:tops\s+)?(?:in\s+(?:the\s+)?|im\s+|an\s+)?(?:loss|verlust\p{L}*|miese|minus|down|verlier\p{L}*|hinten|p(?:é|e)rdida)(?!\p{L})`,
    'iu',
  ),
  WON = new RegExp(
    String.raw`(?<![\p{L}\d.,])${N}${CASH}\s*(?:in\s+|im\s+)?(?:profit|gains?|gewinn\p{L}*|plus|vorne|ahead|ganancia)(?!\p{L})|(?<!\p{L})(?:up|made?|making|gewinn|verdien\p{L}*)\s+(?:by\s+)?\$?(\d+(?:[.,]\d+)*)(?![\d%])(?!\s*%)`,
    'iu',
  ),
  TO_THE_OPEN =
    /(?<!\p{L})(?:to|on|onto|in|into|at|zu[mr]?|beim?|auf)\s+(?:the|my|that|meine[mnr]?|de[mnr])\s+(?:open\s+|offene[nm]?\s+)?(long|short)(?!\p{L})/iu,
  /** It gives more to what is there. */ MORE =
    /(?<!\p{L})(?:add|adding|more|another|extra|increase|top|noch\p{L}*|drauf|dazu|obendrauf|nachleg\p{L}*|pack\p{L}*|aufstock\p{L}*)(?!\p{L})/iu,
  TURNS =
    /(?<!\p{L})(?:streich\p{L}*|stornier\p{L}*|l(?:ö|oe)sch\p{L}*|nachleg\p{L}*|aufstock\p{L}*|dreh\p{L}*\s+.*\bum|mach\p{L}*\s+.*\b(?:zu|dicht))(?!\p{L})/iu,
  /** Somebody else, and what they did or do. */ TELLS =
    /(?<!\p{L})(?:he|she|they|brother|sister|friend|buddy|fella|guy|neighbou?r|uncle|cousin|boss|colleague|dude|somebody|someone|bruder|schwester|schwager|kumpel|nachbar\p{L}*|freund\p{L}*|onkel|chef|kollege\p{L}*|typ)(?!\p{L}).*(?<!\p{L})(?:made|swore|said|told|lost|bought|went|says|keeps|talked|was|is|were|has|had|meinte|sagt\p{L}*|erz(?:ä|ae)hl\p{L}*|hat|ist|war|verlor\p{L}*)(?!\p{L})/iu,
  LET_US =
    /(?<!\p{L})(?:so\s+(?:buy|sell|long|short|close|open|i)|let['’]?s|lets|i\s+(?:want|wanna|will|['’]ll)|i['’]ll|put\s+me|get\s+me|also|ich\s+will|mach\s+mal|kauf\p{L}*)(?!\p{L})/iu;

const bare = (n: string): string => num(parse(n)).replace(/,/g, ''),
  /** "1,500" as the sentence has it. A comma before anything but three digits stays unread. */ amountIn = (
    hit: RegExpExecArray | null,
  ): string | null => {
    const raw = hit?.slice(1).find((x) => x !== undefined);
    if (!raw) return null;
    const one = raw.replace(/,(?=\d{3}(?:\D|$))/g, '');
    return /^\d+(?:\.\d+)?$/.test(one) ? bare(one) : null;
  },
  asks = (said: Said, field: 'size' | 'market' | 'account' | 'stop', words: string, next: readonly string[] = []): Said => ({
    ...said,
    draft: null,
    problems: [{ field, words, weight: 'stops' }],
    next,
  });

/** The same trade as a line, with this size. */
function lineOf(d: Extract<Draft, { do: 'open' }>, size: string, base: string): string {
  return [
    d.side,
    base.toLowerCase(),
    size,
    d.price && d.kind === 'limit' ? `at ${d.price}` : '',
    d.leverage ? `${bare(d.leverage)}x` : '',
    d.stop === 'none' ? 'no stop' : `stop ${d.stop}`,
    d.target === 'none' ? '' : `target ${d.target}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Right behind these, or before a side, stands what is traded. */
const BEFORE = new Set(
    'long short buy sell bid close exit flip reverse cancel kauf kaufe kaufen verkauf verkaufe verkaufen schließ schließe schliess on in into of auf beim vom von dollar dollars bucks usd usdc shares etwas'.split(
      ' ',
    ),
  ),
  BETWEEN = new Set('the a an some my me mir mal the den das die der dem more noch bit of von'.split(' ')),
  BEHIND = new Set('long short position trade order futures future perp perps shares stock aktie aktien'.split(' '));
/** Words that stand there too and name nothing. */
const NO_NAME = new Set(
  (
    'again last sole same only other another way side first second next new old big small whole entire full half current open opened remaining single yesterday today tomorrow tonight now later ' +
    'please thanks everything anything something nothing which what when where whatever whichever losing winning red green profit loss losses market markets price place places here there them this that these those its ' +
    'right left back top bottom dip dips bounce breakout rally pullback level levels money cash account balance stop target risk size leverage margin worth extra total each every both any one ones two three thing things best worst biggest smallest ' +
    'nochmal wieder letzte letzten letzter gleiche gleichen selbe selben dasselbe andere anderen anderer neue neuen alte alten ganze ganzen drauf dazu gestern heute morgen jetzt später bitte danke alles etwas ' +
    'nichts damit dabei davon dafür hier dort diese diesen dieser dieses welche welchen offene offenen einzige einzigen verbleibende markt preis konto geld hälfte rest richtung seite eine einen einem einer eins meine meinen meiner mein'
  ).split(' '),
);
/** A word that stands where a market does, and that nobody here knows. */
function strangeMarket(line: string): string | null {
  for (const part of line.toLowerCase().split(/[,;.!?](?=\s|$)/)) {
    const words = part.split(/[^\p{L}\p{N}$&:'’-]+/u).filter(Boolean);
    for (const [i, w] of words.entries()) {
      if (w.length < 3 || !/^\p{L}[\p{L}&-]*$/u.test(w) || isSaid(w) || BETWEEN.has(w) || BEFORE.has(w) || BEHIND.has(w) || NO_NAME.has(w))
        continue;
      let k = i - 1;
      while (k >= 0 && BETWEEN.has(words[k]!)) k--;
      if ((k >= 0 && (BEFORE.has(words[k]!) || /^\$?\d/.test(words[k]!))) || BEHIND.has(words[i + 1] ?? '')) return w;
    }
  }
  return null;
}

/** `names`: the markets a word of the sentence stands for. `here`: the market on screen, which is meant only where nothing else is named. */
export function meantElse(
  line: string,
  said: Said,
  s: Mine,
  look: Look,
  names: (w: string) => readonly Market[] | undefined,
  here: MarketId | null,
): Said {
  const { draft } = said,
    opens = draft?.do === 'open' || (draft === null && said.next.some((n) => /\b(?:long|short|buy)\b/i.test(n)));
  const brief = line.trim().split(/\s+/).length < 4;
  // Only a name was understood of a whole sentence. Closing or turning that trade is no way to go on with it.
  const only = !brief && draft === null && said.problems.length === 1 && /^What about (.+)\?$/.exec(said.problems[0]!.words)?.[1];
  if (only) return asks(said, 'account', `I only understood ${only}. Say what to do with it in a short line.`);
  // One letter, and what an apostrophe leaves over ("that's"), is no name.
  const named = [...line.toLowerCase().split(/[^\p{L}\p{N}:'’-]+/u), ...said.parts.map((p) => p.text.toLowerCase())].some(
      (w) => w.length > 1 && !everyday(w) && !!names(w)?.length,
    ),
    /** It acts on the market on screen, or it only waits for the rest of a new trade. An answer about the past or about which trade stays as it is. */
    onScreen = draft ? 'market' in draft && draft.market === here : said.problems.some((p) => p.field === 'stop' || p.field === 'size');
  if (!brief && (opens || onScreen) && TELLS.test(line) && !LET_US.test(line))
    return asks(said, 'account', 'That sounds like a story about someone else, not an order to prepare.');
  if (!named && onScreen) {
    // Read as if nothing had been named, "palladium long $300" became a Bitcoin long, because Bitcoin was on the chart.
    const strange = strangeMarket(compileSpokenNumbers(line));
    if (
      strange &&
      !names(strange)?.length &&
      !(said.problems.length === 1 && !said.next.length && said.problems[0]!.words.includes(`“${strange}`))
    )
      return asks(said, 'market', `No market here is called “${strange}”.`);
  }
  // "Sell porsche" has few words, and its market isn't the one on the chart either. What follows is about whole sentences.
  if (brief) return said;
  const more = MORE.test(line);
  if (!opens && !more) return said;

  const text = compileSpokenNumbers(line.replace(/[’‘]/g, "'")),
    low = text.toLowerCase(),
    // "120 of my own on ether" is no trade of 120 ether either.
    size = draft?.do === 'open' && (draft.size.in === 'quote' || draft.size.in === 'base') ? bare(draft.size.amount) : null,
    /** That number became the size of the trade, here or in what is offered. */
    sized = (n: string | null): n is string =>
      n !== null &&
      (size !== null ? size === n : said.problems.some((p) => p.words.includes(`$${num(parse(n))}`)) || said.next.some((x) => holds(x, n)));

  if (TURNS.test(low))
    return asks(said, 'account', 'I didn’t understand all of that, so nothing was prepared. Say one thing in a short line.');

  const won = amountIn(WON.exec(low)),
    lost = amountIn(LOSS_BEFORE.exec(low) ?? LOSS_AFTER.exec(low));
  if (sized(won) || (won !== null && sized(lost)))
    return asks(said, 'stop', 'An exit is a price here, not an amount won or lost. Say the stop and the target as prices.');
  if (sized(lost)) {
    const base = draft?.do === 'open' ? look.market(draft.market)?.base : null;
    return asks(
      said,
      'size',
      `Is $${num(parse(lost))} what you may lose, or the size of the trade?`,
      draft?.do === 'open' && base
        ? [...(draft.stop === 'none' ? [] : [lineOf(draft, `risk $${lost}`, base)]), lineOf(draft, `$${lost}`, base)]
        : [],
    );
  }

  const own = amountIn(OWN_AFTER.exec(low) ?? OWN_BEFORE.exec(low) ?? OWN_FROM.exec(low));
  if (sized(own)) {
    const times =
      draft?.do === 'open' ? draft.leverage : said.parts.map((p) => /^(\d+(?:\.\d+)?)× leverage$/.exec(p.means ?? '')?.[1]).find(Boolean);
    if (!times) return asks(said, 'size', MARGIN_SIZE);
    const all = bare(written(mul(parse(own), parse(times)))),
      words = `$${num(parse(own))} of your own at ${bare(times)}× is a trade of $${num(parse(all))}.`;
    if (draft?.do === 'open') {
      const base = look.market(draft.market)?.base;
      return asks(said, 'size', `${words} Is that right?`, base ? [lineOf(draft, `$${all}`, base)] : []);
    }
    return {
      ...said,
      problems: said.problems
        .slice(0, 1)
        .map((p) => ({ ...p, words: p.field === 'stop' ? `${words} ${p.words}` : `${words} Is that right?` })),
      next: said.next.filter((x) => holds(x, own)).map((x) => x.replace(new RegExp(`\\$${own.replace('.', '\\.')}(?![\\d.])`), `$${all}`)),
    };
  }
  // "Own" somewhere else in the sentence may be the money, or only "on my own". Both sizes are offered, the typed one first.
  if (draft?.do === 'open' && draft.size.in === 'quote' && size !== null && OWN_AT_ALL.test(low) && inLine(low, size)) {
    const base = look.market(draft.market)?.base,
      sizes = [size, ...(draft.leverage ? [bare(written(mul(parse(size), parse(draft.leverage))))] : [])];
    return asks(
      said,
      'size',
      `Is $${num(parse(size))} your own money, or the size of the trade?`,
      base ? [...new Set(sizes)].map((x) => lineOf(draft, `$${x}`, base)) : [],
    );
  }

  const side = more && TO_THE_OPEN.exec(low)?.[1];
  if (
    side &&
    !low
      .split(/[^\p{L}\p{N}:-]+/u)
      .some((w) => w !== 'long' && w !== 'short' && names(w)?.length && s.pos.some((p) => names(w)!.some((m) => m.id === p.market)))
  ) {
    const dir = side === 'long' ? 1 : -1,
      much = /\$?\d+(?:\.\d+)?/.exec(low)?.[0].replace('$', ''),
      open = s.pos.filter((p) => p.dir === dir);
    if (!open.length) return asks(said, 'market', `You have no open ${side}.`);
    const which = whichOf(
      'Which trade?',
      open.map((p) => `add ${much ? `$${much} ` : ''}to ${coinOf(p.market).toLowerCase()}`),
    );
    return asks(said, 'market', which.words, which.next);
  }
  return said;
}
/** The sentence has this number as it is. One the reader has multiplied by the leverage already isn't in it. */
const inLine = (low: string, n: string): boolean => new RegExp(`(?<![\\d.,])${n.replace('.', '\\.')}(?![\\d.,]*\\d)`).test(low);
const holds = (line: string, n: string): boolean => new RegExp(`\\$${n.replace('.', '\\.')}(?![\\d.])`).test(line);
