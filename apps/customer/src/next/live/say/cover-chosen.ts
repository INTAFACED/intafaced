/**
 * One of several of theirs, by what sets it apart: "whichever of my two losing trades is older", "between the Tesla short and the Ether short the one that is
 * in the red", "den mit dem kleinsten Hebel von meinen drei Longs". Which one that is stands in their account. It is put by its name into the plain order,
 * and only where everything that was said has its place in it; otherwise the sentence stays as it was.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { div, mul, ZERO, type Amount, type Look, type Mine, type Pos } from './seen';
import { take } from './talk-words';
import type { Market } from '../../plug';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  g = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'giu');
const LOSING = 'losing|losers?|red|bleeding|verlierern?|verlierer|verlierende[nr]?|rote[nr]?|verlust\\p{L}*|minus',
  WINNING = 'winning|winners?|green|profitable|gewinnern?|gewinner|gewinnende[nr]?|grüne[nr]?',
  KIND = '(?:trades?|positions?|positionen|longs?|shorts?|bets?|wetten?|ones|kryptos?|cryptos?|aktien(?:trades?)?|stocks?)';
/** What the one is that is meant, and by which figure of theirs it is found. */
interface Mark {
  readonly said: RegExp;
  /** The largest of these is the one. Null: it isn't one of them. */
  by(p: Pos, x: { readonly mark: Amount | null }): Amount | null;
  /** There may only be a single one. */
  readonly alone?: boolean;
}
const made = (p: Pos): Amount | null => p.profit ?? null,
  behind = (p: Pos, mark: Amount | null): Amount | null => p.iso ?? (mark === null || p.lev <= ZERO ? null : div(mul(p.size, mark), p.lev));
