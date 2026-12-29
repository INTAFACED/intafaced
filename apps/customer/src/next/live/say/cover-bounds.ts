/**
 * Where a trade ends, said in what it wins or loses: "exit my Bitcoin long if it loses $18, or lock in profit once it makes $35", "raus, wenn 20 Prozent der
 * Margin weg sind". And what is said before the order or in one breath for several: "with 2x leverage and a stop at 105, go short …", "300 at 0.90, 300 at
 * 1.00". Put in the plain words the reader that goes word by word knows, and only where every word that is left has its place; otherwise it stays as it was.
 */
import { patterned } from './patterns';
import { inOneBreath } from './cover-breath';
import { compileSpokenNumbers } from './numbers-spoken';
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { sameThing } from './cover-same';
import { swapped } from './cover-swap';
import { wishes } from './cover-wishes';

const re = (body: string, flags = 'iu'): RegExp => patterned(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  names = (sentence: string): string[] => [...sentence.matchAll(re(NAMES, 'giu'))].map((m) => m[0]),
  same = (all: readonly string[]): boolean => new Set(all.map((x) => x.toLowerCase())).size === 1;

/** So many dollars, or so much of the margin. A bare percentage is neither: of what, only they can say. */
const MUCH = `(?:[-–−+] ?)?(?:\\$ ?(?<d>${NUMBER})|(?<n>${NUMBER}) ?(?:\\$|dollars?|bucks|usdc?)|(?<p>${NUMBER}) ?(?:%|percent|prozent) (?:(?:gewinn|profit|plus|gains?|verlust|loss|up|of|on|der|von|vom|auf|die|dem|meiner|my|the|its|own|eigenen|eingesetzten?|ihrer|seiner|dieser|used|posted|meine|meinem) )*(?:margin|marge|sicherheit|collateral|stake|einsatz(?:es)?))`,
  IF = '(?:if|when|once|whenever|as soon as|wenn|sobald|falls)',
  IT =
    "(?:it|that|this|i|we|the (?:trade|position|long|short)|er|ich|es|das|wir|der (?:trade|long|short)|die position)(?:[’']?(?:s|m|ve))?",
  AT = '(?:(?<=(?:or|oder|and|und|[,:]) )|(?:at|bei|on|with|mit|auf|ab|after|nach) (?:an? |einem |etwa |about )?)',
  WINS = '(?:(?:hits?|reach(?:es)?|erreicht) |(?<=(?:profits?|gains?|gewinne?)(?: (?:on|from|of|bei|von) [^,;.]{3,30})? )(?:at|bei|on) )',
  LOSS: readonly RegExp[] = [
    // "Bei minus 15", as the figures are written before this.
    re(`(?:at|bei|on|ab) [-–−] ?(?<n>${NUMBER})(?! ?(?:%|percent|prozent|[\\d.,]))`, 'giu'),
    // "Cap any loss at $13", "den Verlust auf 13 Dollar begrenzen".
    re(
      `(?:(?:cap|limit|keep|hold|begrenz\\p{L}*|deckel\\p{L}*) )?(?:(?:any|the|my|den|die|meinen?|all|mögliche[nr]?) )*(?:loss(?:es)?|verluste?) (?:at|to|auf|bei|under|unter) (?:höchstens |maximal |at most )?${MUCH}(?: (?:begrenzen|deckeln|limitieren|beschränken|begrenzt|halten|or less))?`,
      'giu',
    ),
    re(`(?:an? |ein(?:en)? |nen )?(?=[^,;.]{1,24}(?:margin|marge|stake|einsatz))${MUCH} (?:stopp?(?: loss)?|sl)`, 'giu'),
    re(
      `${IF} ${IT} (?:(?:is|am|has|have|ever|ist|bin|hat) )?(?:either |entweder )?(?:loses?|lost|losing|down|minus)(?: by)? ${MUCH}`,
      'giu',
    ),
    re(`${IF} (?:i|we|the (?:trade|position)) (?:drops?|falls?|swings? down)(?: by)?(?: (?:another|a further))? ${MUCH}`, 'giu'),
    re(`${IF} (?:down|under)(?: by)? ${MUCH}`, 'giu'),
    re(
      `${IF} ${MUCH} (?:gets? |is |are |has )?(?:eaten|burned|burnt|lost|used up|wiped|gone|goes|melts?|evaporates?|vanish(?:es)?|disappears?|verdampf(?:t|en)|(?:weg|dahin)?schm(?:e|i)lz(?:t|en)|verschwind(?:et|en)|wegfall(?:t|en)|(?:verloren|flöten|drauf|dahin) geh(?:t|en))(?: (?:up|away|out|off))?`,
      'giu',
    ),
    re(
      `${IF} (?:i|we|ich|it) (?:drops?|falls?|verliere) ${MUCH}(?=[,;]? (?:or |oder |and )?(?:cash|take|target|lock|bank|book|nimm|kassier))`,
      'giu',
    ),
    // "If it drops $12 or hits +$28": beside what it wins, what it loses.
    re(
      `${IF} it (?:drops?|falls?|slips?) ${MUCH}(?= (?:or|oder) (?:it )?(?:hits|makes|reaches|is up|gains|climbs|rises|jumps|swings) )`,
      'giu',
    ),
    re(`${AT}(?:minus |loss of |verlust von |[-–−] ?)${MUCH}`, 'giu'),
    re(`${AT}${MUCH} (?:of )?(?:loss|verlust\\p{L}*|minus|miesen?)`, 'giu'),
    // "Stop it out at 22% of margin".
    re(
      `(?<=stopp?(?:ed|s|en)?(?: ?loss)?(?: out)?(?: [\\p{L}&-]+){0,4} )(?:at|bei|on|auf) (?=[^,;.]{1,24}(?:margin|marge|stake|einsatz))${MUCH}`,
      'giu',
    ),
    re(`(?:verliert|verlieren)(?: (?:mein|der|the|my) [\\p{L}&-]+(?: ?(?:long|short|trade|position))?)? ${MUCH}`, 'giu'),
    re(
      `${IF} ${MUCH} (?:(?:is|are|has been|have been|sind|ist) )?(?:lost|gone|weg|verloren|futsch|flöten|dahin|verbrannt|verschwunden|geschmolzen|aufgefressen|burned|burnt|aufgebraucht|loss|verlust|minus)(?: (?:sind|ist|is|are))?`,
      'giu',
    ),
    re(
      `${IF} ${IT} ${MUCH} (?:verliert|verliere|verloren (?:hat|habe)|im minus (?:ist|steht|liegt|bin)|minus (?:macht|ist|mache|hat)|(?:ins|im) minus (?:rutsch(?:t|e)|geh(?:t|e)|kipp(?:t|e))|loses?|hinten (?:ist|liegt))`,
      'giu',
    ),
  ],
  GAIN: readonly RegExp[] = [
    re(
      `(?<=(?:or|oder) (?:it )?)(?:climbs?|rises?|jumps?|swings?|goes) (?:up )?(?:by )?${MUCH} (?:in|into) (?:the )?(?:profit|green|plus)`,
      'giu',
    ),
    // "The second it hits +48% on margin", "sobald er plus 48 Prozent auf Margin schafft".
    re(
      `(?:the (?:second|moment|minute|instant)|${IF}) ${IT} (?:hits?|reach(?:es)?|makes?|is at|erreicht|schafft|macht) (?:\\+ ?|plus )${MUCH}(?: (?:of )?(?:profit|gewinn))?`,
      'giu',
    ),
    re(`${IF} ${IT} (?:\\+ ?|plus )${MUCH}(?: gewinn)? (?:hat|macht|schafft|erreicht|bringt|ist|steht)`, 'giu'),
    re(
      `(?:book|lock(?:ing)? in|bank|take|secure|sicher[en]?|nimm)(?: (?:an?|the|einen?|den))? ${MUCH} (?:of |in )?(?:profit|gains?|gewinn|plus)`,
      'giu',
    ),
    re(`(?<=(?:sicher|nimm|kassier|hol|streich)[^,;.]{0,40} )${MUCH} (?:gewinn|plus|profit)`, 'giu'),
    re(`(?:an? |ein(?:en)? |nen )?(?=[^,;.]{1,24}(?:margin|marge|stake|einsatz))${MUCH} (?:profit )?(?:target|ziel|tp)`, 'giu'),
    re(
      `(?:the moment|as soon as|once|when|sobald) (?:i[’'\\u2019]?m|i am|it[’'\\u2019]?s|it is) (?:up )?${MUCH}(?: up)?(?: (?:on|auf) (?:my )?(?:margin|marge))?`,
      'giu',
    ),
    re(`(?:hits?|reach(?:es)?|makes?|wins?|gains?|macht|erreicht) (?:\\+ ?)?${MUCH} (?:of |in )?(?:profit|gains?|gewinn|plus)`, 'giu'),
    re(
      `${IF} ${IT} (?:(?:is|am|has|have|ever|ist|bin|hat) )?(?:either |entweder )?(?:makes?|made|making|(?:swings? |goes |climbs )?up|gains?|gained|earns?|earned|plus|ahead)(?: by)? ${MUCH}(?: (?:of |in )?(?:profit|gains?|plus))?`,
      'giu',
    ),
    re(`${IF} (?:up|ahead)(?: by)? ${MUCH}`, 'giu'),
    // "Once 50% on margin are reached", "sobald +45% on margin drauf stehen".
    re(
      `${IF} (?:${IT} )?(?:\\+ ?)?(?=[^,;.]{1,24}(?:margin|marge|stake|einsatz))${MUCH} (?:(?:gewinn|profit|plus) )?(?:erreicht|drauf|steht|stehen|macht|reached|made|on it)(?: (?:sind|ist|hat|habe|steht|stehen|are|is))*`,
      'giu',
    ),
    re(
      `(?:cash(?:ing)? (?:me )?(?:out|in)|take profits?|book (?:it|profits?)|abkassieren|mitnehmen|gewinne? (?:mitnehmen|sichern)|mitnahme|ziel|target)(?: (?:it|me))? (?:at|bei|auf|on) (?=[^,;.]{1,24}(?:margin|marge|stake|einsatz))${MUCH}`,
      'giu',
    ),
    re(`${WINS}\\+ ?${MUCH}`, 'giu'),
    re(`${WINS}(?=[^,;.]{1,24}(?:margin|marge|stake|einsatz))${MUCH}`, 'giu'),
    re(`${IF} ${MUCH} (?:drin|gemacht|verdient|gewonnen|in the bag|made|gained)(?: (?:sind|ist|are|is))?`, 'giu'),
    re(`${AT}(?:plus |(?:profit|gain|gewinn) (?:of|von) |\\+ ?)${MUCH}(?: (?:of |in )?(?:profit|gains?|gewinn|plus))?`, 'giu'),
    re(`${AT}${MUCH} (?:of |in )?(?:profit|gains?|gewinn(?:ziel|grenze)?|plus|up)`, 'giu'),
    re(
      `${IF} ${IT} ${MUCH} (?:macht|mache|verdient|gewinnt|schafft|schaffe|einbringt|einfährt|(?:gewinn|plus|profit) (?:habe|schafft|mache|einbringt|einfährt|erreicht|drin (?:hat|habe|sind))|im plus (?:ist|steht|liegt|bin)|(?:plus|gewinn) (?:macht|hat|ist|bringt)|vorne (?:liegt|ist))`,
      'giu',
    ),
  ],
  /** Said without its unit or its "if", beside another end that has them: "if I lose twelve bucks, cash in at thirty-two up", "if it loses $11 or wins $29". */
  BESIDE: readonly (readonly ['stop' | 'target', RegExp])[] = [
    ['target', re(`(?<=(?:or|oder) )(?:up|plus|im plus) ${MUCH}`, 'giu')],
    ['stop', re(`(?<=(?:or|oder) )(?:down|minus|im minus) ${MUCH}`, 'giu')],
    [
      'target',
      re(
        `(?<=(?:or|oder) )(?:bei )?${MUCH} (?:im plus|in profit|up|plus|gewinn|profit)(?: (?:liegt|ist|macht|steht|bin|erreicht))?`,
        'giu',
      ),
    ],
    [
      'stop',
      re(
        `(?<=(?:or|oder) )(?:bei )?${MUCH} (?:im minus|ins minus|down|minus|verlust|loss)(?: (?:liegt|ist|macht|steht|bin|rutscht))?`,
        'giu',
      ),
    ],
    [
      'target',
      re(
        `(?:at|once i[’'\\x27]?m|when i[’'\\x27]?m|bei) \\$?(?<n>${NUMBER})(?: ?(?:\\$|dollars?|bucks))? (?:up|plus|ahead|im plus)`,
        'giu',
      ),
    ],
    [
      'stop',
      re(`(?:at|once i[’'\\x27]?m|when i[’'\\x27]?m|bei) \\$?(?<n>${NUMBER})(?: ?(?:\\$|dollars?|bucks))? (?:down|minus|im minus)`, 'giu'),
    ],
    ['target', re(`(?<=(?:or|oder|and|und) (?:it |if it |er |es )?)(?:wins?|makes?|gains?|earns?|macht|gewinnt|verdient) ${MUCH}`, 'giu')],
    ['stop', re(`(?<=(?:or|oder|and|und) (?:it |if it |er |es )?)(?:loses?|costs?|verliert|kostet) ${MUCH}`, 'giu')],
    ['stop', re(`${IF} (?:it|i|er|es) (?:drops?|falls?|slips?|fällt) (?:um |by |another |a further )?${MUCH}`, 'giu')],
    [
      'target',
      re(
        `${IF} (?:it|i|er|es) (?:hits?|swings? up|climbs?|rises?|reaches|jumps?|steigt) (?:um |by |to )?(?:\\+ ?)?${MUCH}(?: (?:of )?(?:profit|gain|gewinn|plus))?`,
        'giu',
      ),
    ],
  ],
  /** "… or exit at 135", "or kill it if price climbs to 407": which of the two that is, the other end says. */
  EITHER = patterned(
    `(?<!\\p{L})(?:exit|raus|out|cut|kill|dump|close|bail(?: out)?|schließen|zu|stop(?: it)? out|ausstoppen|drop|ditch)(?: (?:it|me|out|the trade))* (?:(?:at|bei|auf|@) |${IF} (?:the )?(?:price|it|kurs|er|es|der kurs) (?:hits?|climbs?|dips?|falls?|drops?|rises?|goes|gets|touches|reaches)(?: (?:back|down|up))*(?: to)? )\\$?(?<v>\\d[\\d.,]*\\d|\\d)(?! ?(?:%|percent|prozent|\\$|dollars?|bucks|usd|x(?!\\p{L})|[\\d]))|(?<!\\p{L})(?:auf|bei) (?<w>\\d[\\d.,]*\\d|\\d) (?:fällt|steigt|sinkt|klettert|ausstoppen|raus)(?!\\p{L})`,
    'giu',
  ),
  PRICED = patterned(
    `(?<!\\p{L})(?<k>stopp?(?:ing|ed)?(?:[- ]?loss)?|sl|target|ziel|tp|tak(?:e|ing) profits?|cash(?:ing)? out|bail(?:ing)?(?: out)?)(?: (?:it|me|out|enger|tighter|hoch|runter|down|up|nach))* (?:at|bei|auf|to|@) \\$?(?<v>\\d[\\d.,]*\\d|\\d)(?! ?(?:%|percent|prozent|\\$|dollars?|bucks|usd|x(?!\\p{L})|[\\d]))`,
    'giu',
  );
/** What may be left of a sentence that only says where the trade ends. */
const ENDS =
    /^(?:of|from|out|get|gets|me|close|exit|bail|shut|sell|take|taking|taken|profits?|lock|locking|book|secure|in|if|or|and|und|oder|bei|beim|meine[mnr]?|mein|raus|automatisch|automatically|auto|schließen|schließe?|schliess\p{L}*|zu|mach|mache|dicht|on|my|the|once|when|sobald|wenn|stopp?|put|set|setz|setze|leg|an?|with|mit|it|please|bitte|either|entweder|gewinne?|mitnehmen|sichern|nimm|einen?|de[nmr]|die|das|at|for|to|target|ziel|cut|loss|losses|automatic|exits?|geh|hol|mich|soll|should|bot[eh]|für|auf|cash|end|then|dann|stell\p{L}*|macht|hat|habe|verliert|verkauf\p{L}*|he|er|es|sie|ich|i|im|m|am|bin|done|fertig|beenden?|sicher[en]?|absichern|ab|protect|guard|schütz\p{L}*|lock|its|get|trigger|own|down|up|kill|kick|pull|plug|ripcord|ring|register|bank|bag|tape|call|day|stecker|rei(?:ß|ss)leine|notbremse|kapp\p{L}*|abkassieren|kassier\p{L}*|eintüten|einsacken|einstreichen|abdrehen|schmei(?:ß|ss)\p{L}*|wirf|werf\p{L}*|rauswerfen|rausschmeißen|raushauen|beende[nt]?|aussteigen|steig\p{L}*|stoppen?|stopp?|laufende\p{L}*|running|leveraged|gehebelte\p{L}*|offene\p{L}*|open|einzige\p{L}*|only|sofort|direkt|gleich|immediately|möchte|will|want|would|like|höchstens|spätestens|dump|ditch|liquidate|flatten|wenn|falls|feierabend|schluss|ist|is|ganze\p{L}*|whole|von|gains?|win|wins|bringe?n?|holen|ein|her|completely|komplett|wieder|dann|so|also|here|loswerden|tonight|heute|me|unload|entirely|kasse|machen|kasse|scheine?|it's|there|hey|ok|okay|aus|einfährt|erreicht|rutscht|liegt|steht|lassen|lass|soll|sollen|grab|sell|selling|because|hits?|or|automatisch\p{L}*|auto|closed?|nach|oben|unten|gemacht|zumachen|dichtmachen|halt|zieh|mitnahme|gewinnmitnahme|damit|einstreichen|auto-?close|verlust|gewinn|nehme?n?|nehmt|tighten|move|raise|lower|enger|tighter|nachziehen|ziehen|trade|position|cap|limit|begrenzen|second|moment|werden|wird|realisieren|vom)$/iu,
  LEAD =
    /(?:[,;:–—-]|\s|(?<!\p{L})(?:cut(?: it)?|bail(?: (?:out|me out))?|ring(?:ing)? the register|aussteigen|ausstieg|schluss|mitnehmen|kill it|dump it|and|or|und|oder|but|aber|with|mit|stopp?(?:ing|ed)?(?:[- ]?loss)?(?: (?:it|me|out))*|sl|tp|exit|raus|(?:get|bail|cash|cashing)(?: me)? out|cash(?:ing)? in|out|close(?: it)?(?: (?:for|in|with|at) (?:a )?profit)?|(?:take|taking|lock in|locking in|book|booking|secure|securing) (?:the |my )?(?:profits?|gains?)|gewinne? (?:sichern|mitnehmen)|(?:nimm|sicher) (?:den )?gewinne?(?: mit)?|an?|einen?|ein|target|ziel))+$/iu,
  /** "… at 60 dollars plus take it": the deed, said after the price. */
  AFTER = /^(?:[\s,]|(?<!\p{L})(?:raus|mitnehmen|aussteigen|get out|out|bail|take (?:it|profits?)|dann|then)(?!\p{L}))+/iu,
  /** A margin is only behind a trade: "bei Bitcoin", "on my ETH". */
  MINE_BARE = patterned(
    `(?:(?<!\\p{L})(?:my|the|mein\\p{L}*|de[nrm]|die|das|beim?|on|of|in|im) )*(?<![\\p{L}\\d])(?<x>${NAMES})(?<k>)(?![\\p{L}\\d])`,
    'iu',
  ),
  MINE_IN = patterned(
    `(?:(?<!\\p{L})(?:on|of|from|out of|in|for|bei|beim|aus|auf|in|im|vom|von|mit|für) )?(?:(?<!\\p{L})(?:my|the|mein\\p{L}*|de[nrm]|die|das) )?(?:(?<!\\p{L})(?:open|running|laufenden?|laufende[rs]?|offenen?|leveraged|gehebelten?) )?(?<![\\p{L}\\d])(?<x>${NAMES})(?:[- ](?<k>longs?|shorts?|\\p{L}*trade|position|bet|wette))?(?![\\p{L}\\d])`,
    'iu',
  ),
  MINE = patterned(
    `(?:(?<!\\p{L})(?:my|the|mein\\p{L}*|de[nrm]|die|das|beim|on|of) )?(?<![\\p{L}\\d])(?<x>${NAMES})[- ](?<k>longs?|shorts?|\\p{L}*trade|position|bet|wette)(?!\\p{L})`,
    'iu',
  );
interface End {
  readonly from: number;
  readonly to: number;
  readonly is: 'stop' | 'target';
  readonly how: string;
  readonly priced: boolean;
}
export function ends(sentence: string): readonly End[] {
  const found: End[] = [];
  const add = (one: End): void => {
    // Two that lie over each other are one: the longer of the two says more.
    const over = found.findIndex((x) => x.from < one.to && one.from < x.to);
    if (over < 0) found.push(one);
    else if (one.to - one.from > found[over]!.to - found[over]!.from) found[over] = one;
  };
  for (const [is, of] of [
    ['stop', LOSS],
    ['target', GAIN],
  ] as const)
    for (const one of of)
      for (const m of sentence.matchAll(one)) {
        const { d, n, p } = m.groups as Record<'d' | 'n' | 'p', string | undefined>,
          much = p
            ? `${p.trim()}${/\d$/.test(p) ? '%' : ' percent'} of margin`
            : `a ${is === 'stop' ? 'loss' : 'profit'} of ${(d ?? n)!.trim()} dollars`;
        add({ from: m.index, to: m.index + m[0].length, is, how: `${is} at ${much}`, priced: false });
      }
  if (!found.length) return [];
  if (found.length === 1 && !found[0]!.how.endsWith('margin'))
    for (const [is, one] of BESIDE)
      for (const m of sentence.matchAll(one)) {
        const { d, n, p } = m.groups as Record<'d' | 'n' | 'p', string | undefined>;
        if (found.length === 1 && !p && is !== found[0]!.is && (m.index >= found[0]!.to || m.index + m[0].length <= found[0]!.from))
          found.push({ from: m.index, to: m.index + m[0].length, is, how: `${is} at a ${is === 'stop' ? 'loss' : 'profit'} of ${(d ?? n)!.trim()} dollars`, priced: false }); // prettier-ignore
      }
  for (const m of sentence.matchAll(PRICED)) {
    const is = /^(?:stop|sl|bail)/iu.test(m.groups!['k']!) ? 'stop' : 'target';
    if (!found.some((x) => x.from < m.index + m[0].length && m.index < x.to))
      found.push({ from: m.index, to: m.index + m[0].length, is, how: `${is} at ${m.groups!['v']!}`, priced: true });
  }
  if (found.length === 1)
    for (const m of sentence.matchAll(EITHER)) {
      if (found.length > 1 || (m.index < found[0]!.to && found[0]!.from < m.index + m[0].length)) continue;
      const is = found[0]!.is === 'stop' ? 'target' : 'stop';
      found.push({
        from: m.index,
        to: m.index + m[0].length,
        is,
        how: `${is} at ${m.groups!['v'] ?? m.groups!['w']!}`,
        priced: true,
      });
    }
  return found.sort((a, b) => a.from - b.from);
}
function bounds(typed: string): string {
  const sentence = compileSpokenNumbers(typed),
    now = theirs(sentence) ?? atEnds(sentence);
  return now === sentence ? typed : now;
}
/** The trade that is meant, taken out from wherever it was said ("if 30% of the margin on my BTC long are gone, …"), and then only ends and a deed are left. */
function theirs(sentence: string): string | null {
  const m = MINE_IN.exec(sentence);
  if (!m || !same(names(sentence)) || /\?\s*$/.test(sentence) || /(?<!\p{L})(?:coins?|münzen|spot)(?!\p{L})/iu.test(sentence)) return null;
  const g = m.groups!,
    without = `${sentence.slice(0, m.index)} ${sentence.slice(m.index + m[0].length)}`
      .replace(/ {2,}/g, ' ')
      .replace(/ (?=[,.;])/g, '')
      .trim(),
    of = ends(without);
  if (!of.length || of.length > 2 || (of.length === 2 && of[0]!.is === of[1]!.is)) return null;
  let left = without;
  for (const x of [...of].sort((a, b) => b.from - a.from)) left = `${left.slice(0, x.from)} ${left.slice(x.to)}`;
  if (names(left).length || !(left.match(/[\p{L}\d$%]+/gu) ?? []).every((x) => ENDS.test(x))) return null;
  // "Set" and "with a stop at" say no way, and "a long" that isn't theirs is a new one.
  if (
    !/(?<!\p{L})(?:my|mein\p{L}*|beim|the|de[nrm]|die|das)(?!\p{L})/iu.test(m[0]) &&
    !g['k'] &&
    !/(?<!\p{L})(?:close|zu\p{L}*|raus|out|exit|schließ\p{L}*|automatisch)(?!\p{L})/iu.test(left)
  )
    return null;
  const it = `my ${g['x']!} ${/long|short/iu.exec(g['k'] ?? '')?.[0].toLowerCase() ?? 'trade'}`;
  // A price beside dollars: each said whole, or 70 dollars won would stand there as a price of 70.
  return of.length === 2 && of[0]!.priced !== of[1]!.priced
    ? [...of]
        .sort((a, b) => a.is.localeCompare(b.is))
        .map((x) => `set the ${x.is} of ${it} to ${x.how.replace(/^(?:stop|target) at /, '')}`)
        .join(' and ')
    : `${it}: ${plainly(of)}`;
}
/** The stop before the target, and a price that is one said as such. */
const plainly = (of: readonly End[]): string =>
  [...of]
    .sort((a, b) => a.is.localeCompare(b.is))
    .map((x) => x.how)
    .join(', ');
function atEnds(sentence: string): string {
  const of = ends(sentence);
  if (!of.length || of.length > 2 || (of.length === 2 && of[0]!.is === of[1]!.is) || !same(names(sentence)) || /\?\s*$/.test(sentence))
    return sentence;
  const plain = [...of].sort((a, b) => a.is.localeCompare(b.is)).map((x) => x.how);
  let rest = '',
    at = 0;
  for (const x of of) {
    rest += `${sentence.slice(at, x.from)} § `;
    at = x.to;
  }
  rest += sentence.slice(at);
  const mine = MINE.exec(rest) ?? (/(?<!\p{L})(?:coins?|münzen|spot|buy|kauf\p{L}*)(?!\p{L})/iu.test(rest) ? null : MINE_BARE.exec(rest)),
    left = (mine ? rest.replace(mine[0], ' ') : rest).match(/[\p{L}\d$%]+/gu) ?? [],
    kind = mine && /long|short/iu.exec(mine.groups!['k']!)?.[0].toLowerCase(),
    it = mine ? `my ${mine.groups!['x']!} ${kind ?? 'trade'}` : null;
  if (it && left.every((x) => ENDS.test(x))) return `${it}: ${plainly(of)}`;
  // "… and cash out at": what led to it goes with it.
  const kept = rest
    .split('§')
    .map((part, i, all) =>
      (i < all.length - 1 ? part.replace(LEAD, '') : part.replace(/^[\s.!,]+$/u, '')).replace(i > 0 ? AFTER : /^$/u, ' '),
    )
    .filter((part) => part.trim().length > 0)
    .join(' ')
    .replace(/[\s.!,;]+$/u, '')
    .trim();
  if (!kept || !names(kept).length) return sentence;
  if (
    it &&
    /(?<!\p{L})(?:margin|sicherheit|collateral|leverage|\p{L}*hebel)(?!\p{L})/iu.test(kept) &&
    /(?<!\p{L})(?:my|mein\p{L}*|beim|the|de[nrm])(?!\p{L})/iu.test(kept)
  )
    return `${kept} and ${of.map((x) => `set the ${x.is} of ${it} ${x.how.replace(/^(?:stop|target) /, '')}`).join(' and ')}`;
  return !/(?<!\p{L})(?:my|mein\p{L}*|beim|close|exit|cancel|sell all|schlie(?:ß|ss)\p{L}*)(?!\p{L})/iu.test(
    kept.replace(/of my (?:own|margin|money)[^,]*/iu, ''),
  ) &&
    /(?<!\p{L})(?:long|short(?:e|en)?|buy|kauf\p{L}*|shares?|aktien?)(?!\p{L})/iu.test(kept) &&
    (re(NUMBER).test(kept) ||
      /(?<!\p{L})(?:single|one|einzelne[nr]?|eine[nr]?) (?:[\p{L}&]+[- ]){0,2}(?:shares?|aktie|barrel|ounce|unze)(?!\p{L})/iu.test(kept))
    ? `${kept}, ${plain.join(', ')}`
    : sentence;
}

const TIMES: Readonly<Record<string, string>> = { double: '2x', triple: '3x', doppeltem: '2x', dreifachem: '3x', zweifachem: '2x', vierfachem: '4x', fünffachem: '5x' }; // prettier-ignore
/** "At double leverage, short …", "with 2x leverage and a stop at 105, go short …": how, said before what. */
const BEFORE = patterned(
    `^(?:with|at|using|on|mit|bei) (?<how>[^;:!?]{2,70}?), (?<deed>(?:please |bitte )?(?:(?:go|geh|open|put|öffne) [^;:!?]*?(?:long|short)|short|long|buy|kauf\\p{L}*|shorte)(?!\\p{L})[^;:!?]*)$`,
    'iu',
  ),
  HOW = /(?:\dx|leverage|hebel|stopp?|target|ziel|margin)/iu;
const first = (sentence: string): string => {
  const said = sentence
      .replace(
        /(?<!\p{L})(double|triple|doppeltem|dreifachem|zweifachem|vierfachem|fünffachem) (?=leverage|hebel)/giu,
        (_, x: string) => `${TIMES[x.toLowerCase()]!} `,
      )
      .replace(/(?<!\p{L})using (?=(?:only |just |about |a )?(?:\$ ?)?\d|double|triple)/giu, 'with ')
      .replace(/(?:,? and |, )?(?<!\p{L})taking profits? at (?=\$?\d)/giu, ', target at ')
      .replace(/(?:,? and |, )?(?<!\p{L})stopping(?: (?:it |me )?out)? at (?=\$?\d)/giu, ', stop at '),
    m = BEFORE.exec(said);
  if (!m?.groups || !HOW.test(m.groups['how']!)) return said;
  return `${m.groups['deed']!.replace(/[\s.!,]+$/u, '')} with ${m.groups['how']!}`;
};

/** "Add $140 margin to my Tesla short and put a 3.5% stop on it": there is one thing it can be. */
const ON_IT = /(?<=(?:stopp?|target|ziel|margin|sicherheit)[^,.;]{0,12}) (?<how>on|to|for|from|of) it(?=[\s,.!]*$)/iu;
const itIs = (sentence: string): string => {
  const it = ON_IT.exec(sentence),
    mine = it && MINE.exec(sentence.slice(0, it.index));
  return it && mine && same(names(sentence)) && !/(?<!\p{L})(?:coins?|münzen|spot)(?!\p{L})/iu.test(sentence)
    ? `${sentence.slice(0, it.index)} ${it.groups!['how']!} my ${mine.groups!['x']!} ${mine.groups!['k']!}`
    : sentence;
};

/** "Steck das Geld, das frei wird, in echte Ether-Coins." */
const FREED =
  /(?:steck|pack|leg|investier|schieb|tu)(?:e|en)? (?:mir )?(?:das|die|den|alles)(?: (?:freie|freiwerdende|ganze))? ?(?:geld|kohle|erl(?:ö|oe)s|betrag|summe)?,? (?:das|die|der|was) (?:(?:dabei|dadurch|dann|daraus) )?(?:frei|rein|raus|rum|übrig)[- ]?(?:wird|kommt|bleibt|werdende),? (?:direkt |komplett |gleich )?(?:in|für)(?!\p{L})/iu;

/**
 * "… and yeet it into SUI coins", "… und das ganze Cash direkt in echte Litecoins stecken": what the sale before it brings in, and what is sold, both in plain
 * words. Every word on both sides has to be known here, or the sentence stays as it was.
 */
const CASH =
    '(?:cash|money|geld|kohle|funds|coin sale|sale|erl(?:ö|oe)se?s?|proceeds|rückfluss(?:es)?|payouts?|rückflüsse|auszahlung|einnahmen|returns?|gegenwert|betrag|summe|takings|dollars?|every (?:last )?(?:penny|cent)|jeden cent|(?:every|jeder|jeden) (?:last )?(?:dollar|cent|penny|euro) (?:that |die |der |davon )?(?:comes back|zurückkommt|rauskommt)|(?:whatever|was)(?: (?:it|that|this|dabei|da|dann))? (?:returns|frees up|gets freed|is freed up|comes in|comes back|comes out|brings(?: in)?|raises|makes|rauskommt|reinkommt|frei wird))',
  INTO = patterned(
    `^(?<front>.{8,140}?)(?:,? (?:and|und)(?: (?:then|dann|danach))?|,(?: (?:then|dann|danach))?| then| dann) (?<mid>[^,;:.!?]{2,70}?) ?(?:in|into|to|für|for) (?<coin>(?:some |a bit of )?(?:real|actual|spot|physical|echte\\p{L}*)[- ])?(?<x>${NAMES})s?(?<c>[- ](?:coins?|münzen|tokens?))?(?: (?:stecken|packen|investieren|schieben|legen|anlegen|tauschen|umschichten|umtauschen|tun|schicken|umwandeln|um|an|rein|instead|stattdessen|with it|damit|please|bitte))*[\\s.!]*$`,
    'iu',
  ),
  FROM = patterned(
    `^(?<front>.{8,140}?)(?:,? (?:and|und)(?: (?:then|dann|danach))?|,(?: (?:then|dann|danach))?| then| dann) (?<mid>(?:hol|kauf|buy|get|grab)(?:e|en)? (?:mir |me )?[^,;:.!?]{2,60}?) ?(?<coin>(?:some |a bit of )?(?:real|actual|spot|physical|echte\\p{L}*)[- ])?(?<x>${NAMES})s?(?<c>[- ](?:coins?|münzen|tokens?))?[\\s.!]*$`,
    'iu',
  ),
  MOVED =
    /^(?:schieb|steck|pack|leg|investier|tu|schick|put|yeet|throw|move|roll|direct|funnel|shove|stick|sink|plough|stuff|channel|toss|chuck|invest|pour|park|send|swap|turn|convert|use|take|hol|kauf|buy|get|grab|lob|bung|sweep|dump|roll|slide|flip|whack|feed|plow|schicht|tausch|wechsel|wandel)(?:e|en)?$/iu,
  MONEY_WORDS =
    /^(?:the|those|these|dieses?|this|das|die|der|den|dem|des|all|of|it|that|them|everything|alles|ganze[nrms]?|komplette[nrms]?|gesamte[nrms]?|whole|entire|full|resulting|freed(?:[- ]?up)?|up|frei|gewordene[nrms]?|freigewordene[nrms]?|freie[nrms]?|von|vom|mit|from|with|for|für|out|daraus|davon|dafür|damit|direkt|direct(?:ly)?|gleich|sofort|straight|right|komplett|immediately|now|jetzt|then|dann|mir|me|just|back|half|hälfte|halbe[nrs]?|über|over)$/iu;
const SHUT_WORDS =
    /^(?:sell|sold|close|closing|dump|cash|out|exit|flatten|offload|unload|flog|ditch|kill|get|rid|cut|trim|liquidat(?:e|ing)|unload(?:ing)?|offload(?:ing)?|swap|move|kipp(?:e|en)?|hau(?:e|en)?|schmeiß(?:e|en)?|verkauf(?:e|en)?|schlie(?:ß|ss)(?:e|en)?|mach(?:e|en)?|stoß(?:e|en)?|stoss|loswerden|losschlagen|abstoßen|halbier(?:e|en)?|halve|lös(?:e|en)?|auflösen|auf|beende(?:n)?|gib|abgeben|ab|zu|dicht|raus|weg|platt|glatt|flat|glattstellen|please|bitte|now|jetzt|mal|my|mein(?:e[nmrs]?)?|the|die|der|das|de[nmr]|of|von|vom|off|all|alle|ganze[nrs]?|entire|whole|komplett(?:e[nrs]?)?|laufende[nrs]?|running|open|offene[nrs]?|current|just|direkt|sofort|own|i|ok|okay|so|hey|then|bei|beim|take|nimm|hol|leveraged|gehebelte[nrs]?|in|into|to|out|from|aus|cash)$/iu,
  COIN_WORDS = /^(?:coins?|münzen|tokens?|spot|real|actual|physical|echte[nrms]?|bestand|held)$/iu,
  TRADE_WORDS = /^(?:\p{L}*trade|long|short|position|bet|wette|perp|future)$/iu,
  HALF_WORD = re('half|hälfte|halbe[nrs]?|50 ?%|50 (?:percent|prozent)|fünfzig prozent|fifty percent', 'giu');
/** Null: it can't be put in plain words. An empty text: there it doesn't say whether the coins or the trade go. */
function soldPlain(whole: string): string | null {
  const front = whole.replace(patterned(`(?<![\\p{L}\\d])(?!coins)(${NAMES})s(?!\\p{L})`, 'giu'), '$1'),
    said = names(front);
  if (new Set(said.map((x) => x.toLowerCase())).size !== 1) return null;
  const words = (x: string): string[] => x.match(/[\p{L}\d%$]+(?:[.,]\d+)*/gu) ?? [],
    half = front.match(HALF_WORD) !== null || /(?<!\p{L})(?:halbier(?:e|en)?|halve)(?!\p{L})/iu.test(front),
    // "Thirty of my forty-five coins": the first figure goes, the second is what is there.
    rest = front.replace(re(NAMES, 'giu'), ' ').replace(HALF_WORD, ' '),
    figures = [...rest.matchAll(re(NUMBER, 'giu'))].map((m) => m[0].trim()),
    left = words(rest.replace(re(NUMBER, 'giu'), ' ')),
    coin = left.some((x) => COIN_WORDS.test(x)),
    trade = left.some((x) => TRADE_WORDS.test(x));
  if ((coin && trade) || !left.every((x) => SHUT_WORDS.test(x) || COIN_WORDS.test(x) || TRADE_WORDS.test(x))) return null;
  if (!left.some((x) => /^(?:sell|sold|close|closing|dump|cash|exit|flatten|offload|unload|flog|ditch|kill|rid|cut|trim|halbier|liquidat|swap|move|kipp|hau|schmeiß|halve|loswerden|verkauf|schlie|mach|sto|lös|auflösen|beende|gib|ab|raus|weg|take|nimm|hol)/iu.test(x))) return null; // prettier-ignore
  if (figures.length > 2 || (half && figures.length) || (trade && figures.length)) return null;
  if (figures.length === 2 && !patterned(`${figures[0]!} (?:of|von|mein\\p{L}*|der|my) `, 'iu').test(front)) return null;
  const x = said[0]!;
  if (!coin && !trade) return figures.length ? `sell ${figures[0]!} of my ${x}` : '';
  if (trade) return half ? `close half of my ${x} trade` : `close my ${x} trade`;
  return half ? `sell half of my ${x} coins` : figures.length ? `sell ${figures[0]!} of my ${x} coins` : `sell all of my ${x} coins`;
}
const proceeds = (sentence: string): string => {
  if (/\?\s*$|[:;]/.test(sentence)) return sentence;
  for (const one of [INTO, FROM]) {
    const m = one.exec(sentence)?.groups;
    if (!m) continue;
    const mid = m['mid']!.replace(patterned(`(?<!\\p{L})${CASH}(?!\\p{L})`, 'iu'), ' § '),
      left: readonly string[] = mid.match(/[\p{L}\d%$§]+/gu) ?? [],
      money = left.includes('§') || (one === INTO && left.some((x) => /^(?:it|them|that|alles|everything|davon|daraus)$/iu.test(x)));
    if (!money || !left.every((x) => x === '§' || MOVED.test(x) || MONEY_WORDS.test(x)) || /(?<!\p{L})free|my(?!\p{L})/iu.test(m['mid']!))
      continue;
    const front = soldPlain(m['front']!);
    if (front === null) continue;
    return `${front || m['front']!} and put ${/(?<!\p{L})(?:half|hälfte|halbe[nrs]?)(?!\p{L})/iu.test(mid) ? 'half of ' : ''}the proceeds into ${m['coin'] || m['c'] ? `${m['x']!} coins` : m['x']!}`;
  }
  return sentence;
};

/** "Sell 6 of my 12 spot SOL coins, keep the SOL long open and pull $140 margin out": the margin of that long. */
const COIN_AND_MARGIN = patterned(
  `^(?<a>(?:sell|verkauf\\p{L}*) [^,.;]*?(?<![\\p{L}\\d])(?<x>${NAMES})[- ](?:coins?|münzen)),? (?:and |und )?(?:keep|leave|lass(?:e)?|let) (?:my |the |den |meinen |mein )?(?<y>${NAMES})[- ](?<k>long|short|trade)(?: (?:open|running|run|laufen|offen|alone))*,? (?:and|und|but|aber) (?:pull|take|remove|withdraw|zieh(?:e)?|nimm|hol(?:e)?) (?<n>\\$ ?\\d[\\d.,]*|\\d[\\d.,]* ?(?:dollars?|bucks|\\$)) (?:of )?(?:margin|sicherheit)(?: (?:raus|out|ab|weg|(?:from|out of|off|aus|von) (?:it|ihm|that|dem)(?: raus| ab)?))*[\\s.!]*$`,
  'iu',
);
const besideIt = (sentence: string): string => {
  const g = COIN_AND_MARGIN.exec(sentence)?.groups;
  return g && g['x']!.toLowerCase() === g['y']!.toLowerCase()
    ? `${g['a']!} and remove $${g['n']!.replace(/[^\d.,]/g, '')} margin from my ${g['x']!} ${g['k']!}`
    : sentence;
};

const PARTS: Readonly<Record<string, string>> = { quarter: '25', viertel: '25', third: '33.33', drittel: '33.33', fifth: '20', fünftel: '20', tenth: '10', zehntel: '10', half: '50', hälfte: '50', halbe: '50' }; // prettier-ignore
/** "Rauswurf bei 278", "Gewinnmitnahme bei 3.860". */
const named = (sentence: string): string =>
  sentence
    // "Bei 22 Prozent Marginverlust": of the margin, lost.
    .replace(/(?<!\p{L})(margin|marge)[- ]?(verlust|minus|plus|gewinn)(?!\p{L})/giu, 'der $1 $2')
    // "If a quarter of the margin gets wiped out".
    .replace(
      /(?<!\p{L})(?:(?:an?|ein(?:e[mnrs]?)?|the|die) )?(quarter|viertel|third|drittel|fifth|fünftel|tenth|zehntel|half|hälfte|halbe) (?=(?:(?:of|der|von|meiner|its|my|the|eingesetzten|dem|on) )*(?:margin|marge)(?!\p{L}))/giu,
      (_, x: string) => `${PARTS[x.toLowerCase()]!}% `,
    )
    .replace(
      /(?<!\p{L})(?:Rauswurf|Rei(?:ß|ss)leine|Notbremse|Notausstieg|Notausgang|Absicherung|Ausstieg im Verlust)(?= (?:bei|auf|at) \$?\d)/giu,
      'Stop',
    )
    .replace(/(?<!\p{L})(?:Gewinnmitnahme|Kasse machen|Gewinne? sichern)(?= (?:bei|auf|at) \$?\d)/giu, 'Ziel');

export const inPlainWords = (sentence: string): string =>
  [sameThing, inOneBreath, named, first, swapped, proceeds, besideIt, wishes, itIs, bounds].reduce(
    (s, step) => step(s),
    sentence.replace(FREED, 'steck den Erlös in'),
  );
