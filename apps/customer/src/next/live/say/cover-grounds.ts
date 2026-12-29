/**
 * The last net, over whichever reader made the order: each part of it needs a word in what was really typed. A stop nobody spoke of, a wait nobody asked
 * for, everything closed where only the winners were named, a flip that was to be bigger as well. It makes no order; it only asks.
 */
import type { Market } from '../../plug';
import { wordsIn } from './cover';
import type { Against } from './cover-against';
import { NAMES } from './cover-lists';
import { oneOfTwo, perhaps } from './cover-meant';
import { compileSpokenNumbers } from './numbers-spoken';
import type { Mine, Pos } from './seen';
import { text, ZERO } from './seen';

const w = (body: string): RegExp => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');

const STOPPISH = w(
    '\\p{L}*stopp?\\p{L}*|stpo|sotp|stp|sl|be|break[- ]?even|einst(?:and|ieg)\\p{L}*|entry|los(?:s|e|es|ing|t)|\\p{L}*verlust\\p{L}*|verlier\\p{L}*|out|raus|aus|bail\\p{L}*|exit\\p{L}*|\\p{L}*protect\\p{L}*|safe\\p{L}*|\\p{L}*sicher\\p{L}*|schutz\\p{L}*|\\p{L}*bremsen?|reißleine|risiko\\p{L}*|\\p{L}*begrenz\\p{L}*|invalid\\p{L}*|cut|if|when|once|wenn|falls|sobald|unter|under|below|beneath|above|over|über|oberhalb|unterhalb|drops?|falls?|fäll\\p{L}*|sinkt?|max\\p{L}*|risk\\p{L}*|riski\\p{L}*|höchstens|at most|more than|mehr als|net|netz|cap|floor|limit|pull the plug|pull|zieh\\p{L}*|line|linie|schluss|give up|aufgeben|gebe? ich auf|sell|close|\\p{L}*verkauf\\p{L}*|zu|schließ\\p{L}*|dicht|guard|hurt|weh|worst|down|runter|move|trail\\p{L}*|follow\\p{L}*|nachzieh\\p{L}*|insurance|versicherung|parachute|fallschirm|quit|leave|done|back|zurück|away|weg|ends?|ende|erledigt|kill|dump|abort|rückzug|escape|falsch\\p{L}*|wrong|insure\\p{L}*',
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
  /** Anything that lets go of a trade or of coins, however it is put. */
  GOES = w(
    'into|sell\\p{L}*|sold|clos\\p{L}*|shut\\p{L}*|exit\\p{L}*|out|raus\\p{L}*|heraus|aus\\p{L}*|\\p{L}*verkauf\\p{L}*|\\p{L}*verkäuf\\p{L}*|\\p{L}*schlie(?:ß|ss)\\p{L}*|geschlossen\\p{L}*|schluss|dump\\p{L}*|cash\\p{L}*|rid|weg\\p{L}*|zu|zu(?:mach|geh|gemacht)\\p{L}*|dicht\\p{L}*|tak(?:e|es|ing)|took|nimm|nehm\\p{L}*|nehme?|\\p{L}*mitnehm\\p{L}*|off|half|halve\\p{L}*|hal[bf]\\p{L}*|hälfte|halbier\\p{L}*|drittel|viertel|quarter|third|trim\\p{L}*|reduc\\p{L}*|\\p{L}*reduzier\\p{L}*|cut\\p{L}*|less|weniger|bail\\p{L}*|drop\\p{L}*|unwind\\p{L}*|undo|liquid\\p{L}*|exposure|kill\\p{L}*|end|ends|ended|beend\\p{L}*|finish\\p{L}*|done|fertig|over|enough|genug|reicht|gone|go|goes|going|geh\\p{L}*|get|leav\\p{L}*|verlass\\p{L}*|abstoß\\p{L}*|loswerden|los|losschlagen|flat\\p{L}*|glatt\\p{L}*|platt\\p{L}*|lighten|smaller|kleiner\\p{L}*|\\p{L}*kleiner\\p{L}*|minus|cover\\p{L}*|\\p{L}*eindeck\\p{L}*|buy back|zurück\\p{L}*|back|abbau\\p{L}*|auflös\\p{L}*|remov\\p{L}*|entfern\\p{L}*|keep|only|just|except|behalt\\p{L}*|nur|but|außer|ausser|bis auf|bleib\\p{L}*|lass\\p{L}*|let|convert\\p{L}*|swap\\p{L}*|\\p{L}*tausch\\p{L}*|switch\\p{L}*|wechsel\\p{L}*|roll\\p{L}*|move|turn|profit\\p{L}*|gewinn\\p{L}*|gains?|lock\\p{L}*|bank|book|pocket|secure|sicher\\p{L}*|stop\\p{L}*|chop\\p{L}*|slash\\p{L}*|shav\\p{L}*|slic\\p{L}*|scal\\p{L}*|shrink\\p{L}*|down|runter\\p{L}*|herunter\\p{L}*|ditch\\p{L}*|drop|toss|throw|chuck|bin|scrap|lose|loose|unload\\p{L}*|offload\\p{L}*|part with|part ways|trenn\\p{L}*|abschied|goodbye|bye|tschüss|away|abgeb\\p{L}*|abgestoßen|abstossen|versilber\\p{L}*|money|geld|kohle|pull\\p{L}*|zieh\\p{L}*|quit\\p{L}*|abandon|terminat\\p{L}*|wrap|settle|square|no more|no longer|nicht mehr|kein\\p{L}*|don[’\\x27]?t|nix mehr|abspeck\\p{L}*|stutz\\p{L}*|kürz\\p{L}*|streich\\p{L}*|kill|axe|knock|snip|hack|release|free|frei\\p{L}*|break[- ]?even|raus|rest|wind|to be|set|bargeld|verschlank\\p{L}*|none|setz\\p{L}*|stücke?|make|mach\\p{L}*|bring\\p{L}*|tear|evacuate|aufgeb\\p{L}*|give|hit|remain\\p{L}*|remainder|target|ziel|tp|sl|limit|schick\\p{L}*|send|abräum\\p{L}*|räum\\p{L}*|clear\\p{L}*|clean\\p{L}*|empty|leer\\p{L}*|verschwind\\p{L}*|disappear|vanish|nuke|purge|wipe|collect|einsammel\\p{L}*|einstreich\\p{L}*|kassier\\p{L}*|realis\\p{L}*|realiz\\p{L}*',
  ),
  RESIZED = w(
    `double|doppelt\\p{L}*|twice|triple|dreifach\\p{L}*|half|halb\\p{L}*|hälfte|bigger|größer\\p{L}*|smaller|kleiner\\p{L}*|size|größe|(?:with|mit|for|für) \\$?\\d[\\d.,]*(?! ?(?:x|fach|times))`,
  );

const OPENED_THEN = w(
    '(?:opened|started|bought|entered|aufgemacht|eröffnet|gestartet|gekauft|von|from|since|seit) (?:\\p{L}+ )?(?:today|yesterday|this week|last week|this morning|heute|gestern|dieser woche|letzter woche)|(?:heute|gestern|diese woche) (?:aufgemacht|eröffnet|gestartet|gekauft)\\p{L}*|(?:older|newer|younger|älter|jünger|länger|longer) (?:than|als)',
  ),
  /** "The trades that have a target": some of them, and which ones was worked out. */
  SOME_OF = w('that|which|with|without|whose|mit|ohne|die (?:\\p{L}+ ){0,4}(?:haben|sind|stehen|liegen)');
const NAMED = new RegExp(`(?<!\\p{L})${NAMES}(?!\\p{L})`, 'iu');
/** What a group of trades is called, and which ones belong to it. */
const KINDS: readonly (readonly [RegExp, (p: Pos, m: Market | undefined) => boolean | undefined, string])[] = [
  [w('winners?|winning|gewinner\\p{L}*|profitable|(?:is|are|[\\p{L}]+[’\\x27]s) (?:up|in (?:the )?(?:green|profit|money|black))|im (?:plus|gewinn)|grün\\p{L}*|in the green|green ones?|makes? money|making money'), (p) => p.profit === undefined ? undefined : p.profit > ZERO, 'are up'], // prettier-ignore
  [w('losers?|losing|verlierer\\p{L}*|(?:is|are|[\\p{L}]+[’\\x27]s) (?:down|in (?:the )?red|under ?water)|im (?:minus|verlust)|rote[nr]?|in the red|red ones?|loses? money'), (p) => p.profit === undefined ? undefined : p.profit < ZERO, 'are down'], // prettier-ignore
  [w('crypto\\p{L}*|krypto\\p{L}*'), (_p, m) => m && m.group === 'crypto', 'are crypto'],
  [w('stocks?|shares?|equities|\\p{L}*aktien?'), (_p, m) => m && m.group === 'stock', 'are stocks'],
  [w('longs'), (p) => p.dir === 1, 'are long'],
  [w('shorts'), (p) => p.dir === -1, 'are short'],
];

const COUNTED: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5, zwei: 2, drei: 3, vier: 4, fünf: 5 },
  SO_MANY_TRADES =
    /(?<!\p{L})(?<n>[2-9]|two|three|four|five|zwei|drei|vier|fünf) (?:(?!of |von )\p{L}+ )?(?:trades|positions|positionen|longs|shorts|bets|wetten)(?!\p{L})/iu,
  VAGUE = w('(?:a few|some|several|ein paar|einige|mehrere) (?:hundred|thousand|grand|hunderte?r?|tausende?r?|tausend)'),
  /** "A stop of 5 percent on the first": it stands on the first. */
  RANKED = w(
    '(?:stopp?|target|ziel|sl|tp)(?!\\p{L})[^,;.]*? (?:on|for|at|auf|bei|beim|für) (?:the |der |die |das |den |dem )?(?<w>first|second|last|erste[nrs]?|zweite[nrs]?|letzte[nrs]?)(?: one| trade| order)?',
  ),
  /** The stop or the target stands on the one it was said of, and on no other. */
  onItsOwn = (sentence: string, lines: readonly string[]): boolean => {
    const which = RANKED.exec(sentence)?.groups?.['w']?.toLowerCase();
    if (!which) return true;
    const at = /^(?:first|erste)/.test(which) ? 0 : /^(?:second|zweite)/.test(which) ? 1 : lines.length - 1;
    return lines.every((l, i) => / (?:stop|target) /.test(l) === (i === at));
  };