const neg = (a: Amount | null): Amount | null => (a === null ? null : -a);
const MARKS: readonly Mark[] = [
  { said: w('older|oldest|ältere[nrms]?|älteste[nrms]?|(?:been )?open (?:the )?longe(?:r|st)|(?:am )?längste[nr]?(?: offen)?|länger offen'), by: (p) => (p.since === undefined ? null : BigInt(-p.since)) },
  { said: w('newer|newest|younger|youngest|neuere[nrms]?|neueste[nrms]?|jüngere[nrms]?|jüngste[nrms]?'), by: (p) => (p.since === undefined ? null : BigInt(p.since)) },
  { said: w('(?:bigger|larger|biggest|worse|worst|größere[nrms]?|größte[nrms]?|schlechtere[nrms]?) (?:loser|loss|verlierer|verlust)|(?:losing|lost|loses|down|verliert|verloren) (?:the )?(?:more|most|mehr)(?: money)?|(?:mehr|am meisten) (?:verliert|verloren|verlust|minus)(?: hat)?|(?:tiefer|deeper|further|weiter|am tiefsten) (?:im minus|in the red|in minus|im verlust)'), by: (p) => ((made(p) ?? ZERO) < ZERO ? neg(made(p)) : null) },
  { said: w('(?:smaller|smallest|kleinere[nrms]?|kleinste[nrms]?) (?:loser|loss|verlierer|verlust)|(?:losing|lost|loses|verliert|verloren) (?:the )?(?:less|least|weniger)(?: money)?|(?:weniger|am wenigsten) (?:verliert|verloren|verlust|minus)(?: hat)?'), by: (p) => ((made(p) ?? ZERO) < ZERO ? made(p) : null) },
  { said: w('(?:bigger|larger|biggest|better|best|größere[nrms]?|größte[nrms]?|bessere[nrms]?) (?:winner|profit|gain|gewinner|gewinn|plus)|(?:more|most|mehr|am meisten) (?:profit|money|gewinn|plus|geld)|(?:am )?(?:weiter|weitesten|further|furthest) (?:im plus|in profit)|(?:up|making|made) (?:the )?(?:more|most)'), by: (p) => ((made(p) ?? ZERO) > ZERO ? made(p) : null) },
  { said: w('(?:smaller|smallest|kleinere[nrms]?|kleinste[nrms]?|lower|geringere[nrms]?) (?:winner|profit|gain|gewinner|gewinn|plus)|smaller in profit|(?:less|least|weniger|am wenigsten) (?:profit|money|gewinn|plus|geld)|(?:up|making|made) (?:the )?(?:less|least)'), by: (p) => ((made(p) ?? ZERO) > ZERO ? neg(made(p)) : null) },
  { said: w('(?:craziest|wildest|steepest|maddest|insanest|verrückteste[nrms]?|krasseste[nrms]?|highest|higher|most|biggest|bigger|höhere[nrms]?|höchste[nrms]?|größte[nrms]?|größere[nrms]?) (?:leverage|lev|hebel|multiple|multiplier)|(?:higher|highest)[- ]leverage[d]?|(?:am )?höchsten gehebelt\\p{L}*|(?:the |on the )(?:higher|highest) one|(?:dem|den|der) (?:höheren|höchsten)(?: (?:hebel|multiplikator))?'), by: (p) => p.lev },
  { said: w('(?:lowest|lower|least|smallest|smaller|kleinere[nrms]?|kleinste[nrms]?|niedrigere[nrms]?|niedrigste[nrms]?) (?:leverage|lev|hebel|multiple|multiplier)|(?:the |on the )(?:lower|lowest) one|(?:dem|den|der) (?:niedrigeren|niedrigsten|kleineren|kleinsten)(?! \\p{L})'), by: (p) => -p.lev },
  { said: w('(?:closest|nearest) to (?:its |the |a )?(?:stopp?(?:[- ]?loss)?|being stopped out|getting stopped out)|am (?:nächsten|dichtesten|knappsten|engsten) (?:am|an seinem|beim|vor(?:m| dem)) stopp?(?: (?:ist|dran|hängt|steht|liegt))?'), by: (p, x) => (p.stop === null || !x.mark ? null : neg(div(p.stop.price > x.mark ? p.stop.price - x.mark : x.mark - p.stop.price, x.mark))) },
  { said: w('(?:more|most|mehr|am meisten) (?:margin|sicherheit)(?: (?:hat|behind it))?'), by: (p, x) => behind(p, x.mark) },
  { said: w('(?:less|least|weniger|am wenigsten) (?:margin|sicherheit)(?: (?:hat|behind it))?'), by: (p, x) => neg(behind(p, x.mark)) },
  { said: w('(?:is |that[’\']?s |the one )?(?:losing(?: money)?|in the red|under ?water|down|red)|(?:im|in) (?:minus|verlust)(?: (?:steht|ist|liegt|hängt))?|(?:steht|ist|liegt|hängt) (?:im|in) (?:minus|verlust)|rote[nrs]?|verliert'), by: (p) => ((made(p) ?? ZERO) < ZERO ? 1n : null), alone: true },
  { said: w('(?:is |that[’\']?s )?(?:in (?:the )?(?:profit|green|black|plus)|winning|making money|green|up)|im (?:plus|gewinn)(?: (?:steht|ist|liegt))?|(?:steht|ist|liegt) im (?:plus|gewinn)|grüne[nrs]?'), by: (p) => ((made(p) ?? ZERO) > ZERO ? 1n : null), alone: true },
  { said: w('(?:already |only )?(?:has|with) (?:a|one|its own) (?:stop|target)|with(?:out)? (?:a |the )?(?:stop|target)|mit (?:einem |dem |nem )?(?:stopp?|target|ziel)|(?:der |den |die )?(?:schon )?(?:einen|nen) (?:stop|target|ziel) hat|ohne (?:stop|target|ziel)|eins gesetzt hat|(?:has|have) one set|(?:a |the )?target set'), by: () => null, alone: true }, // prettier-ignore
]; // prettier-ignore
const COUNTED = '(?:two|three|four|five|six|both|all|beiden?|zwei|drei|vier|fünf|sechs|\\d)',
  OF = '(?:between|among|amongst|zwischen|out of|of|from|von|unter|bei|across|in)',
  MY = '(?:my|the|meinen?|meinem|meiner|den|dem|der|die)';
/** "Of my three winning longs", "zwischen meinen beiden Verlierern im Kryptobereich", "on my account". */
const FILTER = patterned(
    `(?<!\\p{L})(?:${OF} )?${MY} (?<n>${COUNTED} )?(?<how>(?:(?:open|offenen?|current|laufenden|crypto|krypto|stock|${LOSING}|${WINNING})[- ]){0,2})(?<what>${KIND}|${LOSING}|${WINNING})(?: (?:im|in) (?:kryptobereich|krypto|crypto|aktienbereich|stocks))?(?: (?:that|which|die))?(?: (?<has>(?:already |schon |both |beide )*(?:have|has|with|haben|hat|mit|(?:einen?|nen) )+ ?(?:a |an |einen? |nen )?(?:stops?|targets?|ziele?)(?: (?:have|haben|haben|set|gesetzt))?))?(?!\\p{L})`,
    'iu',
  ),
  PAIR = patterned(
    `(?<!\\p{L})(?:${OF} )?(?:${MY} )?(?<a>${NAMES})(?:[- ](?:trade|long|short|position))? (?:and|und|&|or|oder|vs) (?:${MY} )?(?<b>${NAMES})(?:[- ](?:trade|long|short|position))?(?!\\p{L})`,
    'iu',
  );
