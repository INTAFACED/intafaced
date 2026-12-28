/**
 * The last net, over whichever reader made the order: each part of it needs a word in what was really typed. A stop nobody spoke of, a wait nobody asked
 * for, everything closed where only the winners were named, a flip that was to be bigger as well. It makes no order; it only asks.
 */
import type { Market } from '../../plug';
import type { Against } from './cover-against';
import { NAMES } from './cover-lists';
import type { Mine, Pos } from './seen';
import { ZERO } from './seen';

const w = (body: string): RegExp => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');

/** "Soll ich Nvidia verkaufen", with or without a question mark: nobody has decided anything yet. */
const UNDECIDED =
  /^(?:(?:hey|hi|hallo|so|also|ok|okay|hm+|na|well|and|und|now|jetzt|what do you think|was meinst du)[, ]+)*(?:soll(?:te)? ich|sollte man|should (?:i|we)|shall i|lohnt (?:es|sich)|is it (?:a good (?:idea|time)|smart|wise|worth(?: it)?)|(?:macht|ergibt) es sinn|does it make sense|(?:do|would) you (?:think|recommend|suggest)|(?:meinst|glaubst|denkst|findest) du|würdest du (?:an meiner stelle|empfehlen|raten))(?!\p{L})/iu;
export const undecided = (sentence: string): boolean =>
  UNDECIDED.test(sentence) && !/[.!?;–—]\s*\p{L}+.*\p{L}/u.test(sentence.replace(/(?<=\d)[.,](?=\d)/g, ''));

const STOPPISH = w(
    '\\p{L}*stopp?\\p{L}*|stpo|sotp|stp|sl|be|break[- ]?even|einst(?:and|ieg)\\p{L}*|entry|los(?:s|e|es|ing|t)|\\p{L}*verlust\\p{L}*|verlier\\p{L}*|out|raus|aus|bail\\p{L}*|exit\\p{L}*|\\p{L}*protect\\p{L}*|safe\\p{L}*|\\p{L}*sicher\\p{L}*|schutz\\p{L}*|\\p{L}*bremsen?|reißleine|risiko\\p{L}*|\\p{L}*begrenz\\p{L}*|invalid\\p{L}*|cut|if|when|once|wenn|falls|sobald|unter|under|below|beneath|above|over|über|oberhalb|unterhalb|drops?|falls?|fäll\\p{L}*|sinkt?|max\\p{L}*|risk\\p{L}*|riski\\p{L}*|höchstens|at most|more than|mehr als|net|netz|cap|floor|limit|pull the plug|pull|zieh\\p{L}*|line|linie|schluss|give up|aufgeben|gebe? ich auf|sell|close|\\p{L}*verkauf\\p{L}*|zu|schließ\\p{L}*|dicht|guard|hurt|weh|worst|down|runter|move|trail\\p{L}*|follow\\p{L}*|nachzieh\\p{L}*|insurance|versicherung|parachute|fallschirm|quit|leave|done|back|zurück|away|weg|ends?|ende|erledigt|kill|dump|abort|rückzug|escape|insure\\p{L}*',
  ),
  WAITISH = w(
    'if|when|once|wenn|falls|sobald|as soon as|until|till|bis|erst|breaks?|break(?:ing|out)?|broken|crack\\p{L}*|above|over|below|under\\p{L}*|über\\p{L}*|unter\\p{L}*|cross\\p{L}*|hits?|hitting|reach\\p{L}*|touch\\p{L}*|after|nach\\p{L}*|on|bei|at|ab|dips?|drops?|falls?|fäll\\p{L}*|sinkt?|steigt?|rises?|climbs?|goes|geht|gets?|kommt|comes?|wait\\p{L}*|wart\\p{L}*|limit|in case|should|sollte|durchbr\\p{L}*|knack\\p{L}*|erreich\\p{L}*|berühr\\p{L}*|the moment|the minute|then|dann|only|nur|past|through|durch|by the time|as',
  ),
  CANCELLED = w(
    '\\p{L}*cancel\\p{L}*|\\p{L}*storn\\p{L}*|lösch\\p{L}*|gelöscht|streich\\p{L}*|gestrichen|weg\\p{L}*|remov\\p{L}*|delet\\p{L}*|drop|kill\\p{L}*|rid|no longer|not .* any ?more|nicht mehr|doch nicht|forget|vergiss|scrap|scratch|withdraw\\p{L}*|pull\\p{L}*|zieh\\p{L}*|zurück\\p{L}*|raus\\p{L}*|out|off|take|nimm|nehm\\p{L}*|\\p{L}*orders?|\\p{L}*auftr\\p{L}*|bids?|asks?|limits?|clear|wipe|bin|void|call|undo|abbrech\\p{L}*|abbestell\\p{L}*|abblas\\p{L}*|kipp\\p{L}*|waiting|wartende\\p{L}*|ditch|axe|chuck|stop|leave|lass\\p{L}*|keine?n?|no|don[’\\x27]?t|never ?mind|gone|away|nix|annull\\p{L}*|abolish',
  ),
  BOUGHT = w('buy|buy back|kauf(?:e|en)?|zurückkauf\\p{L}*|nachkauf\\p{L}*|kauf .* zurück'),
  LET_GO = w(
    'sell\\p{L}*|sold|clos\\p{L}*|shut|exit|out|raus|\\p{L}*verkauf\\p{L}*|schlie(?:ß|ss)\\p{L}*|dump|cash|rid|weg|zu\\p{L}*|dicht|take|nimm|nehm\\p{L}*|off|half|hälfte|trim|reduc\\p{L}*|reduzier\\p{L}*|cut|less|weniger|bought|gekauft\\p{L}*|bail|drop|undo|reverse|unwind|liquidat\\p{L}*|liquidier\\p{L}*',
  ),
  MORE = w(
    'more|mehr|another|again|extra|additional|nochmal|noch|weitere\\p{L}*|zusätzlich\\p{L}*|obendrauf|on top|dazu|add|bigger|größer|same|gleiche\\p{L}*',
  ),
  WAYWARD = w(
    '\\p{L}*long\\p{L}*|\\p{L}*short\\p{L}*|buy\\p{L}*|\\p{L}*kauf\\p{L}*|up|rises?|rising|steig\\p{L}*|hoch|rauf|higher|bullish|bull|against|gegen|moon\\p{L}*|fall\\p{L}*|fäll\\p{L}*|drops?|down|runter|lower|bearish|bear|sell\\p{L}*|sink\\p{L}*|other way|andersrum|hedge\\p{L}*|pump\\p{L}*|dump\\p{L}*|crash\\p{L}*',
  ),
  RESIZED = w(
    `double|doppelt\\p{L}*|twice|triple|dreifach\\p{L}*|half|halb\\p{L}*|hälfte|bigger|größer\\p{L}*|smaller|kleiner\\p{L}*|size|größe|(?:with|mit|for|für) \\$?\\d[\\d.,]*(?! ?(?:x|fach|times))`,
  );