/** "Clsoe my Telsa long": the word-by-word reader knows its slips. */
const lettingGo = (sentence: string, all: readonly Market[]): boolean => {
  const words = wordsIn(sentence, all);
  return Array.isArray(words) && words.some((one) => one.sort === 'close' || one.sort === 'sell' || one.sort === 'out');
};

export function grounds(s: Mine, all: readonly Market[], sentence: string, right: string, lines: readonly string[]): Against | null {
  // As it was typed, and with its slips put right.
  const put = `${sentence} ${right}`;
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
  // "Close everything I opened today": which ones those are isn't in the order.
  if (everything && s.pos.length > 1 && OPENED_THEN.test(sentence))
    return {
      words: 'Which ones? I can’t tell them apart by when they were opened.',
      next: s.pos.slice(0, 4).map((p) => `close ${p.market}`),
    };
  // "The Hype order off, and sell all": all of Hype, or all there is?
  const named = everything && new RegExp(`(?<!\\p{L})(?<x>${NAMES})(?!\\p{L})[^;]*(?<!\\p{L})(?:all|alles?)(?!\\p{L})(?! (?:my |the |of my |meine |die )?(?:other|andere|trade|position))`, 'iu').exec(sentence)?.groups?.['x']; // prettier-ignore
  if (named) return { words: `Everything you have open, or only all of your ${named}?`, next: lines.length === 1 ? [everything] : [] };
  // "Double my Ether", with coins and a trade of that name.
  const twice = lines.length === 1 ? /^(?:long|short) exactly [\d.]+ (\S+-PERP)$/.exec(lines[0]!)?.[1] : undefined,
    lying = twice && s.coins.find((c) => c.amount > ZERO && baseOf(c.market) === baseOf(twice));
  if (
    lying &&
    w('double|triple|quadruple|twice|\\p{L}*doppel\\p{L}*|\\p{L}*dreifach\\p{L}*').test(sentence) &&
    !w('\\p{L}*trades?|positions?|\\p{L}*long|\\p{L}*short|perp|leverage\\p{L}*|hebel\\p{L}*|wette|bet').test(sentence)
  )
    return { words: `Your ${baseOf(twice)} coins or the trade?`, next: /double|twice|doppel/iu.test(sentence) ? [`buy exactly ${text(lying.amount)} ${lying.market}`, lines[0]!] : [lines[0]!] }; // prettier-ignore
  // "Link out 9": nine of them, or that price.
  const gone = lines.length === 1 ? /^close exactly ([\d.]+) (\S+)$/.exec(lines[0]!) : null;
  if (
    gone &&
    new RegExp(
      `(?<!\\p{L})${NAMES}[:,]? (?:raus|out|exit|zu|weg)(?: (?:at|bei|auf))? ${gone[1]!.replace('.', '[.,]')}[\\s.!]*$`,
      'iu',
    ).test(sentence)
  )
    return { words: `${gone[1]!} of it, or all of it at a price of ${gone[1]!}?`, next: [lines[0]!, `close ${gone[2]!} at ${gone[1]!}`] };
  // "200 r 2": nobody aims at two hundred times the risk.
  const far = lines.map((l) => / target (\d{2,})(?:\.\d+)?r(?= |$)/.exec(l)?.[1]).find((n) => n && Number(n) > 20);
  if (far) return { words: `Is ${far} the amount, or ${far} times what the stop risks?` };
  // "My first two trades", and another number of them stands there.
  const said = SO_MANY_TRADES.exec(sentence)?.groups?.['n']?.toLowerCase(),
    many = said && (COUNTED[said] ?? Number(said));
  if (many && s.pos.length > many && lines.every((l) => l.startsWith('close ')) && (everything ? s.pos.length : lines.length) !== many)
    return { words: `Which ${many}?`, next: s.pos.slice(0, 4).map((p) => `close ${p.market}`) };
  // "A few hundred": two of them, or four.
  if (VAGUE.test(sentence) && lines.some((l) => /\$\d/.test(l))) return { words: 'How much exactly?' };
  // "I might want to close gold".
  if (perhaps(sentence))
    return { words: lines.length === 1 ? 'Do it now?' : 'Do all of that now?', next: lines.length === 1 ? [lines[0]!] : [] };
  // "The first one 150", in words that don't say which figure that is.
  if (lines.length > 1 && (oneOfTwo(sentence) || !onItsOwn(sentence, lines))) return { words: 'Which of the two should that change?' };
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
  // "Puts on Tesla": something else than a short, and nothing that is sold here.
  if (
    new RegExp(
      `(?<!\\p{L})(?:(?:puts|calls) (?:on|auf) ${NAMES}|${NAMES} (?:puts|calls)|(?:put|call)[- ]?option\\p{L}*|options|optionen)(?!\\p{L})`,
      'iu',
    ).test(sentence)
  )
    return { words: 'Options aren’t traded here. A plain long or short instead?' };
  // "Close the Tesla short and go straight long": turned round.
  const only = lines.length === 1 ? /^close (\S+-PERP)$/.exec(lines[0]!)?.[1] : undefined,
    was = only && s.pos.find((p) => p.market === only);
  if (
    was &&
    w(
      was.dir === 1
        ? '(?:go(?:ing)?|get|open|turn|then|dann|direkt|gleich|straight) (?:\\p{L}+ )?short|short gehen'
        : '(?:go(?:ing)?|get|open|turn|then|dann|direkt|gleich|straight) (?:\\p{L}+ )?long|long gehen',
    ).test(sentence)
  )
    return {
      words: `Only close it, or turn it round to a ${was.dir === 1 ? 'short' : 'long'} of the same size?`,
      next: [`flip ${was.market}`, lines[0]!],
    };
  // "Total size of all trades": nothing in it says that anything should go.
  if (lines.some((l) => l.startsWith('close ')) && !GOES.test(put) && !lettingGo(sentence, all))
    return { words: lines.length === 1 ? 'Should that be closed?' : 'Should they be closed?', next: lines.length === 1 ? [lines[0]!] : [] };
  // "Sell my Solana coins 10% higher": a price, and no tenth of them.
  const part = lines.length === 1 ? /^close ([\d.]+)% (\S+)$/.exec(lines[0]!) : null;
  if (
    part &&
    new RegExp(
      `(?<![\\d.,])${part[1]!.replace('.', '[.,]')} ?(?:%|percent|prozent) (?:higher|above|over|up from here|more expensive|höher|drüber|darüber|über|teurer|lower|below|under|cheaper|tiefer|drunter|darunter|unter|billiger)(?!\\p{L})`,
      'iu',
    ).test(sentence)
  )
    return { words: `${part[1]!}% of it, or all of it once the price is ${part[1]!}% away from now?`, next: [lines[0]!] };
  // "Link 9": nine of them, or that price.
  const bare = new RegExp(`^${NAMES} (?<n>\\d[\\d.,]*)[\\s.!?]*$`, 'iu').exec(sentence.trim())?.groups;
  if (bare && lines.length === 1 && lines[0]!.startsWith('buy exactly '))
    return { words: `Buy ${bare['n']!} of it, or is that the price?`, next: [lines[0]!] };
  const pulled = lines.length === 1 ? /^cancel (\S+-(?:PERP|USDC))$/.exec(lines[0]!)?.[1] : undefined;
  if (pulled) {
    const name = NAMED.exec(sentence)?.[0];
    // "Keep the Hype order, the rest can go."
    if (name && s.orders.length > 1 && w('rest|others?|other ones|everything else|anderen?|übrigen').test(sentence)) return { words: 'Which orders should go?', next: s.orders.slice(0, 4).map((o) => `cancel ${o.market}`) }; // prettier-ignore
    // "Sell Hype now instead of waiting": the order goes, and something has to happen too.
    if (
      w('now|right away|immediately|jetzt|sofort|gleich').test(sentence) &&
      w('sell|buy|short|long|\\p{L}*verkauf\\p{L}*|\\p{L}*kauf\\p{L}*|shorte\\p{L}*').test(sentence)
    )
      return { words: 'Cancel the order, or do it now at the price there is? Say that one alone first.', next: [lines[0]!] };
  }
  // "Up to 8 of them", and 8 more stand there: how many it is to be, or how many come or go?
  const count =
      lines.length === 1 ? /^(close|long|short|buy) (?:exactly ([\d.]+) (\S+)|(\S+) \$([\d.]+)|\$([\d.]+) (\S+))/.exec(lines[0]!) : null,
    figure = count && (count[2] ?? count[5] ?? count[6])!,
    whose = count && baseOf((count[3] ?? count[4] ?? count[7])!);
  if (
    count &&
    [...s.pos, ...s.coins].some((p) => baseOf(p.market) === whose) &&
    new RegExp(
      `(?<!\\p{L})(?:to|auf|at) (?:(?:just|only|nur|noch|about|a total of|insgesamt|etwa) )*\\$?${figure!.replace('.', '[.,]')}(?![\\d]|[.,]\\d)`,
      'iu',
    ).test(compileSpokenNumbers(sentence)) &&
    w(
      'get|bring\\p{L}*|make|rais\\p{L}*|increas\\p{L}*|reduc\\p{L}*|cut|trim|lower|grow|round|up|down|top|\\p{L}*reduzier\\p{L}*|verkleiner\\p{L}*|erhöh\\p{L}*|\\p{L}*stock\\p{L}*|runter\\p{L}*|hoch\\p{L}*|vergrößer\\p{L}*|position|trade',
    ).test(sentence)
  )
    return { words: `${figure!} of it${count[1] === 'close' ? ' away' : ' more'}, or ${figure!} in all afterwards?`, next: [lines[0]!] };
  // "Gold margin 50 instead of 36": as much as there is to be behind it.
  const behind = lines.length === 1 ? /^(add|remove) \$([\d.]+) margin /.exec(lines[0]!) : null,
    sum = behind?.[2]!.replace('.', '[.,]');
  if (
    behind &&
    new RegExp(
      `(?<!\\p{L})(?:to|auf) (?:just |only |nur )?\\$?${sum!}(?![\\d]|[.,]\\d)|(?<![\\d.,])${sum!} ?(?:\\$|dollars?|bucks)? ?(?:statt|instead of|rather than|and not)(?!\\p{L})`,
      'iu',
    ).test(compileSpokenNumbers(sentence))
  )
    return { words: `$${behind[2]!} ${behind[1] === 'add' ? 'more' : 'less'} margin, or $${behind[2]!} in all?`, next: [lines[0]!] };
  // "Margin 60 statt 40", with the trade open: what is behind it, and no second trade.
  const opened = lines.length === 1 ? /^(?:long|short) (?:exactly [\d.]+ )?(\S+)/.exec(lines[0]!)?.[1] : undefined;
  if (
    opened &&
    s.pos.some((p) => p.market === opened) &&
    w('margin|marge|sicherheit|collateral').test(sentence) &&
    w('statt|instead of|rather than').test(sentence)
  )
    return { words: `How much margin should be added to your ${baseOf(opened)} trade, or taken out of it?` };
  // "Ich will 0,02 Bitcoin haben": so many are to be left.
  if (
    count?.[1] === 'close' &&
    count[2] &&
    new RegExp(
      `(?<!\\p{L})(?:will|want|möchte|like) (?:[^.;,]|[.,](?=\\d))*(?<![\\d.,])${count[2].replace('.', '[.,]')}(?![\\d])(?:[^.;,]|[.,](?=\\d))*(?<!\\p{L})(?:haben|have|hold|halten|left|übrig|behalten|keep)(?!\\p{L})|(?:to have|to hold|to keep|left with) (?:only |just )?${count[2].replace('.', '[.,]')}(?!\\d)`,
      'iu',
    ).test(compileSpokenNumbers(sentence))
  )
    return { words: `${count[2]} of it away, or ${count[2]} left?`, next: [lines[0]!] };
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
      if (there.includes(shut[0]!) && there.length > 1 && !KINDS.some(([is]) => is.test(sentence)) && !SOME_OF.test(sentence))
        return {
          words: `Only ${baseOf(shut[0]!)}, or all of your ${coins ? 'coins' : 'trades'}?`,
          next: [lines[0]!, ...(coins ? [] : ['close everything'])],
        };
    }
  const flip = lines.length === 1 && lines[0]!.startsWith('flip ') ? lines[0]! : null;
  if (flip && RESIZED.test(sentence))
    return { words: 'A flip turns the whole trade round, as big as it is. Flip it first, then change the size?', next: [flip] };
  for (const l of lines) {
    if (/ stop (?:[\d.]+%?|entry)(?: |$)/.test(l) && !STOPPISH.test(put))
      return { words: 'Should that be a stop?', next: lines.length === 1 ? [l] : [] };
    const wait = /^if \S+ (?:rises|falls) to ([\d.]+), ((?:long|short|buy) .*)$/.exec(l);
    if (wait && !WAITISH.test(put))
      return { words: `Go in now, or only once it is at ${wait[1]!}?`, next: lines.length === 1 ? [/ target /.test(wait[2]!) ? wait[2]! : `${wait[2]!} target ${wait[1]!}`, l] : [] }; // prettier-ignore
    if (l.startsWith('cancel ') && !CANCELLED.test(put))
      return { words: 'Should an order be cancelled?', next: lines.length === 1 ? [l] : [] };
  }
  return null;
}