/** Coins that stay where they are, beside a trade that goes. */
const COINS_STAY =
  /,? ?(?:(?:and |und |aber |but )?(?:leave|keep|lass\p{L}*|behalte?) (?:my |the |meine |die )?(?:[\p{L}\d]+ ){0,3}(?:coins|münzen)(?: (?:alone|untouched|liegen|in ruhe|where they are))?|(?:my|meine|die|the) (?:[\p{L}\d]+ ){0,3}(?:coins|münzen) (?:keep i(?:ch)?|bleiben|stay|behalte? ich)(?: liegen| put)?)(?=\s*[.!?]*$)/iu;
/** What is left when the one, the ones it is among and the deed are taken out may only be words like these. */
const LITTLE =
  /^(?:the|a|an|one|ones|trade|trades|position|of|from|to|on|in|at|is|it|that|which|whichever|whatever|has|have|had|its|with|my|me|please|just|now|right|completely|fully|off|down|up|out|so|yeah|yep|yes|no|nope|also|and|money|open|been|for|between|among|account|der|die|das|den|dem|des|ein|einen|von|vom|zu|zum|raus|weg|dicht|um|mit|bei|beim|auf|aus|im|in|ist|steht|liegt|hat|haben|ich|du|mal|bitte|ja|nein|nee|genau|jetzt|komplett|ganz|also|und|den|dann|davon|welcher|welchen|runter|rauf|hoch|machen|mach|crypto|krypto|kryptobereich|konto|meinem|meinen|meiner|mein|current|currently|gerade|aktuell|long|short|heute|today|two|zwei|both|beiden?|open|offenen?|longs|shorts|trades|already|schon|holds|hält|whole|ganze[nr]?|bitte|other|andere[nr]?|but|aber|either|einen|davon|only|einzige[nrms]?|sitting|macht|makes|making|bringt|sits|hängt|carries|carry|trägt|fährt|altogether|entirely|insgesamt)$/iu;
const CLOSES = g(
    'close|shut|sell|exit|end|kill|dump|take|cut|ditch|get rid|schlie(?:ß|ss)e?n?|mach(?:e|en)?|nimm|verkauf(?:e|en)?|beende[nt]?|hau|zu|raus|dicht|weg|off|out|down',
  ),
  HALVES = w('half|halve|halbier(?:e|en)?|hälfte|zur hälfte|fifty percent|50 ?%'),
  FLIPS = w('flip|reverse|turn (?:around|round)|dreh(?:e|en)?|umdreh(?:e|en)?'),
  TIMES = /(?:to|auf|at|=)? ?(?<n>\d+(?:[.,]\d+)?|\p{L}+) ?(?:x|times|fach|-fach)(?!\p{L})/iu,
  WORTH =
    /(?<n>\$ ?\d[\d.,]*|\d[\d.,]*|\p{L}+(?: (?:hundred|and|\p{L}+ty|\p{L}+teen|ten|one|two|three|four|five|six|seven|eight|nine)){0,4}) ?(?:dollars?|bucks|\$|usd|usdc)/iu;
const LEVER = g(
  '(?:the )?(?:leverage|lev|hebel|den hebel|raise|cut|drop|lower|set|bring|put|reduce|increase|heb(?:e|en)?|senk(?:e|en)?|drück(?:e|en)?|setz(?:e|en)?|stell(?:e|en)?|higher|lower|down|up|runter|hoch)',
);
const MARGIN = g(
  '(?:margin|sicherheit|collateral|add|put|throw|pack(?:e|en)?|leg(?:e|en)?|extra|more|pull|remove|take|withdraw|zieh(?:e|en)?|nimm|hol(?:e|en)?|raus|aus|drauf|dazu|rein|nach|behind|into|worth)',
);