/** What a group of trades is called, and which ones belong to it. */
const KINDS: readonly (readonly [RegExp, (p: Pos, m: Market | undefined) => boolean | undefined, string])[] = [
  [w('winners?|winning|gewinner\\p{L}*|profitable|(?:is|are|[\\p{L}]+[’\\x27]s) (?:up|in (?:the )?(?:green|profit|money|black))|im (?:plus|gewinn)|grün\\p{L}*|in the green|green ones?|makes? money|making money'), (p) => p.profit === undefined ? undefined : p.profit > ZERO, 'are up'], // prettier-ignore
  [w('losers?|losing|verlierer\\p{L}*|(?:is|are|[\\p{L}]+[’\\x27]s) (?:down|in (?:the )?red|under ?water)|im (?:minus|verlust)|rote[nr]?|in the red|red ones?|loses? money'), (p) => p.profit === undefined ? undefined : p.profit < ZERO, 'are down'], // prettier-ignore
  [w('crypto\\p{L}*|krypto\\p{L}*'), (_p, m) => m && m.group === 'crypto', 'are crypto'],
  [w('stocks?|shares?|equities|\\p{L}*aktien?'), (_p, m) => m && m.group === 'stock', 'are stocks'],
  [w('longs'), (p) => p.dir === 1, 'are long'],
  [w('shorts'), (p) => p.dir === -1, 'are short'],
];

