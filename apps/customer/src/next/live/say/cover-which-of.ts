/**
 * All of theirs that a figure sets apart: "every trade at 10x or more", "everything that is down more than 20 dollars", "only the ones that have a stop".
 * And a word that says whether the coins or the trade of one market are meant: "the bitcoin I paid for", "the borrowed one". Which ones they are stands in
 * their account; each is put by its name, and where a word has no place in it, the sentence stays as it was.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { parse, ZERO, type Mine, type Pos } from './seen';
import { take } from './talk-words';
import type { Market } from '../../plug';

const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  FIG = '\\d[\\d.,]*\\d|\\d',
  MORE = '(?:more than|over|above|higher than|greater than|über|mehr als|größer als|beyond)',
  LESS = '(?:less than|under|below|lower than|unter|weniger als|kleiner als)',
  LEAST = '(?:at least|from|ab|mindestens)',
  WHO =
    "(?:,? ?(?:that|which|who|where|wo|die|der|das|with|mit|at|on|run|runs|running|runs at|run at|running at|running on|is|are|has|have|ist|sind|hat|haben|by|um|a|an|einem|leverage|leveraged|hebel|of|von|i|ich|laufen|läuft|it|it[’']?s|that[’']?s) ?)*",
  WHAT =
    '(?:(?:my|the|meine[rn]?|die|den|only|nur|of|open|offenen?|laufenden?) )*(?<kind>trades?|positions?|positionen?|longs?|shorts?|bets?|wetten?|ones|everything|anything|alles)',
  DEED =
    /(?<!\p{L})(?:close|shut|sell|exit|dump|kill|flatten|get rid of|get out of|end|schlie(?:ß|ss)e?n?|mach(?:e|en)?|verkauf(?:e|en)?|beende[nt]?|zu|zumachen|raus|dicht|weg|off|out|down|glattstellen)(?!\p{L})/giu,
  LITTLE =
    /^(?:all|alle|alles|every|each|jede[nrs]?|any|everything|please|bitte|now|jetzt|sofort|mal|mir|me|my|the|just|nur|only|of|and|und|dann|then|so|ok|okay|hey|yo|it|them|completely|komplett|immediately|right|away|today|heute|i|want|to|ich|will|möchte|again|for)$/iu;
interface Apart {
  readonly said: RegExp;
  of(p: Pos, n: bigint, g: Readonly<Record<string, string | undefined>>): boolean | null;
}
const than = (x: bigint, n: bigint, g: Readonly<Record<string, string | undefined>>): boolean =>
  g['more'] ? x > n : g['less'] ? x < n : g['down'] ? x <= n : x >= n;
const APART: readonly Apart[] = [
  {
    said: patterned(
      `${WHAT}${WHO} ?(?:(?<more>${MORE})|(?<less>${LESS})|(?<least>${LEAST}))? ?(?:a |an )?(?:leverage (?:of )?|hebel (?:von )?)?(?<n>${FIG}) ?(?<x>x|times|fach\\p{L}*|(?=leverage|hebel|or|oder|[\\s.!]*$))(?: ?(?:leverage|hebel))?(?: (?<up>or (?:more|higher|above|over)|and (?:up|above|more)|oder (?:mehr|höher|drüber)|und (?:mehr|höher))| (?<down>or (?:less|lower|below|under)|and (?:below|under|less)|oder (?:weniger|drunter|niedriger)))?(?: (?:laufen|läuft|haben|hat|sind|ist))*(?!\\p{L})`,
      'iu',
    ),
    of: (p, n, g) => ((g['more'] ?? g['less'] ?? g['least'] ?? g['up'] ?? g['down']) ? than(p.lev, n, g) : null),
  },
  {
    said: patterned(
      `${WHAT}${WHO} ?(?<way>down|losing|lost|up|making|winning|made)(?: money)?(?: by)? (?:(?<more>${MORE})|(?<less>${LESS})|(?<least>${LEAST})) \\$?(?<n>${FIG}) ?(?:\\$|dollars?|bucks|usdc?)?(?!\\p{L}|[\\d%]| ?(?:%|percent|prozent))`,
      'iu',
    ),
    of: (p, n, g) => won(p, n, g, /^(?:up|making|winning|made)$/iu.test(g['way']!)),
  },
  {
    said: patterned(
      `${WHAT}${WHO} ?(?:(?<more>${MORE})|(?<less>${LESS})|(?<least>${LEAST})) \\$?(?<n>${FIG}) ?(?:\\$|dollars?|bucks|usdc?)? ?(?:im |in the |in |of )?(?<way>minus|plus|verlust|gewinn|red|green|loss|profit)(?: (?:sind|ist|liegen|liegt|stehen|steht|haben|hat|machen))*(?!\\p{L})`,
      'iu',
    ),
    of: (p, n, g) => won(p, n, g, /^(?:plus|gewinn|green|profit)$/iu.test(g['way']!)),
  },
  {
    said: patterned(
      `${WHAT}(?:,? (?:that|which|who|die|der))? ?(?:(?:already|schon) )?(?<has>have|has|with|mit|haben|hat|(?:einen?|nen) |without|ohne)(?: (?:already|schon|got))? ?(?:(?:a|an|any|einen?|nen|their) )?(?<no>no |keinen? )?(?<is>stops?|stopp|targets?|ziele?)(?: (?:set|gesetzt|haben|hat|on them|drin))*(?!\\p{L})`,
      'iu',
    ),
    of: (p, _, g) => {
      const has = (/^s/iu.test(g['is']!) ? p.stop : p.target) !== null;
      return /without|ohne/iu.test(g['has']!) || g['no'] ? !has : has;
    },
  },
];
function won(p: Pos, n: bigint, g: Readonly<Record<string, string | undefined>>, up: boolean): boolean | null {
  if (p.profit === undefined) return null;
  const x = up ? p.profit : -p.profit;
  return x > ZERO && than(x, n, g);
}
export function apart(s: Mine, typed: string): string {
  if (/\?\s*$/.test(typed) || typed.length > 200 || s.unread || s.pos.length < 2) return typed;
  // "The two running trades that currently have a stop loss set": so many there have to be.
  const count = /(?<!\p{L})(?:(?:my|the|die|meine|all|alle|only|nur) )(?<n>two|three|four|zwei|beiden|drei|vier) (?=(?:(?:running|open|laufenden|offenen|current) )?(?:trades?|positions?|positionen|longs|shorts))/iu.exec(typed)?.groups!['n'], // prettier-ignore
    so = count && { two: 2, zwei: 2, beiden: 2, three: 3, drei: 3, four: 4, vier: 4 }[count.toLowerCase()],
    sentence = compileSpokenNumbers(count ? typed.replace(patterned(`(?<!\\p{L})${count} `, 'iu'), '') : typed)
      .replace(/(?<!\p{L})(?:currently|right now|aktuell|gerade|derzeit|running|laufenden|already|schon) /giu, '')
      .replace(/stopp?[- ]?loss(?:es)?/giu, 'stop')
      .replace(/(?:abgesichert|geschützt) (?:sind|ist)|(?:are |is )(?:protected|covered by a stop)/iu, 'einen Stop haben');
  if (!sentence.match(DEED) || /(?<!\p{L})(?:not|nicht|don[’']?t|except|außer|but|aber|keep|leave|half|hälfte|if|wenn|when|falls|once|sobald|put|set|give|setz|gib|stell|move|remove|cancel|lösch|streich)(?!\p{L})/iu.test(sentence)) return typed; // prettier-ignore
  for (const one of APART) {
    const m = one.said.exec(sentence);
    if (!m) continue;
    const g = m.groups!,
      left = `${sentence.slice(0, m.index)} ${sentence.slice(m.index + m[0].length)}`.replace(DEED, ' ').match(/[\p{L}\d%$]+/gu) ?? [];
    if (!left.every((x) => LITTLE.test(x))) continue;
    // One of them alone is told by other words.
    if (/^(?:trade|position|long|short|bet|wette)$/iu.test(g['kind']!) && !/(?<!\p{L})(?:every|each|any|jede\p{L}*|all\p{L}*)(?!\p{L})/iu.test(sentence)) continue; // prettier-ignore
    if (g['x'] === '' && !/leverage|hebel/iu.test(m[0])) continue;
    const n = g['n'] ? parse(g['n'].replace(/,(?=\d{3}(?!\d))/g, '').replace(',', '.')) : ZERO,
      those = s.pos.filter((p) => (/^longs?$/iu.test(g['kind']!) ? p.dir === 1 : /^shorts?$/iu.test(g['kind']!) ? p.dir === -1 : true)),
      is = those.map((p) => one.of(p, n, g));
    if (is.some((x) => x === null)) return typed;
    const go = those.filter((_, i) => is[i]);
    if (so && so !== go.length) return typed;
    return go.length
      ? go
          .map((p) => `close my ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`)
          .join(', ')
          .replace(/, (?=[^,]*$)/u, ' and ')
      : typed;
  }
  return typed;
}

const OWNED = patterned(
    `(?:(?:my|the|mein\\p{L}*|die|den|das) )?(?<x>${NAMES})(?:,? (?:that |which |die |den )?(?:i|ich|mir)(?:[’']ve)?(?: (?:have|habe|actually|really|wirklich|selbst|once|mal))* (?:bought(?: outright)?|paid for|own(?:ed)?(?: outright)?|gekauft(?: habe?)?|bezahlt(?: habe?)?|besitze|gehören|gehört|halte|hold outright)| (?:stash|pile|bags?|hoard|vorrat|without (?:any )?leverage|ohne hebel)),?`,
    'iu',
  ),
  UNLEVERED =
    /(?:(?:my|the|mein\p{L}*|die|den|das|dem) )?(?:unleveraged|unlevered|ungehebelte[nrms]?|leverage-free|hebelfreie[nrms]?|paid-for|bezahlte[nrms]?) /iu,
  LEVERED = patterned(
    `(?:(?:my|the|mein\\p{L}*|die|den|das|dem) )?(?:(?:borrowed|leveraged|levered|gehebelte[nrms]?|geliehene[nrms]?) (?<a>${NAMES})|(?<n>\\d+(?:\\.\\d+)?) ?x[- ](?<b>${NAMES})|(?<c>${NAMES}) (?:on (?:credit|margin|borrowed money|leverage)|auf (?:pump|kredit)))(?![\\p{L}\\d])(?! (?:coins?|münzen|long|short|trade|position))`,
    'iu',
  ),
  GIVES =
    /(?<!\p{L})(?:close|sell|shut|dump|exit|out|get rid|cash|kill|trim|cut|halve|half|verkauf\p{L}*|schlie(?:ß|ss)\p{L}*|zu|zumachen|raus|weg|dicht|abstoßen|halbier\p{L}*|hälfte)(?!\p{L})/iu;
/** The coins or the trade, by what is said of them, for somebody who has both in one market. */
export function whose(s: Mine, all: readonly Market[], sentence: string): string {
  if (!GIVES.test(sentence) || /(?<!\p{L})(?:coins?|münzen|spot|trades?|position|long|short|buy|kauf(?:e|en)?)(?!\p{L})/iu.test(sentence)) return sentence; // prettier-ignore
  const both = (name: string): Pos | null => {
    const ids = new Set(take(`my ${name}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id))));
    return s.coins.some((c) => ids.has(baseOf(c.market))) ? (s.pos.find((p) => ids.has(baseOf(p.market))) ?? null) : null;
  };
  const own = OWNED.exec(sentence);
  if (own && both(own.groups!['x']!)) return sentence.replace(own[0], `my ${own.groups!['x']!} coins`);
  const free = UNLEVERED.exec(sentence);
  if (free) {
    const name = patterned(`^(${NAMES})(?![\\p{L}\\d])`, 'iu').exec(sentence.slice(free.index + free[0].length))?.[1];
    if (name && both(name)) return sentence.replace(free[0] + name, `my ${name} coins`);
  }
  const lev = LEVERED.exec(sentence),
    x = lev && (lev.groups!['a'] ?? lev.groups!['b'] ?? lev.groups!['c'])!,
    p = x ? both(x) : null;
  if (lev && p && (!lev.groups!['n'] || parse(lev.groups!['n']) === p.lev)) return sentence.replace(lev[0], `my ${x!} trade`);
  return sentence;
}