const OTHER = patterned(
  `^(?:keep|leave|lass(?:e|t)?) (?:my |the |mein\\p{L}* |den |die )?(?<x>${NAMES})(?:[- ](?:trade|long|short))? (?:open|running|alone|offen|laufen|stehen)[,;]? (?:but |and |aber |und )?(?<then>[^.;!?]*(?<!\\p{L})(?:the other|andere[nr]?)(?!\\p{L})[^.;!?]*)[.!]*$`,
  'iu',
);
/** "My only open trade", by somebody with one: that one, by its name. */
const THE_ONLY =
  /(?<!\p{L})(?:my (?:one and )?only|my single|my one|meinen? einzige[nrms]?)(?: (?:open|offenen?|running|laufenden?))? (?:trade|position|bet|wette)(?!\p{L})/iu;
export const theOnly = (s: Mine, sentence: string): string =>
  s.pos.length === 1 && !patterned(`(?<!\\p{L})${NAMES}(?!\\p{L})`, 'iu').test(sentence)
    ? sentence.replace(THE_ONLY, `my ${s.pos[0]!.market.replace(/^[a-z0-9]+:|-[A-Z]+$/gi, '')} ${s.pos[0]!.dir === 1 ? 'long' : 'short'}`)
    : sentence;
export function chosen(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  if (s.pos.length < 2 || sentence.length > 260 || /\?\s*$/.test(sentence)) return sentence;
  let said = sentence
    .replace(COINS_STAY, '')
    .replace(/(?<!\p{L})whatever(?:[’']?s| is) (?:my |the )?(?=\p{L}+(?:st|er|ing)(?!\p{L}))/iu, 'the ');
  // "Keep BTC open but close the other crypto trade that is green": all the others.
  const kept = OTHER.exec(said),
    out = kept && new Set(take(`my ${kept.groups!['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => m.id)));
  if (kept) said = `${kept.groups!['then']!}`;
  // The ones it is among: called by their names, or by what they have in common.
  const pair = PAIR.exec(said),
    filters = [...said.matchAll(patterned(FILTER.source, 'giu'))],
    filter =
      filters.find((m) => m.groups!['n'] || m.groups!['how'] || w(`${LOSING}|${WINNING}`).test(m.groups!['what']!)) ??
      filters.find((m) => /s$|en$/iu.test(m.groups!['what']!)) ??
      null,
    names = [...said.matchAll(patterned(`(?<!\\p{L})${NAMES}(?!\\p{L})`, 'giu'))].map((m) => m[0]),
    theirs = (name: string): Pos | undefined => {
      const ids = new Set(take(`my ${name}`, all).coins.flatMap((c) => c.ms.map((m) => m.id)));
      return s.pos.find((p) => ids.has(p.market));
    };
  let among: Pos[], rest: string;
  if (pair) {
    const [a, b] = [theirs(pair.groups!['a']!), theirs(pair.groups!['b']!)];
    if (!a || !b || a === b) return sentence;
    among = [a, b];
    rest = said.replace(pair[0], ' ');
  } else if (filter) {
    const x = filter.groups!,
      about = `${x['how'] ?? ''} ${x['what'] ?? ''} ${filter[0]}`,
      crypto = w('kryptos?|cryptos?|kryptobereich').test(about),
      stock = w('aktien\\p{L}*|stocks?|aktienbereich').test(about);
    among = s.pos.filter(
      (p) =>
        (!w('longs?').test(about) || p.dir === 1) &&
        (!w('shorts?').test(about) || p.dir === -1) &&
        (!w(LOSING).test(about) || (made(p) ?? ZERO) < ZERO) &&
        (!w(WINNING).test(about) || (made(p) ?? ZERO) > ZERO) &&
        (!crypto || !p.market.includes(':')) &&
        (!stock || (p.market.includes(':') && !/GOLD|SILVER|OIL|CL|GAS|SP500|XYZ100/.test(p.market))) &&
        (!x['has'] || (/stop/i.test(x['has']) ? p.stop !== null : p.target !== null)),
    );
    const n = x['n']?.trim().toLowerCase(),
      count = n && ({ both: 2, beide: 2, beiden: 2, two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5, six: 6, sechs: 6 }[n] ?? (Number(n) || 0)); // prettier-ignore
    if (count && count !== among.length) return sentence;
    rest = said.replace(filter[0], ' ');
  } else {
    among = [...s.pos];
    rest = said.replace(/(?<!\p{L})(?:on|in|auf|in) (?:my|the|meinem|dem) (?:account|konto|portfolio|depot)(?!\p{L})/iu, ' ');
  }
  if (out) among = among.filter((p) => !out.has(p.market));
  if (among.length < (out ? 1 : 2)) return sentence;
  // The one of them.
  let one: Pos | null = null;
  for (const m of MARKS) {
    const hit = m.said.exec(rest);
    if (!hit) continue;
    // "The higher one" is about the leverage only where that was spoken of.
    if (/^(?:(?:on )?the (?:higher|highest|lower|lowest) one|de[mnr] \p{L}+)$/iu.test(hit[0]) && !w('leverage|lev|hebel').test(sentence))
      return sentence;
    const has = /(stop)|(target|ziel|eins gesetzt|one set)/iu.exec(hit[0]);
    const worth = among.map((p) => {
      if (m === MARKS.at(-1)) {
        const there = has?.[1] ? p.stop !== null : p.target !== null;
        return there === !/without|ohne/iu.test(hit[0]) ? 1n : null;
      }
      return m.by(p, { mark: look.mark(p.market) });
    });
    const known = worth.filter((v): v is bigint => v !== null),
      top = known.reduce<bigint | null>((a, b) => (a === null || b > a ? b : a), null);
    if (top === null || known.filter((v) => v === top).length !== 1) return sentence;
    one = among[worth.indexOf(top)]!;
    rest = rest.replace(hit[0], ' ');
    break;
  }
  if (!one) return sentence;
  // "The two newest trades" are two, and never the newest one alone.
  if (!pair && !(filter && filter.groups!['n']) && w('two|both|three|four|zwei|beiden?|drei|vier|2|3|4').test(rest)) return sentence;
  // A name said after it has to be that very one: "the older of my two shorts, shut Tesla down".
  const others = pair ? names.filter((n) => ![pair.groups!['a'], pair.groups!['b']].includes(n)) : names;
  if ([...others, ...(pair ? names.slice(2) : [])].some((n) => theirs(n) !== one)) return sentence;
  rest = rest.replace(patterned(`(?<!\\p{L})${NAMES}(?:[- ](?:trade|long|short|position))?(?!\\p{L})`, 'giu'), ' ');
  const it = `my ${one.market.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '')} ${one.dir === 1 ? 'long' : 'short'}`,
    only = (left: string): boolean => (left.match(/[\p{L}\d$%]+/gu) ?? []).every((x) => LITTLE.test(x));
  // What is to be done with it. Every word that is left has to belong to that.
  const lever = w('leverage|lev|hebel').test(sentence) ? TIMES.exec(rest) : null;
  if (lever)
    return only(rest.replace(lever[0], ' ').replace(LEVER, ' '))
      ? `set the leverage of ${it} to ${lever.groups!['n']!}${/\d$/.test(lever.groups!['n']!) ? '' : ' '}x`
      : sentence;
  if (w('margin|sicherheit|collateral').test(sentence)) {
    const sum = WORTH.exec(rest);
    if (!sum) return sentence;
    const left = rest.replace(sum[0], ' '),
      out = w('pull|remove|take|withdraw|zieh(?:e|en)?|nimm|hol(?:e|en)?|raus|aus|from|out').test(left),
      into = w('add|put|throw|pack(?:e|en)?|leg(?:e|en)?|to|auf|drauf|dazu|rein|behind|into').test(left);
    if (out === into || !only(left.replace(MARGIN, ' '))) return sentence;
    return `${out ? 'remove' : 'add'} ${sum.groups!['n']!.replace(/^\$ ?/, '').replace(/^(?:add|put|throw|pull|remove|take|pack|leg|nimm|hol|zieh) /iu, '')} dollars of margin ${out ? 'from' : 'to'} ${it}`;
  }
  if (FLIPS.test(rest)) return only(rest.replace(FLIPS, ' ')) ? `flip ${it}` : sentence;
  if (/\d/.test(rest)) return sentence;
  if (HALVES.test(rest))
    return only(
      rest
        .replace(HALVES, ' ')
        .replace(CLOSES, ' ')
        .replace(/(?<!\p{L})trim(?!\p{L})/iu, ' '),
    )
      ? `close half of ${it}`
      : sentence;
  if (!rest.match(CLOSES)) return sentence;
  if (w('target|ziel').test(rest) && w('raus|off|remove|take|nimm|lösch\\p{L}*|delete').test(rest))
    return only(rest.replace(g('target|ziel|remove|lösch\\p{L}*|delete|take|nimm|off|raus'), ' '))
      ? `remove the target of ${it}`
      : sentence;
  return only(rest.replace(CLOSES, ' ')) ? `close ${it}` : sentence;
}