export function grounds(s: Mine, all: readonly Market[], sentence: string, lines: readonly string[]): Against | null {
  const everything = lines.find((l) => /^(?:close|flatten) (?:[\d.]+% of )?(?:everything|all)(?! except)/.test(l));
  if (everything && s.pos.length > 1 && !new RegExp(`(?<!\\p{L})${NAMES}(?!\\p{L})`, 'iu').test(sentence)) {
    const kinds = KINDS.filter(([is]) => is.test(sentence));
    if (kinds.length === 1) {
      const [, holds, name] = kinds[0]!,
        of = s.pos.filter(
          (p) =>
            holds(
              p,
              all.find((m) => m.id === p.market),
            ) !== false,
        );
      if (of.length && of.length < s.pos.length)
        return {
          words: `Close everything, or only the ones that ${name} (${of.map((p) => baseOf(p.market)).join(', ')})?`,
          next: [of.length === 1 ? `close ${of[0]!.market}` : `close everything except ${s.pos.filter((p) => !of.includes(p)).map((p) => p.market).join(' ')}`, everything], // prettier-ignore
        };
    }
  }
  // "Buy back the 45 Link": bought, and what they have of it isn't sold.
  const sold = lines.map((l) => /^close (?:(?:exactly |\$)?[\d.]+%? )?(\S+-(?:PERP|USDC))(?= |$)/.exec(l)?.[1]).find((id) => id && !s.pos.some((p) => p.market === id && p.dir === -1)); // prettier-ignore
  if (sold && lines.length === 1 && BOUGHT.test(sentence) && !LET_GO.test(sentence))
    return { words: `Buy ${baseOf(sold)}, or sell what you have of it?`, next: [lines[0]!] };
  // "The Tesla thing, 20 more", with a short open: more of that, and not the other way.
  const more = lines.length === 1 ? /^(?<d>long|short) (?<r>(?:exactly [\d.]+ )?(?<id>\S+)(?= |$).*)$/.exec(lines[0]!)?.groups : undefined,
    has = more && s.pos.find((p) => p.market === more['id']);
  if (has && (has.dir === 1) !== (more['d'] === 'long') && MORE.test(sentence) && !WAYWARD.test(sentence)) {
    const [mine, other] = has.dir === 1 ? ['long', 'short'] : ['short', 'long'];
    return {
      words: `More of your ${baseOf(has.market)} ${mine!}, or a ${other!} against it?`,
      next: [`${mine!} ${more['r']!}`, lines[0]!],
    };
  }
  // "My Hype sell should only be for half": the order that waits.
  if (
    lines.length === 1 &&
    /^(?:close|buy|long|short) /.test(lines[0]!) &&
    s.orders.length &&
    new RegExp(
      `(?<!\\p{L})(?:my|the|mein(?:e[nr]?)?|der|die) ${NAMES}[- ]?(?:sell|buy|bid|order|verkauf|kauf|auftrag) (?:should|shall|must|has to|needs to|can|soll(?:te)?|muss|kann|darf)(?!\\p{L})`,
      'iu',
    ).test(sentence)
  )
    return { words: 'The order that waits, or a new one?', next: [lines[0]!] };
  // "Dump the trades": all of them, where nothing else says which.
  const plural = /(?<!\p{L})(?:the|my|die|meine|all|alle) (?<k>coins|münzen|trades|positions|positionen)(?!\p{L})/giu,
    shut = lines.flatMap((l) => /^close (?:[\d.]+% )?(\S+-(?:PERP|USDC))$/.exec(l)?.[1] ?? []);
  if (shut.length === lines.length && shut.length === 1 && !new RegExp(`(?<!\\p{L})${NAMES}(?!\\p{L})`, 'iu').test(sentence))
    for (const m of sentence.matchAll(plural)) {
      const coins = /^(?:coins|münzen)$/iu.test(m.groups!['k']!),
        there = coins ? s.coins.filter((c) => c.amount > ZERO).map((c) => c.market) : s.pos.map((p) => p.market);
      if (there.includes(shut[0]!) && there.length > 1 && !KINDS.some(([is]) => is.test(sentence)))
        return {
          words: `Only ${baseOf(shut[0]!)}, or all of your ${coins ? 'coins' : 'trades'}?`,
          next: [lines[0]!, ...(coins ? [] : ['close everything'])],
        };
    }
  const flip = lines.length === 1 && lines[0]!.startsWith('flip ') ? lines[0]! : null;
  if (flip && RESIZED.test(sentence))
    return { words: 'A flip turns the whole trade round, as big as it is. Flip it first, then change the size?', next: [flip] };
  for (const l of lines) {
    if (/ stop (?:[\d.]+%?|entry)(?: |$)/.test(l) && !STOPPISH.test(sentence))
      return { words: 'Should that be a stop?', next: lines.length === 1 ? [l] : [] };
    const wait = /^if \S+ (?:rises|falls) to ([\d.]+), ((?:long|short|buy) .*)$/.exec(l);
    if (wait && !WAITISH.test(sentence))
      return { words: `Go in now, or only once it is at ${wait[1]!}?`, next: lines.length === 1 ? [/ target /.test(wait[2]!) ? wait[2]! : `${wait[2]!} target ${wait[1]!}`, l] : [] }; // prettier-ignore
    if (l.startsWith('cancel ') && !CANCELLED.test(sentence))
      return { words: 'Should an order be cancelled?', next: lines.length === 1 ? [l] : [] };
  }
  return null;
}
